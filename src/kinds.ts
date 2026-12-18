import { MODEL, type Values } from "./types";

export const kinds = ["formula", "concept", "code"] as const;
export type CardKind = (typeof kinds)[number];

export const formats = {
  formula: {
    name: "公式",
    title: "公式名称",
    primary: "公式",
    secondary: "推导",
    icon: "sigma",
    model: MODEL,
  },
  concept: {
    name: "知识点",
    title: "知识点名称",
    primary: "要点",
    secondary: "说明",
    icon: "lightbulb",
    model: "知识点 · Obsidian v1",
  },
  code: {
    name: "代码",
    title: "函数或命令名称",
    primary: "用法",
    secondary: "示例",
    icon: "code-xml",
    model: "代码 · Obsidian v1",
  },
} as const;

// Keep the four logical slots in existing checkpoints and the merge engine.
// Display names, Anki field names and templates reflect the actual card type.
export function fieldName(kind: CardKind, field: string): string {
  const format = formats[kind];
  return field === "公式" ? format.primary : field === "推导" ? format.secondary : field;
}

export function ankiFields(kind: CardKind, values: Partial<Values>) {
  return Object.fromEntries(
    Object.entries(values).map(([field, value]) => [fieldName(kind, field), value]),
  );
}
