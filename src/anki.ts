import { request } from "node:http";
import { back, css, front, modelFor } from "./card";
import { ankiFields, fieldName, formats, kinds, type CardKind } from "./kinds";
import {
  FIELDS,
  MODEL,
  SYNCED,
  UUID,
  errorText,
  sha,
  type Binding,
  type Field,
  type Values,
} from "./types";
import type { Asset } from "./render";

type Action =
  | "version"
  | "getActiveProfile"
  | "getMediaDirPath"
  | "modelNames"
  | "modelFieldNames"
  | "modelTemplates"
  | "modelStyling"
  | "updateModelTemplates"
  | "updateModelStyling"
  | "deckNames"
  | "findNotes"
  | "notesInfo"
  | "retrieveMediaFile"
  | "getMediaFilesNames"
  | "createModel"
  | "createDeck"
  | "addNote"
  | "updateNoteFields"
  | "storeMediaFile";
export type Call = <T>(action: Action, params?: object) => Promise<T>;

// Only explicit AnkiConnect error replies are definite rejections. A dropped response
// to addNote must be reconciled by FormulaID before attempting another insert.
export class Rejected extends Error {}
// Failed before invoking a mutating action. This differs from losing its reply.
export class NotSent extends Error {}

export function loopback(port: number, key = "", timeout = 18000): Call {
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("本机端口必须是 1–65535 的整数。");
  return <T>(action: Action, params = {}) =>
    new Promise<T>((resolve, reject) => {
      const body = JSON.stringify({ action, version: 6, params, ...(key && { key }) });
      // Node's native HTTP transport doesn't send browser cookies, follow redirects,
      // use the system HTTP proxy or require broadening AnkiConnect's origin list.
      const req = request(
        {
          hostname: "127.0.0.1",
          family: 4,
          port,
          method: "POST",
          path: "/",
          agent: false,
          headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) },
        },
        (res) => {
          if (res.statusCode !== 200) {
            res.resume();
            reject(new Error(`AnkiConnect ${action} 返回 HTTP ${res.statusCode}，已停止。`));
            return;
          }
          const chunks: Buffer[] = [];
          let size = 0;
          res.on("data", (chunk: Buffer) => {
            size += chunk.length;
            if (size > 40 * 1024 * 1024) res.destroy(new Error("本机响应过大。"));
            else chunks.push(chunk);
          });
          res.on("error", reject);
          res.on("end", () => {
            try {
              const reply = JSON.parse(Buffer.concat(chunks).toString("utf8"));
              if (!reply || !Object.hasOwn(reply, "error") || !Object.hasOwn(reply, "result"))
                throw new Error();
              if (reply.error != null) {
                const message = String(reply.error);
                reject(new Rejected(`${action}：${key ? message.replaceAll(key, "•••") : message}`));
              } else resolve(reply.result as T);
            } catch {
              reject(new Error(`${action} 未收到 AnkiConnect v6 响应。请检查端口。`));
            }
          });
        },
      );
      req.setTimeout(timeout, () => req.destroy(new Error("响应超时，请先预览核对结果。")));
      req.on("error", (err: NodeJS.ErrnoException) => {
        const message = `无法完成 ${action}（127.0.0.1:${port}）。请确认桌面 Anki 已打开并启用 AnkiConnect。${errorText(err)}`;
        reject(
          err.syscall === "connect" && err.code === "ECONNREFUSED"
            ? new NotSent(message)
            : new Error(message),
        );
      });
      req.end(body);
    });
}

interface Reference {
  id: string;
  kind: CardKind;
  noteId?: number;
  cardId?: number;
}
interface Info {
  noteId: number;
  modelName: string;
  cards: number[];
  fields: Record<string, { value: string }>;
}

export interface Remote {
  kind: CardKind;
  noteId: number;
  cardId: number;
  values: Values;
}

export type Appearance = "new" | "current" | "upgrade" | "custom";
// Only exact released defaults are eligible. Never overwrite unrecognized HTML or CSS.
const oldBack = "7c1fd7955afc694f0407fd78c092282ca76f9f5d75094018379c355b02183fd6";
const oldStyles = new Set([
  "5df93a803e57cff9350a44f99b3656a4eb519cba4a544e01ded4e5ba3c962fff", // 1.0.x
  "eade0d95c8443d079439091be9726580dbef78e99310b5f4b2fb55c2e5c79baa", // 1.1.0
  "a66183550976fe9c360e9652bb6959fb43c901dcff230ffe4608f3173274b510", // 1.1.1 and 1.1.2
]);

