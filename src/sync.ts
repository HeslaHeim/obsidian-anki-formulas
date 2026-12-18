import { randomUUID } from "node:crypto";
import { Anki, NotSent, Rejected, type Remote, type Appearance } from "./anki";
import { addIds, parseDocument, type Block } from "./parser";
import { fieldName, kinds, type CardKind } from "./kinds";
import {
  mediaPass,
  renderBlock,
  type MediaReader,
  type MediaSource,
  type ReadMedia,
  type Rendered,
} from "./render";
import { compare, emptyMerge, hashes, type Merge } from "./merge";
import {
  CONTENT,
  SYNCED,
  errorText,
  hashField,
  type Binding,
  type Entry,
  type Field,
  type State,
  type Values,
} from "./types";

export interface Workspace {
  read(path: string): Promise<string>;
  exists(path: string): boolean;
  replace(path: string, expected: string, next: string): Promise<void>;
  media: ReadMedia;
  resolveMedia?(target: string, source: string): Promise<MediaSource>;
  save(state: State): Promise<void>;
}

export type Status = "create" | "update" | "same" | "protected" | "error";
export interface Row {
  path: string;
  line: number;
  title: string;
  id: string;
  status: Status;
  message?: string;
  merge: Merge;
  block?: Block;
  local?: Rendered;
  remote?: Remote;
  done?: boolean;
  confirmation?: { status: "create" | "same" | "update"; label: string; ids?: string[] };
  repaired?: number;
}

export interface Plan {
  rows: Row[];
  files: Map<string, string>;
  scope: string[];
  guards: string[];
  binding?: Binding;
  appearance?: Appearance;
  newKinds?: CardKind[];
  installedKinds?: CardKind[];
  settings: string;
  completed: boolean;
}

export function totals(plan: Plan) {
  const rows = plan.rows;
  const count = (status: Status) => rows.filter((r) => r.status === status).length;
  return {
    files: plan.scope.length,
    create: count("create"),
    update: count("update"),
    same: count("same"),
    protected: count("protected"),
    keep: rows.reduce((n, v) => n + v.merge.keep.length, 0),
    conflict: rows.reduce((n, v) => n + v.merge.conflict.length, 0),
    repaired: rows.reduce((n, v) => n + (v.repaired ?? 0), 0),
    error: count("error"),
  };
}

function issue(path: string, message: string): Row {
  return { path, message, status: "error", merge: emptyMerge(), line: 0, id: "", title: path };
}

export function confirmSource(row: Row, approved: boolean) {
  if (row.confirmation && !row.done) row.status = approved ? row.confirmation.status : "protected";
}

function classify(row: Row, entry: Entry | undefined, remote: Remote | undefined) {
  row.remote = remote;
  row.merge = emptyMerge();
  row.message = undefined;
  if (!remote) {
    if (!row.block?.id || entry?.phase === "reserved") row.status = "create";
    else {
      row.status = "protected";
      row.message =
        entry?.phase === "sending"
          ? "上一次新增未收到确定回执，当前未找到原笔记。先在 Anki 核对 ID，插件不会自动重建。"
          : "未找到此 ID 的原笔记，可能已删除或缺少同步记录。已跳过，不自动重建。";
    }
  } else {
    const base = { ...entry?.base };
    for (const field of entry?.pending ?? []) delete base[field];
    row.merge = compare(base, row.local!.values, remote.values);
    row.status = row.merge.update.length ? "update" : "same";
    if (!entry) row.message = "没有共同基准，只认领两端相同的字段。";
    if (entry?.pending?.length)
      row.message = "上次写入未完成核对。仅认领两端相同的内容，其他差异按冲突保护。";
  }
}

export class Synchronizer {
  constructor(
    readonly state: State,
    private io: Workspace,
    private anki: Anki,
  ) {}

