import { createHash } from "node:crypto";
import type { FileDecks } from "./decks";

export const MODEL = "数理公式 · Obsidian v1";
export const CONTENT = ["展示名", "公式", "推导", "笔记"] as const;
export const SYNCED = [...CONTENT, "学科", "搜索链接"] as const;
export const FIELDS = ["FormulaID", ...SYNCED] as const;
export type Content = (typeof CONTENT)[number];
export type Field = (typeof SYNCED)[number];
export type Values = Record<Field, string>;
export type Hashes = Partial<Values>;

export interface Settings {
  folder: string;
  rootDeck: string;
  fileDecks: FileDecks;
  heading: number;
  search: string;
  port: number;
  previewFirst: boolean;
}

export const defaults: Settings = {
  folder: "",
  rootDeck: "数理",
  fileDecks: {},
  heading: 3,
  search: "https://www.google.com/search?q={query}",
  port: 8765,
  previewFirst: false,
};

export interface Binding {
  profile: string;
  fingerprint: string;
}

export interface Entry {
  path: string;
  // 'reserved' predates the first insert, 'sending' has an unknown outcome.
  phase: "reserved" | "sending" | "linked";
  noteId?: number;
  cardId?: number;
  base: Hashes;
  // An update was about to be dispatched. Until readback is durable these
  // fields cannot use the old shared baseline to authorize another write.
  pending?: Field[];
}

export interface State {
  version: 1;
  settings: Settings;
  binding?: Binding;
  entries: Record<string, Entry>;
}

export function initialState(): State {
  return { version: 1, settings: { ...defaults, fileDecks: {} }, entries: {} };
}

export function sha(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

export function hashField(value: string): string {
  return sha(value.normalize("NFC").replace(/\r\n?/g, "\n"));
}

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function loadState(raw: unknown): State {
  if (raw == null) return initialState();
  const data = raw as State;
  const error = new Error("插件同步记录异常，已停止写入。请恢复 data.json 备份，不要清空记录重试。");
  if (
    data.version !== 1 ||
    !data.settings ||
    !data.entries ||
    typeof data.entries !== "object" ||
    Array.isArray(data.entries)
  )
    throw error;
  if (data.binding && (typeof data.binding.profile !== "string" || !data.binding.fingerprint)) throw error;
  for (const [id, entry] of Object.entries(data.entries)) {
    if (
      !UUID.test(id) ||
      !data.binding ||
      !entry ||
      !["linked", "reserved", "sending"].includes(entry.phase) ||
      !entry.base ||
      typeof entry.base !== "object" ||
      typeof entry.path !== "string" ||
      (entry.phase === "linked" && !Number.isSafeInteger(entry.noteId)) ||
      (entry.pending !== undefined &&
        (entry.phase !== "linked" ||
          !Array.isArray(entry.pending) ||
          entry.pending.some((k) => !SYNCED.includes(k)))) ||
      Object.values(entry.base).some((h) => typeof h !== "string" || !/^[0-9a-f]{64}$/.test(h))
    )
      throw error;
  }
  const decks = data.settings.fileDecks;
  if (
    decks !== undefined &&
    (!decks ||
      typeof decks !== "object" ||
      Array.isArray(decks) ||
      Object.entries(decks).some(
        ([path, value]) => !/\.md$/i.test(path) || typeof value !== "string" || !value.trim(),
      ))
  )
    throw error;
  return { ...data, settings: { ...defaults, ...data.settings, fileDecks: { ...decks } } };
}