export class Anki {
  appearance: Appearance = "new";
  private decks = new Set<string>();
  private models = new Set<CardKind>();
  private verifiedMedia = new Set<string>();
  private binding?: Binding;
  constructor(private call: Call) {}

  async identify(expected?: Binding): Promise<Binding> {
    const profile = await this.call<string>("getActiveProfile");
    const folder = await this.call<string>("getMediaDirPath");
    if (typeof profile !== "string" || !profile || typeof folder !== "string" || !folder) {
      throw new Error("未打开可识别的 Anki 用户配置，请先打开目标集合。");
    }
    const fingerprint = sha(profile + "\n" + folder.replace(/\\/g, "/"));
    if (expected && (profile !== expected.profile || fingerprint !== expected.fingerprint)) {
      throw new Error(
        `Anki 用户或媒体目录已切换。当前为“${profile}”，请切回原集合“${expected.profile}”后重试。`,
      );
    }
    return { profile, fingerprint };
  }

  private async verifyWriteTarget() {
    try {
      if (!this.binding) throw new Error("目标配置尚未确认。");
      await this.identify(this.binding);
    } catch (e) {
      throw new NotSent(errorText(e));
    }
  }

  private async write<T>(action: Action, params: object): Promise<T> {
    await this.verifyWriteTarget();
    return this.call<T>(action, params);
  }

  async inspect(expected?: Binding, targets: readonly CardKind[] = ["formula"]): Promise<Binding> {
    this.verifiedMedia.clear();
    const version = await this.call<number>("version");
    if (!Number.isInteger(version) || version < 6) throw new Error("请使用支持 v6 的 AnkiConnect。");
    this.binding = await this.identify(expected);
    const models = await this.call<string[]>("modelNames");
    if (!Array.isArray(models)) throw new Error("无法读取笔记类型列表。");
    this.models = new Set(kinds.filter((kind) => models.includes(formats[kind].model)));
    this.appearance = "new";
    for (const kind of new Set(targets)) if (this.models.has(kind)) await this.checkModel(kind);
    this.decks = new Set(await this.readDecks());
    return this.binding;
  }

  private async readDecks(): Promise<string[]> {
    const decks = await this.call<string[]>("deckNames");
    if (!Array.isArray(decks) || !decks.every((d) => typeof d === "string" && d.trim()))
      throw new Error("无法读取牌组列表。");
    return decks;
  }

  async listDecks(expected?: Binding) {
    const binding = await this.identify(expected);
    const decks = await this.readDecks();
    await this.identify(binding);
    const collator = new Intl.Collator("zh-CN", { numeric: true });
    return {
      profile: binding.profile,
      decks: [...new Set(decks)].sort(collator.compare),
    };
  }

  private async checkModel(kind: CardKind = "formula") {
    const params = { modelName: formats[kind].model };
    const fields = await this.call<string[]>("modelFieldNames", params);
    const templates = await this.call<Record<string, { Front: string; Back: string }>>(
      "modelTemplates",
      params,
    );
    if (
      !Array.isArray(fields) ||
      fields[0] !== FIELDS[0] ||
      FIELDS.some((name) => !fields.includes(fieldName(kind, name))) ||
      !templates ||
      Object.keys(templates).length !== 1
    ) {
      throw new Error(`“${params.modelName}”的字段或卡片数量不兼容。未覆盖已有模板，请先核对笔记类型。`);
    }
    if (kind !== "formula") return;
    const template = templates["公式"];
    this.appearance = "custom";
    if (
      template?.Front !== front ||
      typeof template.Back !== "string" ||
      fields.length !== FIELDS.length ||
      FIELDS.some((field, i) => field !== fields[i])
    )
      return;
    const style = await this.call<{ css: string }>("modelStyling", params);
    if (typeof style?.css !== "string") return;
    const needsBack = sha(template.Back) === oldBack;
    const needsCss = oldStyles.has(sha(style.css));
    if ((!needsBack && template.Back !== back) || (!needsCss && style.css !== css)) return;
    this.appearance = needsBack || needsCss ? "upgrade" : "current";
    return { needsBack, needsCss };
  }

