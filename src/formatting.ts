import type { MarkdownIt, Token } from "markdown-it";

// Accept color values, never arbitrary CSS. Rebuild the output from known
// property names so events, URLs, attributes and extra declarations stay text.
function color(raw: string): string | undefined {
  const value = raw.trim();
  if (/^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(value)) return value;
  if (/^[a-z]{1,24}$/i.test(value)) return value;
  if (/^(?:rgba?|hsla?)\([\d.,% +\/-]{3,64}\)$/i.test(value)) return value;
}

function colorTag(tag: string, attrs: string) {
  if (tag === "mark" && !attrs) return "<mark>";
  const font = /^color\s*=\s*(?:"([^"]+)"|'([^']+)'|([#a-z0-9]+))$/i.exec(attrs);
  if (tag === "font" && font) {
    const value = color(font[1] ?? font[2] ?? font[3]!);
    if (value) return `<span style="color:${value}">`;
  }
  const style = /^style\s*=\s*(?:"([^"]+)"|'([^']+)')$/i.exec(attrs);
  if (!style) return;
  const rules: string[] = [];
  for (const item of (style[1] ?? style[2]!).split(";")) {
    if (!item.trim()) continue;
    const pair = /^\s*(color|background(?:-color)?)\s*:\s*(.+)$/i.exec(item);
    const value = pair && color(pair[2]!);
    if (!value) return;
    rules.push((pair![1]!.toLowerCase() === "color" ? "color:" : "background-color:") + value);
  }
  if (rules.length) return `<${tag === "mark" ? "mark" : "span"} style="${rules.join(";")}">`;
}

function pairStyles(tokens: Token[]) {
  const stack: Token[] = [];
  for (const token of tokens) {
    // A mismatched end tag can never close a card layout element.
    if (token.nesting === -1) {
      while (stack.length && stack.at(-1)!.level > token.level) stack.pop();
    }
    if (token.type !== "af_format") continue;
    const prev = stack.at(-1);
    const isClosing = token.info === "close" || (token.tag === "==" && prev?.tag === "==");
    if (!isClosing) {
      stack.push(token);
      continue;
    }
    if (!prev || prev.tag !== token.tag || prev.level !== token.level) continue;
    stack.pop();
    prev.type = token.type = "af_matched";
    token.markup =
      token.tag === "==" || token.tag === "mark"
        ? "</mark>"
        : token.tag === "font"
          ? "</span>"
          : `</${token.tag}>`;
  }
}

function inlineStyles(md: MarkdownIt) {
  md.inline.ruler.before("escape", "af_format", (state, silent) => {
    const { src, pos, posMax } = state;
    if (src[pos] !== "<" && !src.startsWith("==", pos)) return false;
    const rest = src.slice(pos, Math.min(posMax, pos + 350));
    let raw = "",
      tag = "",
      html = "",
      closing = false;
    if (rest.startsWith("==") && src[pos - 1] !== "=" && src[pos + 2] !== "=") {
      raw = tag = "==";
      html = "<mark>";
    } else if (rest[0] === "<") {
      const safe = /^<(\/?)(font|span|mark|u|sub|sup|kbd|br)\b([^<>\n]*)>/i.exec(rest);
      if (!safe) return false;
      raw = safe[0];
      tag = safe[2]!.toLowerCase();
      closing = !!safe[1];
      const attrs = safe[3]!.trim();
      if (tag === "br" && !closing && (!attrs || attrs === "/")) {
        if (!silent) state.push("hardbreak", "br", 0);
        state.pos += raw.length;
        return true;
      }
      if (tag === "br" || (closing && attrs)) return false;
      if (!closing) {
        if (!attrs && ["u", "sub", "sup", "kbd"].includes(tag)) html = `<${tag}>`;
        else if (["span", "mark", "font"].includes(tag)) html = colorTag(tag, attrs) ?? "";
        if (!html) return false;
      }
    } else return false;
    if (!silent) {
      const t = state.push("af_format", tag, 0);
      t.content = raw;
      t.info = closing ? "close" : "open";
      t.markup = html;
    }
    state.pos += raw.length;
    return true;
  });
  md.core.ruler.after("inline", "af_match_styles", ({ tokens }) => {
    for (const t of tokens) if (t.type === "inline" && t.children) pairStyles(t.children);
  });
  md.renderer.rules.af_format = (tokens, i) => md.utils.escapeHtml(tokens[i]!.content);
  md.renderer.rules.af_matched = (tokens, i) => tokens[i]!.markup;
}