  private readBatch(rows: Row[]) {
    return this.anki.lookupMany(
      rows.map(({ id, block }) => {
        const entry = this.state.entries[id];
        return { id, kind: block!.kind, noteId: entry?.noteId, cardId: entry?.cardId };
      }),
    );
  }

  async preview(scope: string[], guards: string[] = [], progress?: (text: string) => void): Promise<Plan> {
    const settings = structuredClone(this.state.settings);
    const plan: Plan = {
      rows: [],
      scope,
      guards,
      files: new Map(),
      settings: JSON.stringify(settings),
      completed: false,
    };
    const index = new Map<string, string[]>();
    const seenAtSource = new Set<string>();
    const readMedia = mediaPass(this.io, true);
    const candidates: Row[] = [];
    const targets = new Set(scope);
    const paths = new Set([...scope, ...guards]);
    for (const path of paths) {
      let source: string;
      try {
        source = await this.io.read(path);
      } catch (e) {
        throw new Error(`无法检查 ${path} 中的重复 ID，已停止。${errorText(e)}`);
      }
      const scan = parseDocument(source);
      plan.files.set(path, source);
      for (const { id, line } of scan.ids) {
        const locations = index.get(id) ?? [];
        locations.push(`${path} · ${line}`);
        index.set(id, locations);
        // A single-file command can target a pasted block outside its original
        // folder. Inspect only that ID's previously linked file if it still exists.
        const previous = this.state.entries[id]?.path;
        if (previous === path) seenAtSource.add(id);
        if (targets.has(path) && previous && this.io.exists(previous)) paths.add(previous);
      }
      if (!targets.has(path)) continue;
      for (const problem of scan.problems) plan.rows.push(issue(path, problem));
      for (const block of scan.blocks) {
        const row: Row = {
          path,
          line: block.line,
          title: block.text.展示名,
          id: block.id ?? randomUUID(),
          block,
          status: "error",
          merge: emptyMerge(),
        };
        plan.rows.push(row);
        candidates.push(row);
      }
    }
    for (const row of candidates) {
      try {
        const duplicates = index.get(row.id);
        if (duplicates && duplicates.length > 1)
          throw new Error(`重复 ID：${duplicates.join("、")}。保留原块 ID，只移除副本的 ID 行。`);
        if (row.block!.problem) throw new Error(row.block!.problem);
        row.local = await renderBlock(row.block!, row.path, settings, readMedia);
      } catch (e) {
        row.message = errorText(e);
      }
    }
    if (!candidates.some((r) => r.local)) return plan;
    progress?.("正在核对本机 Anki 配置…");
    plan.binding = await this.anki.inspect(
      this.state.binding,
      candidates.filter((r) => r.local).map((r) => r.block!.kind),
    );
    plan.appearance = this.anki.appearance;
    plan.installedKinds = kinds.filter((kind) => this.anki.hasModel(kind));
    const originals = await this.readBatch(candidates.filter((r) => r.local && r.block?.id));
    // A restored backup may predate ID insertion. A content match can warn
    // about a lost ID, but never authorizes guessing or rebinding an identity.
    const missing = new Map<string, string[]>();
    const emptyHash = hashField("");
    // A code card may consist entirely of an example. Empty usage fields
    // should never match each other when looking for a lost ID.
    const signature = (exampleOnly: boolean) => ["展示名", exampleOnly ? "推导" : "公式"] as const;
    const key = (path: string, field: string, hash: string) => JSON.stringify([path, field, hash]);
    for (const [id, entry] of Object.entries(this.state.entries)) {
      if (entry.phase === "reserved" || seenAtSource.has(id) || !targets.has(entry.path)) continue;
      for (const field of signature(entry.base.公式 === emptyHash)) {
        const hash = entry.base[field];
        if (!hash || hash === emptyHash) continue;
        const k = key(entry.path, field, hash);
        if (!missing.has(k)) missing.set(k, []);
        missing.get(k)!.push(id);
      }
    }
    let number = 0;
    for (const row of candidates) {
      progress?.(`正在比对 ${++number} / ${candidates.length}`);
      if (!row.local) continue;
      try {
        const entry = this.state.entries[row.id];
        const remote = originals.get(row.id);
        if (remote instanceof Error) throw remote;
        classify(row, entry, remote);
        // An ambiguous old label changes both its own field and the preceding
        // field. Protect both even if Anki also edited the old section.
        const oldLabels = row.block!.possibleLabels?.filter(
          ({ field }) =>
            row.merge.update.includes(field) ||
            row.merge.conflict.includes(field) ||
            (remote && entry?.base[field] && entry.base[field] !== emptyHash),
        );
        if (oldLabels?.length) {
          const lines = oldLabels
            .map(({ field, line }) => `第 ${line} 行「${fieldName(row.block!.kind, field)}」`)
            .join("、");
          row.message = `${lines}后有正文但没有冒号，可能导致内容分错栏。已跳过此卡。若是字段名，请加冒号或换行。若是正文，请另起一行写出要留空的标签。`;
          row.status = "protected";
        } else if (!row.block!.id && row.status === "create") {
          const values = row.local.values;
          const ids = [
            ...new Set(
              signature(!values.公式).flatMap(
                (field) => missing.get(key(row.path, field, hashField(values[field]))) ?? [],
              ),
            ),
          ];
          if (ids.length) {
            row.message =
              "文档里少了已同步的 ID，且这条的标题或正文与原记录相同。若恢复过备份，请先找回原 ID。";
            row.confirmation = { status: "create", label: "确认这是新内容，另建卡片", ids };
            row.status = "protected";
          }
        } else if (
          entry &&
          entry.path !== row.path &&
          row.status !== "protected" &&
          row.status !== "error"
        ) {
          row.message = `原关联文档为「${entry.path}」。请确认这是移动后的原件。若是副本，请取消并移除副本的 ID。`;
          row.confirmation = { status: row.status, label: "确认这是原卡片，沿用此 ID" };
          row.status = "protected";
        }
      } catch (e) {
        row.status = "error";
        row.message = errorText(e);
      }
    }
    plan.newKinds = [
      ...new Set(candidates.filter((r) => r.status === "create").map((r) => r.block!.kind)),
    ].filter((kind) => kind !== "formula" && !this.anki.hasModel(kind));
    return plan;
  }