  async upgradeAppearance() {
    const check = async () => {
      const pending = await this.checkModel();
      if (!pending) throw new Error("卡片模板或样式已变动，保留当前版本，请重新预览。");
      return pending;
    };
    let pending = await check();
    if (pending.needsBack) {
      await this.write("updateModelTemplates", {
        model: { name: MODEL, templates: { 公式: { Back: back } } },
      });
      pending = await check();
    }
    if (pending.needsCss) {
      await this.write("updateModelStyling", { model: { name: MODEL, css } });
      pending = await check();
    }
    if (pending.needsBack || pending.needsCss) throw new Error("卡片外观尚未完成更新。请重新预览后重试。");
  }

  hasModel(kind: CardKind) {
    return this.models.has(kind);
  }

  async prepare(deck: string, kind: CardKind) {
    if (!this.models.has(kind)) {
      await this.write("createModel", modelFor(kind));
      await this.checkModel(kind);
      this.models.add(kind);
    }
    if (!this.decks.has(deck)) {
      await this.write("createDeck", { deck });
      this.decks.add(deck);
    }
  }

  async lookup(id: string, kind: CardKind, noteId?: number, cardId?: number): Promise<Remote | undefined> {
    const item = (await this.lookupMany([{ id, kind, noteId, cardId }])).get(id);
    if (item instanceof Error) throw item;
    return item;
  }

  // Include all installed plugin models, even for a single-type sync. A UUID
  // reused in another template must never become a second card.
  async lookupMany(refs: Reference[]): Promise<Map<string, Remote | Error>> {
    const result = new Map<string, Remote | Error>();
    if (!this.models.size) return result;
    const names = [...this.models].map((kind) => `"note:${formats[kind].model}"`);
    const filter = names.length === 1 ? names[0]! : `(${names.join(" or ")})`;
    for (let start = 0; start < refs.length; start += 40) {
      const group = refs.slice(start, start + 40);
      const terms = group.map((ref) => {
        if (!UUID.test(ref.id)) throw new Error("无效的公式 ID。");
        return `"FormulaID:${ref.id}"`;
      });
      const query = filter + " " + (terms.length === 1 ? terms[0] : "(" + terms.join(" or ") + ")");
      const found = await this.call<number[]>("findNotes", { query });
      if (!Array.isArray(found) || found.some((n) => !Number.isSafeInteger(n)))
        throw new Error("无法校验 Anki 公式 ID。");
      const notes = Array.from(new Set([...found, ...group.flatMap((r) => (r.noteId ? [r.noteId] : []))]));
      if (!notes.length) continue;
      const records = await this.call<Info[]>("notesInfo", { notes });
      if (!Array.isArray(records) || records.length !== notes.length)
        throw new Error("Anki 笔记响应不完整。");
      const byNumber = new Map(records.filter((row) => row?.noteId).map((row) => [row.noteId, row]));
      if (found.some((id) => !byNumber.has(id))) throw new Error("查询到 ID，但无法读取笔记。请稍后重试。");
      const byId = new Map<string, Info[]>();
      for (const n of found) {
        const record = byNumber.get(n)!;
        const id = record.fields?.FormulaID?.value;
        if (!id || !group.some((r) => r.id === id))
          throw new Error("返回了不匹配的 FormulaID，已停止本批次。");
        const list = byId.get(id) ?? [];
        list.push(record);
        byId.set(id, list);
      }
      for (const ref of group) {
        const matches = byId.get(ref.id) ?? [];
        try {
          if (matches.length > 1) throw new Error("Anki 有多条笔记共用这个 ID，已全部跳过。");
          if (ref.noteId && matches.length && ref.noteId !== matches[0]?.noteId)
            throw new Error("Anki 笔记编号已变化，已阻止自动重绑。");
          if (!matches.length) {
            if (ref.noteId && byNumber.has(ref.noteId))
              throw new Error("笔记类型或 FormulaID 与本地记录不符，已停止更新该条。");
            continue;
          }
          result.set(ref.id, this.validate(matches[0]!, ref));
        } catch (e) {
          result.set(ref.id, new Error(errorText(e)));
        }
      }
    }
    return result;
  }

