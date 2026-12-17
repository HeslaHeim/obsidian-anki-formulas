import type { State } from "./types";

// Deck choices are for creation only. Updating an existing note never moves a card.
export type FileDecks = Record<string, string>;

export function deckName(value: string): string {
  const parts = value.split("::").map((s) => s.trim());
  if (parts.some((s) => !s || /[:\x00-\x1f"<>]/.test(s))) {
    throw new Error("牌组名称无效。请用两个英文冒号分隔层级，每一层都要有名称。");
  }
  return parts.join("::");
}

export function subjectFor(path: string, root: string, overrides?: FileDecks) {
  const subject = path.split("/").pop()!.replace(/\.md$/i, "").trim();
  if (!subject || /[:\x00-\x1f"<>]/.test(subject)) throw new Error("请检查学科文件名。");
  const exact = overrides && Object.hasOwn(overrides, path) ? overrides[path] : undefined;
  return { subject, deck: exact !== undefined ? deckName(exact) : deckName(root) + "::" + subject };
}

export function remapDecks(decks: FileDecks, from: string, to?: string): FileDecks {
  const affected = Object.keys(decks).filter((p) => p === from || p.startsWith(from + "/"));
  if (!affected.length) return decks;
  const next = { ...decks };
  for (const path of affected) {
    delete next[path];
    if (to) next[to + path.slice(from.length)] = decks[path]!;
  }
  return next;
}

// Keep the duplicate-ID guard pointed at the real source even outside the
// configured folder. Deletions retain history so they cannot recreate cards.
export function remapPaths(state: State, from: string, to?: string): boolean {
  if (!from || from === to) return false;
  const { settings } = state;
  const moved = (path: string) => path === from || path.startsWith(from + "/");
  const decks = remapDecks(settings.fileDecks, from, to);
  let changed = decks !== settings.fileDecks;
  settings.fileDecks = decks;
  if (moved(settings.folder)) {
    settings.folder = to ? to + settings.folder.slice(from.length) : "";
    changed = true;
  }
  if (to)
    for (const entry of Object.values(state.entries)) {
      if (!moved(entry.path)) continue;
      entry.path = to + entry.path.slice(from.length);
      changed = true;
    }
  return changed;
}
