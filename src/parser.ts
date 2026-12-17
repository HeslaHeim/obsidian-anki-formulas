import MarkdownIt, { type Token } from "markdown-it";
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

// Read block boundaries without parsing inline content or opening any attachments.
// Lists, blockquotes and code use the same nesting/indentation rules as the cards.
const structure = new MarkdownIt({ html: false });
structure.block.ruler.before(
  "fence",
  "af_region",
  (state, start, end, silent) => {
    const line = (i: number) => state.getLines(i, i + 1, state.blkIndent, false).trim();
    const first = line(start);
    const raw = state.src.slice(state.bMarks[start], state.eMarks[start]);
    const top = !state.blkIndent && !raw.trimStart().startsWith(">");
    const yaml = start === 0 && top && first === "---";
    const comment = first.startsWith("%%")
      ? "%%"
      : first.startsWith("<!--") && !markerPrefix.test(first)
        ? "-->"
        : "";
    // Stripping a compact label later must not expose a closing $$ as a new
    // opener. Leave only the label line visible to the field scanner.
    const boundary = top || /^\S/.test(raw);
    const field = boundary ? label.exec(first) : null;
    const body = field?.[3] ?? first;
    const math = body.startsWith("$$") ? "$$" : body.startsWith("\\[") ? "\\]" : "";
    // A flush-left field label terminates a list, even without an empty line.
    if (!yaml && !comment && !math) {
      if (!field && !(boundary && markerPrefix.test(first))) return false;
      if (silent) return true;
      if (!field && !first.includes("-->"))
        (state.env.problems as string[]).push(
          `第 ${start + 1} 行的注释缺少结束符 -->。请补全后重试，已跳过此文档。`,
        );
      state.line = start + 1;
      state.push("af_field", "", 0).map = [start, start + 1];
      return true;
    }
    if (silent) return true;
    const close = comment || math;
    let last = start;
    let closed = !yaml && body.slice(close === "-->" ? 4 : 2).includes(close);
    while (!closed && ++last < end) {
      const text = line(last);
      // A marker's "-->" belongs to the ID, not a preceding unfinished comment.
      if (!yaml && markerPrefix.test(text)) break;
      // A second complete formula is not the closing line of this block.
      // Plain closing delimiters may be followed by punctuation or prose.
      if (
        (math === "$$" && text.startsWith("$$") && text.slice(2).includes("$$")) ||
        (math === "\\]" && text.startsWith("\\["))
      )
        break;
      closed = yaml ? text === "---" || text === "..." : text.includes(close);
    }
    if (!closed) {
      const kind = yaml ? "文档属性" : comment ? "注释" : "数学块";
      (state.env.problems as string[]).push(
        `第 ${start + 1} 行的${kind}缺少结束符 ${yaml ? "---" : close}。请补全后重试，已跳过此文档。`,
      );
    }
    state.line = closed ? last + 1 : end;
    state.push(math ? "af_display" : "af_hidden", "", 0).map = [field ? start + 1 : start, state.line];
    return true;
  },
  { alt: ["paragraph", "blockquote", "list", "reference"] },
);

// true = structure, false = literal, null = metadata/comment. Feed a final
// newline so each consumed line of a fence has exactly one newline in content.
function visibleLines(lines: string[], problems: string[]): (boolean | null)[] {
  const visible: (boolean | null)[] = lines.map((line) => !/^(?: {4}|\t)/.test(line));
  const tokens: Token[] = [];
  structure.block.parse(lines.join("\n") + "\n", structure, { problems }, tokens);
  for (const token of tokens) {
    if (!token.map) continue;
    const [start, end] = token.map;
    if (token.type === "fence" && end - start !== (token.content.match(/\n/g)?.length ?? 0) + 2) {
      problems.push(`第 ${start + 1} 行的代码块缺少结束符 ${token.markup}。请补全后重试，已跳过此文档。`);
    }
    if (token.type === "af_hidden") visible.fill(null, start, end);
    else if (
      [
        "fence",
        "code_block",
        "af_display",
        "ordered_list_open",
        "bullet_list_open",
        "blockquote_open",
        "table_open",
      ].includes(token.type)
    ) {
      for (let i = start; i < end; i++) {
        const line = lines[i]!;
        if (token.type.endsWith("_open") && (markerPrefix.test(line) || label.test(line))) continue;
        if (visible[i] !== null) visible[i] = false;
      }
    }
  }
  return visible;
}

export function parseDocument(source: string): DocumentScan {
  const lines = source.replace(/^\uFEFF/, "").split(/\r?\n/);
  const scan: DocumentScan = { blocks: [], ids: [], problems: [] };
  const visible = visibleLines(lines, scan.problems);
  if (scan.problems.length) {
    // Keep possible duplicate guards even when no writes to this file are safe.
    lines.forEach((line, i) => {
      const id = marker.exec(line.trim())?.[1]?.toLowerCase();
      if (id && UUID.test(id)) scan.ids.push({ id, line: i + 1 });
    });
    return scan;
  }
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
