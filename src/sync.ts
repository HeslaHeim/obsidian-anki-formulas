import { randomUUID } from "node:crypto";
import { Anki, Rejected, type Remote, type Appearance } from "./anki";
import { addIds, parseDocument, type Block } from "./parser";
import { renderBlock, type ReadMedia, type Rendered } from "./render";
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
}

export interface Plan {
  rows: Row[];
  files: Map<string, string>;
  scope: string[];
  guards: string[];
  binding?: Binding;
  appearance?: Appearance;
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
    error: count("error"),
  };
}

function issue(path: string, message: string): Row {
  return { path, message, status: "error", merge: emptyMerge(), line: 0, id: "", title: path };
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
    row.merge = compare(entry?.base ?? {}, row.local!.values, remote.values);
    row.status = row.merge.update.length ? "update" : "same";
    if (!entry) row.message = "没有共同基准，只认领两端相同的字段。";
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
      rows.map(({ id }) => {
        const entry = this.state.entries[id];
        return { id, noteId: entry?.noteId, cardId: entry?.cardId };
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
        row.local = await renderBlock(row.block!, row.path, settings, this.io.media);
      } catch (e) {
        row.message = errorText(e);
      }
    }
    if (!candidates.some((r) => r.local)) return plan;
    progress?.("正在核对本机 Anki 配置…");
    plan.binding = await this.anki.inspect(this.state.binding);
    plan.appearance = this.anki.appearance;
    const originals = await this.readBatch(candidates.filter((r) => r.local && r.block?.id));
    let number = 0;
    for (const row of candidates) {
      progress?.(`正在比对 ${++number} / ${candidates.length}`);
      if (!row.local) continue;
      try {
        const entry = this.state.entries[row.id];
        const remote = originals.get(row.id);
        if (remote instanceof Error) throw remote;
        classify(row, entry, remote);
      } catch (e) {
        row.status = "error";
        row.message = errorText(e);
      }
    }
    return plan;
  }

  private async persist() {
    try {
      await this.io.save(this.state);
    } catch (e) {
      throw new StorageFailure("无法保存同步基准，后续写入已暂停。请检查磁盘并重新预览。" + errorText(e));
    }
  }

  async apply(plan: Plan, progress?: (text: string) => void): Promise<Plan> {
    if (!plan.binding || plan.completed) throw new Error("没有待确认的预览，请重新预览。");
    if (plan.settings !== JSON.stringify(this.state.settings)) throw new Error("设置已变化，请重新预览。");
    await this.anki.inspect(this.state.binding ?? plan.binding);
    await this.anki.identify(plan.binding);
    if (this.anki.appearance !== plan.appearance)
      throw new Error("预览后 Anki 笔记类型或样式已变化。请重新预览。");
    for (const [path, text] of plan.files) {
      if ((await this.io.read(path)) !== text)
        throw new Error(`预览后 ${path} 已变化。为避免错位，请重新预览。`);
    }

    if (
      plan.appearance === "upgrade" &&
      plan.rows.some((r) => r.local && !["error", "protected"].includes(r.status))
    )
      await this.anki.upgradeAppearance();
    const firstBinding = !this.state.binding;
    this.state.binding = plan.binding;
    const byFile = new Map<string, Row[]>();
    for (const row of plan.rows) {
      if (!row.local || row.status === "error" || row.status === "protected") continue;
      const list = byFile.get(row.path) ?? [];
      list.push(row);
      byFile.set(row.path, list);
    }
    // Write a durable reservation before any ID appears in Markdown or any addNote.
    let reserved = false;
    for (const rows of byFile.values()) {
      for (const row of rows)
        if (!row.block!.id) {
          reserved = true;
          this.state.entries[row.id] = { path: row.path, phase: "reserved", base: {} };
        }
    }
    if (reserved || firstBinding) await this.persist();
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
          await this.applyRow(row, expected, remote);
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

  private async applyRow(row: Row, expected: string, remote?: Remote) {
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
    // A manual conflict resolution can make the HTML identical while the new
    // asset is still missing on the Anki side. Check it on first convergence.
    const assets = CONTENT.filter(
      (k) => needed.includes(k) || (row.merge.equal.includes(k) && entry?.base[k] !== hashField(values[k])),
    ).flatMap((k) => media[k] ?? []);
    if (assets.length) {
      const refreshed = await renderBlock(row.block!, path, this.state.settings, this.io.media);
      if (CONTENT.some((k) => values[k] !== refreshed.values[k]))
        throw new Error("预览后图片或音频已变化，请重新预览。");
    }
    if (!remote) await this.anki.prepare(deck);
    await this.anki.ensureMedia(assets);

    if (needed.length && (await this.io.read(path)) !== expected) {
      throw new Error("同步期间文档已发生变化，未写入此条。请重新预览。");
    }
    let noteId: number;
    let before: Remote | undefined = remote;
    if (!remote) {
      if (!entry || entry.phase !== "reserved") throw new Error("缺少新增记录，已保护原笔记。");
      entry.phase = "sending";
      entry.base = hashes(values);
      await this.persist();
      try {
        noteId = await this.anki.add(id, values, deck);
      } catch (e) {
        if (e instanceof Rejected) {
          entry.phase = "reserved";
          entry.base = {};
          await this.persist();
        }
        throw e;
      }
      entry.phase = "linked";
      entry.noteId = noteId;
      await this.persist();
    } else {
      noteId = remote.noteId;
      if (row.merge.update.length) {
        // Re-read after media upload. Never push a complete note or stale values.
        before = await this.anki.lookup(id, noteId, remote.cardId);
        if (!before) throw new Error("写入前找不到原卡，不会重建。");
        classify(row, entry, before);
        if (row.merge.update.some((k) => !permitted.includes(k)))
          throw new Error("Anki 出现预览之外的变化，已跳过，请重试。");
        const patch: Partial<Values> = {};
        for (const k of row.merge.update) patch[k] = values[k];
        await this.anki.update(noteId, patch);
      }
    }
    const after = row.status === "same" ? before : await this.anki.lookup(id, noteId, before?.cardId);
    if (!after) throw new Error("写后无法核对卡片。已保留原 ID，请重试。");
    const common = SYNCED.filter((k) => hashField(values[k]) === hashField(after.values[k]));
    const next: Entry = {
      path,
      noteId,
      cardId: after.cardId,
      phase: "linked",
      base: { ...entry?.base, ...hashes(values, common) },
    };
    if (JSON.stringify(entry) !== JSON.stringify(next)) {
      this.state.entries[id] = next;
      await this.persist();
    }
    if ((remote ? row.merge.update : SYNCED).some((k) => !common.includes(k))) {
      throw new Error("部分字段写后不一致。请关闭 Anki 编辑窗口，核对并重试。");
    }
  }
}

class StorageFailure extends Error {}