  private async persist() {
    try {
      await this.io.save(this.state);
    } catch (e) {
      throw new StorageFailure("无法保存同步基准，后续写入已暂停。请检查磁盘并重新预览。" + errorText(e));
    }
  }

  // Publish a checkpoint in memory only as long as the durable copy agrees.
  // Rollback is important even when the user retries without reloading Obsidian.
  private async checkpoint(id: string, next: Entry) {
    const previous = this.state.entries[id];
    if (JSON.stringify(previous) === JSON.stringify(next)) return;
    this.state.entries[id] = next;
    try {
      await this.persist();
    } catch (e) {
      if (previous) this.state.entries[id] = previous;
      else delete this.state.entries[id];
      throw e;
    }
  }

  async apply(plan: Plan, progress?: (text: string) => void): Promise<Plan> {
    if (!plan.binding || plan.completed) throw new Error("没有待确认的预览，请重新预览。");
    if (plan.settings !== JSON.stringify(this.state.settings)) throw new Error("设置已变化，请重新预览。");
    await this.anki.inspect(
      this.state.binding ?? plan.binding,
      plan.rows.filter((r) => r.local).map((r) => r.block!.kind),
    );
    await this.anki.identify(plan.binding);
    if (
      this.anki.appearance !== plan.appearance ||
      kinds.some((kind) => this.anki.hasModel(kind) !== plan.installedKinds?.includes(kind))
    )
      throw new Error("预览后 Anki 笔记类型或样式已变化。请重新预览。");
    for (const [path, text] of plan.files) {
      if ((await this.io.read(path)) !== text)
        throw new Error(`预览后 ${path} 已变化。为避免错位，请重新预览。`);
    }

    if (
      plan.appearance === "upgrade" &&
      plan.rows.some(
        (r) => r.block?.kind === "formula" && r.local && !["error", "protected"].includes(r.status),
      )
    )
      await this.anki.upgradeAppearance();
    const byFile = new Map<string, Row[]>();
    for (const row of plan.rows) {
      if (!row.local || row.status === "error" || row.status === "protected") continue;
      const list = byFile.get(row.path) ?? [];
      list.push(row);
      byFile.set(row.path, list);
    }
    const readMedia = mediaPass(this.io, false);
    const checkExisting = [...byFile.values()].some((rows) =>
      rows.some((r) => CONTENT.some((k) => r.merge.equal.includes(k) && r.local?.media[k]?.length)),
    );
    const known = checkExisting ? await this.anki.mediaNames() : undefined;
    // Write a durable reservation before any ID appears in Markdown or any addNote.
    const reserved: string[] = [];
    const firstBinding = !this.state.binding;
    if (firstBinding) this.state.binding = plan.binding;
    for (const rows of byFile.values()) {
      for (const row of rows)
        if (!row.block!.id) {
          reserved.push(row.id);
          this.state.entries[row.id] = { path: row.path, phase: "reserved", base: {} };
        }
    }
    if (reserved.length || firstBinding) {
      try {
        await this.persist();
      } catch (e) {
        for (const id of reserved) delete this.state.entries[id];
        if (firstBinding) delete this.state.binding;
        throw e;
      }
    }
    let n = 0;
    for (const [path, rows] of byFile) {
      const source = plan.files.get(path)!;
      const ids = new Map(rows.filter((r) => !r.block!.id).map((r) => [r.line, r.id]));
      const expected = ids.size ? addIds(source, ids) : source;
      let originals: Map<string, Remote | Error>;
      try {
        originals = await this.readBatch(rows);
        if (ids.size) await this.io.replace(path, source, expected);
        if ((await this.io.read(path)) !== expected) throw new Error("文档在同步时发生变化，请重新预览。");
      } catch (e) {
        for (const row of rows) {
          row.status = "error";
          row.message = errorText(e);
        }
        continue;
      }
      for (const row of rows) {
        progress?.(`正在核验与同步 · ${++n} / ${plan.rows.length}`);
        try {
          const remote = originals.get(row.id);
          if (remote instanceof Error) throw remote;
          await this.applyRow(row, expected, remote, readMedia, known);
          row.done = true;
        } catch (e) {
          if (e instanceof StorageFailure) throw e;
          row.status = "error";
          row.message = errorText(e);
        }
      }
    }
    plan.completed = true;
    return plan;
  }

