import { hashField, SYNCED, type Field, type Hashes, type Values } from "./types";

export interface Merge {
  equal: Field[];
  update: Field[];
  keep: Field[];
  conflict: Field[];
}

export function emptyMerge(): Merge {
  return { equal: [], update: [], keep: [], conflict: [] };
}

export function hashes(values: Values, keys: readonly Field[] = SYNCED): Hashes {
  return Object.fromEntries(keys.map((k) => [k, hashField(values[k])]));
}

// 'base' is the most recent content known to be shared by BOTH sides.
// Never promote an Anki-only edit or a skipped conflict to a new baseline.
export function compare(base: Hashes, local: Values, remote: Values): Merge {
  const result = emptyMerge();
  for (const k of SYNCED) {
    const l = hashField(local[k]),
      r = hashField(remote[k]);
    if (l === r) result.equal.push(k);
    else if (base[k] === l) result.keep.push(k);
    else if (base[k] === r) result.update.push(k);
    else result.conflict.push(k);
  }
  // Don't redirect the search button to a rejected local title.
  if (
    !result.equal.includes("展示名") &&
    !result.update.includes("展示名") &&
    result.update.includes("搜索链接")
  ) {
    result.update = result.update.filter((k) => k !== "搜索链接");
    result.keep.push("搜索链接");
  }
  return result;
}
