import { UUID, type Content } from "./types";

export interface Block {
  line: number;
  id?: string;
  text: Record<Content, string>;
  problem?: string;
}

export interface DocumentScan {
  blocks: Block[];
  ids: { id: string; line: number }[];
  problems: string[];
}

const marker = /^<!--\s*anki-formula\s*:\s*([^\s]+?)\s*-->$/i;
const markerPrefix = /^<!--\s*anki-formula\b/i;
const heading = /^ {0,3}(#{1,6})[ \t]+(.+?)\s*$/;
const fieldHeading = /^(公式|推导|笔记)[：:]?$/;
const label = /^(?:\*\*(公式|推导|笔记)[：:]?\*\*\s*[：:]?|(公式|推导|笔记)\s*[：:])\s*(.*)$/;
const formulaStart = /^(?:\$\$|\$(?!\s)(?:\\.|[^\r\n$\\])+\$|\\[\[(]|!\[\[|!\[[^\]]*\]\()/;

export function template(level = 3, title = "公式名称"): string {
  return `${"#".repeat(level)} ${title}\n\n$$\n\n$$\n\n**推导**\n\n\n**笔记**\n\n`;
}

export function idLine(id: string): string {
  if (!UUID.test(id)) throw new Error("公式 ID 无效。");
  return `<!-- anki-formula: ${id} -->`;
}

// Empty padding around field labels belongs to the template. Inside a field,
// indentation, tabs, literal spaces, and successive blank lines are content.
function fieldText(lines: string[]) {
  let first = 0,
    last = lines.length;
  while (first < last && !lines[first]!.trim()) first++;
  while (last > first && !lines[last - 1]!.trim()) last--;
  return lines.slice(first, last).join("\n");
}

// Line numbers always refer to the original document, including YAML and empty lines.
export function addIds(source: string, insertions: Map<number, string>): string {
  return source.replace(
    /[^\n]*(?:\n|$)/g,
    (() => {
      let n = 0;
      return (line: string) => {
        const id = insertions.get(++n);
        if (!id) return line;
        const eol = line.endsWith("\r\n") ? "\r\n" : "\n";
        return line.endsWith("\n") ? line + idLine(id) + eol : line + eol + idLine(id);
      };
    })(),
  );
}

// true = structure, false = literal (code/math), null = metadata/comment.
function visibleLines(lines: string[]): (boolean | null)[] {
  let yaml = lines[0]?.trim() === "---";
  let fence = "",
    comment = "",
    display = "";
  return lines.map((line, i) => {
    const t = line.trim();
    if (yaml) {
      if (i > 0 && (t === "---" || t === "...")) yaml = false;
      return null;
    }
    if (fence) {
      if (t.startsWith(fence) && t.split("").every((c) => c === fence[0])) fence = "";
      return false;
    }
    if (comment) {
      if (t.includes(comment)) comment = "";
      return null;
    }
    if (display) {
      if (t.includes(display)) display = "";
      return false;
    }
    const openFence = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (openFence) {
      fence = openFence[1]!;
      return false;
    }
    if (markerPrefix.test(t)) return true;
    for (const [start, end] of [
      ["<!--", "-->"],
      ["%%", "%%"],
    ] as const) {
      if (t.startsWith(start)) {
        if (!t.slice(start.length).includes(end)) comment = end;
        return null;
      }
    }
    // An indented code example can include an unmatched display delimiter.
    // It must not consume subsequent field labels or the next card.
    if (/^(?: {4}|\t)/.test(line)) return false;
    if (t.startsWith("$$") && !t.slice(2).includes("$$")) display = "$$";
    if (t.startsWith("\\[") && !t.slice(2).includes("\\]")) display = "\\]";
    return true;
  });
}

export function parseDocument(source: string): DocumentScan {
  const lines = source.replace(/^\uFEFF/, "").split(/\r?\n/);
  const visible = visibleLines(lines);
  const scan: DocumentScan = { blocks: [], ids: [], problems: [] };
  let current:
    | {
        line: number;
        level: number;
        title: string;
        id?: string;
        field: Exclude<Content, "展示名">;
        seen: Set<string>;
        values: Record<Exclude<Content, "展示名">, string[]>;
        marked: boolean;
        problem?: string;
      }
    | undefined;

  function finish() {
    if (!current) return;
    const { line, title, id, values, marked } = current;
    const formula = fieldText(values.公式);
    const check = formula.trim();
    if (id || marked || current.problem || formulaStart.test(check)) {
      const empty = !check || /^\$\$\s*\$\$$/.test(check) || /^\\\[\s*\\\]$/.test(check);
      const problem =
        current.problem ??
        (empty
          ? "公式为空，请填写公式后重试。"
          : !title || title === "公式名称"
            ? "请把标题改为实际的公式名称。"
            : undefined);
      scan.blocks.push({
        line,
        id,
        text: {
          展示名: title,
          公式: formula,
          推导: fieldText(values.推导),
          笔记: fieldText(values.笔记),
        },
        problem,
      });
    }
    current = undefined;
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!,
      t = line.trim();
    if (visible[i] === null) continue;
    if (visible[i] && markerPrefix.test(t)) {
      const id = marker.exec(t)?.[1]?.toLowerCase();
      if (id && UUID.test(id)) scan.ids.push({ id, line: i + 1 });
      if (!current) scan.problems.push(`第 ${i + 1} 行的公式 ID 没有对应标题。`);
      else if (
        !id ||
        !UUID.test(id) ||
        current.id ||
        current.seen.size ||
        current.values.公式.join("").trim()
      ) {
        current.problem = "公式 ID 格式异常、重复或位置错误。请保留标题下的原始 ID。";
      } else current.id = id;
      continue;
    }
    const h = visible[i] && heading.exec(line);
    const title = h ? h[2]!.replace(/[ \t]+#+\s*$/, "").trim() : "";
    const sub = h && current && h[1]!.length > current.level && fieldHeading.exec(title);
    if (h && !sub) {
      finish();
      const level = h[1]!.length;
      if (level >= 2 && level <= 5) {
        current = {
          line: i + 1,
          level,
          title,
          field: "公式",
          seen: new Set(),
          values: { 公式: [], 推导: [], 笔记: [] },
          marked: false,
        };
      }
      continue;
    }
    if (!current) continue;
    const m = visible[i] && !/^(?: {4}|\t)/.test(line) && label.exec(t);
    if (sub || m) {
      const key = (sub ? sub[1] : m && (m[1] ?? m[2])) as Exclude<Content, "展示名">;
      if (current.seen.has(key) || (key === "公式" && current.values.公式.join("").trim()))
        current.problem = `“${key}”出现多次，请合并同名字段。`;
      current.seen.add(key);
      current.field = key;
      if (key === "公式") current.marked = true;
      if (m && m[3]) current.values[key].push(m[3]);
    } else {
      current.values[current.field].push(line);
    }
  }
  finish();
  return scan;
}
