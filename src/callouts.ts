import type { MarkdownIt, Token } from "markdown-it";

const groups = [
  ["tip hint important success check done", "28,170,138"],
  ["warning caution attention question help faq", "222,149,37"],
  ["failure fail missing danger error bug", "224,82,100"],
  ["example", "148,106,220"],
  ["quote cite", "137,150,165"],
  ["abstract summary tldr", "32,165,190"],
] as const;
const header = /^ {0,3}>[ \t]*\[!([a-z0-9_-]+)(?:\|[^\]\n]*)?\]([+-]?)[ \t]*(.*)$/i;

export function installCallouts(md: MarkdownIt) {
  md.block.ruler.before(
    "blockquote",
    "af_callout",
    (state, start, end, silent) => {
      const line = (at: number) => state.getLines(at, at + 1, state.blkIndent, false);
      const m = header.exec(line(start));
      if (!m) return false;
      if (silent) return true;
      const depth = Number(state.env.afCalloutDepth ?? 0);
      if (depth >= 12) throw new Error("Callout 嵌套超过 12 层，请减少嵌套。");
      const kind = m[1]!.toLowerCase(),
        mode = m[2]!;
      const title = m[3]!.trim() || kind[0]!.toUpperCase() + kind.slice(1);
      const rgb = groups.find(([names]) => names.split(" ").includes(kind))?.[1] ?? "65,143,227";
      const body: string[] = [];
      let next = start + 1,
        fence = "";
      for (; next < end; next++) {
        const raw = line(next);
        const quoted = /^ {0,3}>[ \t]?(.*)$/.exec(raw);
        if (!quoted || (!fence && header.test(raw))) break;
        const text = quoted[1]!;
        const marker = /^ {0,3}(`{3,}|~{3,})/.exec(text)?.[1];
        if (fence) {
          if (marker?.startsWith(fence) && text.trim() === marker) fence = "";
        } else if (marker) fence = marker;
        body.push(text);
      }

      const outer = mode ? "details" : "div";
      const label = mode ? "summary" : "div";
      const open = state.push("af_callout_open", outer, 1);
      open.map = [start, next];
      open.content = `<${outer} class="af-callout" data-callout="${kind}"${mode === "+" ? " open" : ""} style="background-color:rgba(${rgb},.10);border-left:3px solid rgb(${rgb})"><${label} class="af-callout-title">`;
      const caption = state.push("inline", "", 0);
      caption.content = title;
      caption.children = [];
      state.push("af_callout_body", "", 0).content = `</${label}><div class="af-callout-body">`;
      // Parse the quoted content with the same rules (including images, math and
      // nested callouts). Keep one flat token stream for the media safety pass.
      const children: Token[] = [];
      state.md.block.parse(body.join("\n"), md, { ...state.env, afCalloutDepth: depth + 1 }, children);
      for (const child of children) {
        child.level += state.level;
        if (child.map) child.map = [child.map[0] + start + 1, child.map[1] + start + 1];
        state.tokens.push(child);
      }
      state.push("af_callout_close", outer, -1).content = `</div></${outer}>\n`;
      state.line = next;
      return true;
    },
    { alt: ["paragraph", "blockquote", "list"] },
  );
  for (const rule of ["af_callout_open", "af_callout_body", "af_callout_close"])
    md.renderer.rules[rule] = (tokens, i) => tokens[i]!.content;
}