// Preserve literal whitespace only in ordinary text. Using pre-wrap on the
// entire card would render the renderer's own newlines, including around TeX.
function whitespace(md: MarkdownIt) {
  md.inline.ruler.at("newline", (state, silent) => {
    if (state.src[state.pos] !== "\n") return false;
    if (!silent) state.push("softbreak", "br", 0);
    state.pos++;
    return true;
  });
  md.renderer.rules.text = (tokens, i) => {
    const escaped = md.utils.escapeHtml(tokens[i]!.content);
    const atStart = i === 0 || /^(?:soft|hard)break$/.test(tokens[i - 1]!.type);
    const atEnd = i === tokens.length - 1 || /^(?:soft|hard)break$/.test(tokens[i + 1]!.type);
    return escaped.replace(/[ \t]+/g, (s: string, offset: number) => {
      if (s === " " && !(atStart && offset === 0) && !(atEnd && offset + s.length === escaped.length))
        return s;
      return `<span style="white-space:pre-wrap;tab-size:4">${s}</span>`;
    });
  };
  md.core.ruler.before("inline", "af_layout", (state) => {
    if (state.inlineMode) return;
    const lines = state.src.split("\n");
    const seen = new Set<number>();
    const parents: Token[] = [];
    const ordered = new Map<Token, number>();
    const output: Token[] = [];
    for (const [idx, t] of state.tokens.entries()) {
      if (t.nesting === -1) parents.pop();
      const parent = parents.at(-1);
      if (t.type === "ordered_list_open") ordered.set(t, Number(t.attrGet("start") || 1));
      if (t.type === "list_item_open" && parent && ordered.has(parent)) {
        const n = Number(t.info);
        // Repeating "1." is standard Markdown auto-numbering. Keep explicit jumps.
        const next = ordered.get(parent)!;
        if (n !== 1 && n !== next) t.attrSet("value", String(n));
        ordered.set(parent, (n === 1 ? next : n) + 1);
      }
      if (t.nesting === 1) parents.push(t);
      const start = t.map?.[0];
      if (start !== undefined && t.type === "inline" && parent?.type === "paragraph_open") {
        const first = lines[start]!.replace(/^(?:[ \t]*> ?)+/, "");
        if (!parents.some((p) => p.type === "list_item_open")) {
          const indent = /^[ \t]+/.exec(first)?.[0];
          if (indent) t.content = indent + t.content;
        }
        const last = lines[t.map![1] - 1]!;
        const trailing = /[ \t]+$/.exec(last)?.[0];
        if (trailing && !t.content.endsWith(trailing)) t.content += trailing;
        if (state.tokens[idx - 2]?.type === "list_item_open" && /^\[[ xX]\]\s/.test(t.content)) {
          const checked = t.content[1] !== " ";
          t.content = t.content.slice(4);
          const task = new state.Token("af_task", "span", 0);
          task.content = checked ? "☑" : "☐";
          output.push(task);
          state.tokens[idx - 2]!.attrJoin("style", "list-style:none");
        }
      }
      if (start !== undefined && t.type !== "inline" && !seen.has(start)) {
        seen.add(start);
        let previous = start;
        while (previous > 0 && /^(?:[ \t]*>)*[ \t]*$/.test(lines[previous - 1]!)) previous--;
        const blanks = start - previous;
        if (previous > 0 && blanks > 0) {
          if (t.type === "list_item_open") t.attrJoin("style", `padding-top:${1.75 * blanks}em;`);
          else if (
            (t.type === "paragraph_open" && !t.hidden) ||
            [
              "ordered_list_open",
              "bullet_list_open",
              "blockquote_open",
              "table_open",
              "heading_open",
            ].includes(t.type)
          )
            t.attrJoin("style", `margin-top:${1.75 * blanks}em;`);
          else if (!t.hidden && !t.type.startsWith("tr_")) {
            const gap = new state.Token("af_blank", "div", 0);
            gap.content = String(blanks);
            output.push(gap);
          }
        }
      }
      output.push(t);
    }
    state.tokens = output;
  });
  md.renderer.rules.af_blank = (tokens, i) =>
    `<div class="af-blank" aria-hidden="true" style="height:${Number(tokens[i]!.content) * 1.75}em"></div>`;
  md.renderer.rules.af_task = (tokens, i) => `<span class="af-task">${tokens[i]!.content}</span> `;
}

export function installFormatting(md: MarkdownIt) {
  inlineStyles(md);
  whitespace(md);
}
