import MarkdownIt, { type Token } from "markdown-it";
import { UUID, type Content } from "./types";
import { formats, type CardKind } from "./kinds";

type BodyField = Exclude<Content, "展示名">;
type PossibleLabel = { field: "推导" | "笔记"; line: number };

export interface Block {
  kind: CardKind;
  line: number;
  id?: string;
  text: Record<Content, string>;
  possibleLabels?: PossibleLabel[];
  problem?: string;
}

export interface DocumentScan {
  blocks: Block[];
  ids: { id: string; line: number }[];
  problems: string[];
}

const marker = /^<!--\s*anki-formula\s*:\s*([^\s]+?)\s*-->$/i;
const markerPrefix = /^<!--\s*anki-formula\b/i;
const blockEnd = "<!-- anki-end -->";
const heading = /^ {0,3}(#{1,6})[ \t]+(.+?)\s*$/;
const fieldHeading = /^(公式|推导|笔记|要点|说明|用法|示例)[：:]?$/;
const bold = /^\*\*(公式|推导|笔记|要点|说明|用法|示例)([：:]?)\*\*(.*)$/;
const inline = /^(公式|推导|笔记|说明|示例)\s*[：:]\s*(.*)$/;
const formulaStart = /^(?:\$\$|\$(?!\s)(?:\\.|[^\r\n$\\])+\$|\\[\[(]|!\[\[|!\[[^\]]*\]\()/;

// A bold word at the start of a sentence is ordinary prose. Preserve the
// original compact formula syntax, including "**公式** $$" on the first line.
function readLabel(text: string, allowCompactFormula = true): { field: string; value: string } | undefined {
  const plain = inline.exec(text);
  if (plain) return { field: plain[1]!, value: plain[2]! };
  const match = bold.exec(text);
  if (!match) return;
  const field = match[1]!;
  const rest = match[3]!.trimStart();
  if (rest && !match[2] && !/^[：:]/.test(rest) && !(field === "公式" && allowCompactFormula)) return;
  return { field, value: rest.replace(/^[：:]\s*/, "") };
}

function slot(kind: CardKind, label: string): BodyField | undefined {
  if (label === "笔记") return "笔记";
  if (label === formats[kind].primary) return "公式";
  if (label === formats[kind].secondary) return "推导";
}

export function template(level = 3, title?: string, kind: CardKind = "formula", language = ""): string {
  const format = formats[kind];
  const main = kind === "formula" ? "$$\n\n$$" : `**${format.primary}**：\n`;
  const example = kind === "code" ? "\n```" + language + "\n\n```" : "";
  return `${"#".repeat(level)} ${title ?? format.title}\n\n${main}\n\n**${format.secondary}**\n${example}\n\n**笔记**\n\n`;
}

// If there is ordinary prose after the cursor, stop before it. At the end
// of a note or immediately before a new heading the normal boundary suffices.
export function insertionEnd(rest: string, level: number, kind: CardKind): string {
  const first = rest.split(/\r?\n/).find((line) => line.trim());
  if (!first || first.trim() === blockEnd) return "";
  const h = heading.exec(first);
  if (h) {
    const label = fieldHeading.exec(h[2]!.replace(/[ \t]+#+\s*$/, "").trim());
    if (h[1]!.length <= level || !label || !slot(kind, label[1]!)) return "";
  }
  return blockEnd + "\n\n";
}

// A new heading must not shorten the body of an existing linked card.
// Ignore line numbers, template padding and ordinary edits outside the blocks.
export function insertionProblem(
  source: string,
  from: number,
  to: number,
  insertion: string,
): string | undefined {
  if (!/<!--\s*anki-formula\b/i.test(source)) return;
  const original = parseDocument(source);
  if (!original.ids.length) return;
  // An unfinished fence elsewhere can leave IDs but no readable blocks.
  // Don't mistake that for a document with no linked cards.
  if (original.problems.length) {
    const reason = original.problems[0]!.split("。")[0];
    return `未插入模板。${reason}。请修复后重试。`;
  }
  const before = original.blocks.filter((block) => block.id);
  const proposed = parseDocument(source.slice(0, from) + insertion + source.slice(to));
  const after = proposed.blocks.filter((block) => block.id);
  if (
    proposed.problems.length ||
    before.length !== after.length ||
    before.some((a, i) => {
      const b = after[i]!;
      return (
        a.id !== b.id ||
        a.kind !== b.kind ||
        a.text.展示名 !== b.text.展示名 ||
        a.text.公式 !== b.text.公式 ||
        a.text.推导 !== b.text.推导 ||
        a.text.笔记 !== b.text.笔记
      );
    })
  )
    return "这里插入模板会截断已同步的卡片。请移到卡片末尾或下一个标题前再插入。";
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
    const ending = top && first === blockEnd;
    const comment = first.startsWith("%%")
      ? "%%"
      : first.startsWith("<!--") && !markerPrefix.test(first) && !ending
        ? "-->"
        : "";
    // Stripping a compact label later must not expose a closing $$ as a new
    // opener. Leave only the label line visible to the field scanner.
    const boundary = top || /^\S/.test(raw);
    const field = boundary ? readLabel(first) : null;
    const body = field?.value ?? first;
    const math = body.startsWith("$$") ? "$$" : body.startsWith("\\[") ? "\\]" : "";
    // A flush-left field label terminates a list, even without an empty line.
    if (!yaml && !comment && !math) {
      if (!field && !ending && !(boundary && markerPrefix.test(first))) return false;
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
        if (
          token.type.endsWith("_open") &&
          (markerPrefix.test(line) || readLabel(line) || line === blockEnd)
        )
          continue;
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
        kind: CardKind;
        id?: string;
        field: BodyField;
        seen: Set<string>;
        possible: PossibleLabel[];
        values: Record<BodyField, string[]>;
        marked: boolean;
        problem?: string;
      }
    | undefined;

  function finish() {
    if (!current) return;
    const { line, title, id, values, marked, possible, seen, kind } = current;
    const format = formats[kind];
    const formula = fieldText(values.公式);
    const check = formula.trim();
    if (id || marked || current.problem || formulaStart.test(check)) {
      const empty = !check || /^\$\$\s*\$\$$/.test(check) || /^\\\[\s*\\\]$/.test(check);
      const problem =
        current.problem ??
        (empty && kind !== "code"
          ? `${format.primary}为空，请填写${format.primary}后重试。`
          : !title || title === format.title
            ? `请把标题改为实际的${format.title}。`
            : undefined);
      const possibleLabels = possible.filter(({ field }) => !seen.has(field));
      scan.blocks.push({
        kind,
        line,
        id,
        ...(possibleLabels.length ? { possibleLabels } : {}),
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
    if (visible[i] && t === blockEnd) {
      finish();
      continue;
    }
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
    const subField = sub && current ? slot(current.kind, sub[1]!) : undefined;
    if (h && !subField) {
      finish();
      const level = h[1]!.length;
      if (level >= 2 && level <= 5) {
        current = {
          line: i + 1,
          level,
          title,
          kind: "formula",
          field: "公式",
          seen: new Set(),
          possible: [],
          values: { 公式: [], 推导: [], 笔记: [] },
          marked: false,
        };
      }
      continue;
    }
    if (!current) continue;
    const m = visible[i] ? readLabel(t, current.field === "公式" && current.kind === "formula") : undefined;
    // Only the first bold primary label opts a heading into a non-math
    // template. Ordinary text, code samples and labels later in a note don't.
    if (
      (m?.field === "要点" || m?.field === "用法") &&
      !current.seen.size &&
      !current.values.公式.some((s) => s.trim())
    )
      current.kind = m.field === "要点" ? "concept" : "code";
    const key = subField ?? (m && slot(current.kind, m.field));
    if (key) {
      if (current.seen.has(key) || (key === "公式" && current.values.公式.join("").trim()))
        current.problem = `“${m?.field ?? title}”出现多次，请合并同名字段。`;
      current.seen.add(key);
      current.field = key;
      if (key === "公式") current.marked = true;
      if (m?.value) current.values[key].push(m.value);
    } else {
      // In 1.1.x these prefixes also opened a section without a colon. Retain
      // the line number so upgrades can protect existing non-empty Anki fields.
      const old = visible[i] && bold.exec(t);
      const oldField = old && slot(current.kind, old[1]!);
      if (oldField === "推导" || oldField === "笔记")
        current.possible.push({ field: oldField, line: i + 1 });
      current.values[current.field].push(line);
    }
  }
  finish();
  return scan;
}