  private async applyRow(
    row: Row,
    expected: string,
    remote: Remote | undefined,
    readMedia: MediaReader,
    known?: Set<string>,
  ) {
    const { id, path, local } = row;
    const { values, deck, media } = local!;
    const entry = this.state.entries[id];
    const previewStatus = row.status;
    const permitted = row.merge.update;
    classify(row, entry, remote);
    if (row.status === "protected") return;
    if (previewStatus === "create" && remote)
      throw new Error("预览后发现同 ID 的笔记，已停止新增。请重新预览。");
    if (previewStatus !== "create" && !remote) throw new Error("预览后原笔记已消失，不会重建。");
    if (row.merge.update.some((k) => !permitted.includes(k)))
      throw new Error("Anki 状态已变化，请重新预览新增的改动。");

    const needed: readonly Field[] = remote ? row.merge.update : SYNCED;
    const mediaFields = CONTENT.filter(
      (k) =>
        media[k]?.length &&
        (needed.includes(k) ||
          (row.merge.equal.includes(k) &&
            (entry?.base[k] !== hashField(values[k]) ||
              media[k]!.some((asset) => !known?.has(asset.name))))),
    );
    const kind = row.block!.kind;
    if (!remote) await this.anki.prepare(deck, kind);
    if (mediaFields.length) {
      const refreshed = await renderBlock(row.block!, path, this.state.settings, readMedia);
      if (CONTENT.some((k) => values[k] !== refreshed.values[k]))
        throw new Error("预览后图片或音频已变化，请重新预览。");
      for (const k of mediaFields) {
        const uploaded = await this.anki.ensureMedia(refreshed.media[k] ?? [], known);
        if (row.merge.equal.includes(k) && uploaded) row.repaired = (row.repaired ?? 0) + uploaded;
      }
    }

    const verifyFile = async () => {
      try {
        if ((await this.io.read(path)) !== expected)
          throw new Error("同步期间文档已发生变化，未写入此条。请重新预览。");
      } catch (e) {
        throw new NotSent(errorText(e));
      }
    };

    let noteId: number;
    let before = remote;
    if (!remote) {
      if (!entry || entry.phase !== "reserved") throw new Error("缺少新增记录，已保护原笔记。");
      const sending: Entry = { path, phase: "sending", base: hashes(values) };
      await this.checkpoint(id, sending);
      try {
        await verifyFile();
        noteId = await this.anki.add(id, values, deck, kind);
      } catch (e) {
        if (e instanceof Rejected || e instanceof NotSent) await this.checkpoint(id, entry);
        throw e;
      }
    } else {
      noteId = remote.noteId;
      if (needed.length) {
        if (!entry) throw new Error("缺少更新基准，已保护原笔记。");
        // Record exactly which fields might change before dispatch. If the final
        // save fails (even across restart), no stale baseline can authorize them.
        const pending: Entry = {
          ...entry,
          phase: "linked",
          noteId,
          cardId: remote.cardId,
          pending: [...new Set([...(entry.pending ?? []), ...needed])],
        };
        await this.checkpoint(id, pending);
        try {
          await verifyFile();
          await this.anki.update(id, remote, (latest) => {
            before = latest;
            classify(row, entry, latest);
            if (row.merge.update.some((k) => !needed.includes(k)))
              throw new Error("Anki 出现预览之外的变化，已跳过，请重试。");
            const patch: Partial<Values> = {};
            for (const k of row.merge.update) patch[k] = values[k];
            return patch;
          });
        } catch (e) {
          if (e instanceof NotSent || e instanceof Rejected) await this.checkpoint(id, entry);
          throw e;
        }
      }
    }

    // A successful add normally needs just one final checkpoint. If reading
    // back fails, preserve the returned note number for safe reconciliation.
    let after: Remote | undefined;
    try {
      after = row.status === "same" ? before : await this.anki.lookup(id, kind, noteId, before?.cardId);
      if (!after) throw new Error("写后无法核对卡片。已保留原 ID，请重试。");
    } catch (e) {
      if (!remote) await this.checkpoint(id, { path, noteId, phase: "linked", base: hashes(values) });
      throw e;
    }
    const common = SYNCED.filter((k) => hashField(values[k]) === hashField(after.values[k]));
    const attempted: readonly Field[] = remote ? row.merge.update : SYNCED;
    const pending = [...new Set([...(entry?.pending ?? []), ...attempted])].filter(
      (k) => !common.includes(k),
    );
    const next: Entry = {
      path,
      noteId,
      cardId: after.cardId,
      phase: "linked",
      base: { ...entry?.base, ...hashes(values, common) },
      ...(pending.length ? { pending } : {}),
    };
    await this.checkpoint(id, next);
    if (attempted.some((k) => !common.includes(k))) {
      throw new Error("部分字段写后不一致。请关闭 Anki 编辑窗口，核对并重试。");
    }
  }
}

class StorageFailure extends Error {}