  private validate(row: Info, ref: Reference): Remote {
    if (row.modelName !== formats[ref.kind].model)
      throw new Error(
        `此 ID 关联「${row.modelName}」，与当前${formats[ref.kind].name}模板不符。请恢复原字段标记，原卡已保留。`,
      );
    if (row.fields?.FormulaID?.value !== ref.id) {
      throw new Error("笔记类型或 FormulaID 与本地记录不符，已停止更新该条。");
    }
    if (
      !Array.isArray(row.cards) ||
      row.cards.length !== 1 ||
      !Number.isSafeInteger(row.cards[0]) ||
      (ref.cardId && ref.cardId !== row.cards[0])
    )
      throw new Error("原卡片已删除、替换或数量异常，不重建卡片。");
    const values = {} as Values;
    for (const field of SYNCED) {
      const name = fieldName(ref.kind, field);
      const value = row.fields[name]?.value;
      if (typeof value !== "string") throw new Error(`Anki 缺少字段“${name}”。`);
      values[field] = value;
    }
    return { kind: ref.kind, noteId: row.noteId, cardId: row.cards[0]!, values };
  }

  async mediaNames(): Promise<Set<string> | undefined> {
    try {
      const names = await this.call<string[]>("getMediaFilesNames", { pattern: "af_*" });
      if (!Array.isArray(names) || names.some((n) => typeof n !== "string"))
        throw new Error("无法读取媒体列表。");
      return new Set(names);
    } catch (e) {
      // Older versions may not support this read-only optimization.
      if (e instanceof Rejected && /unsupported action|unknown action|not supported/i.test(e.message))
        return;
      throw e;
    }
  }

  async ensureMedia(assets: Asset[], known?: Set<string>) {
    let storedCount = 0;
    for (const { name, data } of assets) {
      if (this.verifiedMedia.has(name)) continue;
      if (!data) throw new Error("未重新读取附件，已停止媒体写入。");
      let previous = await this.call<string | false>("retrieveMediaFile", { filename: name });
      if (previous === false) {
        const stored = await this.write<string>("storeMediaFile", {
          filename: name,
          data: Buffer.from(data).toString("base64"),
          deleteExisting: false,
        });
        if (stored !== name) throw new Error(`媒体写入返回意外文件名：${name}。`);
        storedCount++;
        previous = await this.call<string | false>("retrieveMediaFile", { filename: name });
      }
      if (typeof previous !== "string" || sha(Buffer.from(previous, "base64")) !== sha(data)) {
        throw new Error(`Anki 同名媒体被改过，已保护原件：${name}。`);
      }
      this.verifiedMedia.add(name);
      known?.add(name);
    }
    return storedCount;
  }

  async add(id: string, values: Values, deck: string, kind: CardKind) {
    const noteId = await this.write<number>("addNote", {
      note: {
        deckName: deck,
        modelName: formats[kind].model,
        fields: { FormulaID: id, ...ankiFields(kind, values) },
        tags: [deck.replace(/\s+/g, "_")],
        options: { allowDuplicate: false },
      },
    });
    if (!Number.isSafeInteger(noteId) || noteId <= 0)
      throw new Error("新增未返回有效笔记编号。请重新预览以核对。");
    return noteId;
  }

  // Perform identity checks before the last field read. There is deliberately
  // no further awaited operation between the comparison and dispatch.
  async update(id: string, expected: Remote, select: (latest: Remote) => Partial<Record<Field, string>>) {
    await this.verifyWriteTarget();
    let fields: Partial<Values>;
    try {
      const latest = await this.lookup(id, expected.kind, expected.noteId, expected.cardId);
      if (!latest) throw new Error("写入前找不到原卡，不会重建。");
      fields = select(latest);
    } catch (e) {
      throw new NotSent(errorText(e));
    }
    if (Object.keys(fields).length)
      await this.call("updateNoteFields", {
        note: { id: expected.noteId, fields: ankiFields(expected.kind, fields) },
      });
  }
}
