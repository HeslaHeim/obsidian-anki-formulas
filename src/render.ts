import MarkdownIt, { type Token } from "markdown-it";
import type { Block } from "./parser";
import { subjectFor } from "./decks";
import { installCallouts } from "./callouts";
import { installCode, languageForFile } from "./code";
import { installFormatting } from "./formatting";
import { sha, type Content, type Settings, type Values } from "./types";
export { subjectFor };

export interface Asset {
  name: string;
  data?: Uint8Array;
}
export type ReadMedia = (target: string, source: string) => Promise<Uint8Array>;
export interface MediaSource {
  key: string;
  load: () => Promise<Uint8Array>;
}
type Digest = { hash: string; data?: Uint8Array };
export type MediaReader = ReadMedia | ((target: string, source: string) => Promise<Digest>);

function digest(data: Uint8Array, target: string): Digest {
  if (!data.length || data.length > 20 * 1024 * 1024) throw new Error(`附件为空或超过 20 MiB：${target}`);
  return { hash: sha(data), data };
}

// One cache per pass. Only hashes survive preview. During application keep a
// bounded LRU of bytes, keyed by resolved vault path rather than display name.
export function mediaPass(
  io: { media: ReadMedia; resolveMedia?: (target: string, source: string) => Promise<MediaSource> },
  preview: boolean,
): MediaReader {
  const cache = new Map<string, Digest>();
  const resolved = new Map<string, MediaSource>();
  let bytes = 0;
  return async (target: string, source: string) => {
    const ref = JSON.stringify([source, target]);
    let file = resolved.get(ref);
    if (!file) {
      file = io.resolveMedia
        ? await io.resolveMedia(target, source)
        : { key: ref, load: () => io.media(target, source) };
      resolved.set(ref, file);
    }
    const found = cache.get(file.key);
    if (found) {
      cache.delete(file.key);
      cache.set(file.key, found);
      return found;
    }
    const value = digest(await file.load(), target);
    if (preview) delete value.data;
    else bytes += value.data!.byteLength;
    cache.set(file.key, value);
    while (bytes > 32 * 1024 * 1024) {
      const oldest = cache.keys().next().value!;
      bytes -= cache.get(oldest)!.data!.byteLength;
      cache.delete(oldest);
    }
    return value;
  };
}
export interface Rendered {
  values: Values;
  deck: string;
  media: Partial<Record<Content, Asset[]>>;
}

const md = new MarkdownIt({ html: false, breaks: true, linkify: false, typographer: false });
installFormatting(md);
installCode(md);
installCallouts(md);
const escapeHtml = md.utils.escapeHtml;

function escaped(src: string, at: number): boolean {
  let start = at;
  while (start > 0 && src[start - 1] === "\\") start--;
  return (at - start) % 2 === 1;
}

function mathEnd(source: string, start: number, close: string): number {
  for (let at = source.indexOf(close, start); at !== -1; at = source.indexOf(close, at + 1)) {
    if (escaped(source, at)) continue;
    if (close === "$" && (/\s/.test(source[at - 1]!) || source[at + 1] === "$")) continue;
    return at;
  }
  return -1;
}

function mathHTML(tex: string, display: boolean): string {
  if (!tex.trim()) throw new Error("数学表达式为空。");
  // Anki parses TeX in text nodes. In particular, never insert <br> between aligned rows.
  const value = escapeHtml(tex.trim().replace(/\r\n?/g, "\n"));
  return display ? `<span class="af-display">\\[${value}\\]</span>` : `\\(${value}\\)`;
}

md.block.ruler.before(
  "fence",
  "af_math_block",
  (state, start, end, silent) => {
    const line = state.getLines(start, start + 1, state.blkIndent, false).trim();
    const close = line.startsWith("$$") ? "$$" : line.startsWith("\\[") ? "\\]" : "";
    if (!close) return false;
    let body = line.slice(2);
    for (let i = start; i < end; i++) {
      if (i !== start) body += "\n" + state.getLines(i, i + 1, state.blkIndent, false);
      const stop = mathEnd(body, 0, close);
      if (stop < 0) continue;
      if (body.slice(stop + 2).trim()) return false;
      if (!silent) {
        const token = state.push("af_math", "span", 0);
        token.content = mathHTML(body.slice(0, stop), true);
        token.map = [start, i + 1];
        state.line = i + 1;
      }
      return true;
    }
    if (!silent) throw new Error(`数学块缺少结束符 ${close}。`);
    return false;
  },
  { alt: ["paragraph", "blockquote", "list"] },
);

md.inline.ruler.before("escape", "af_math_inline", (state, silent) => {
  const { src, pos } = state;
  const open = src.slice(pos, pos + 2);
  const close =
    open === "$$"
      ? "$$"
      : open === "\\["
        ? "\\]"
        : open === "\\("
          ? "\\)"
          : src[pos] === "$" && !/\s/.test(src[pos + 1] ?? " ")
            ? "$"
            : "";
  if (!close) return false;
  const from = pos + close.length;
  const to = mathEnd(src, from, close);
  if (to === -1 || to >= state.posMax) {
    if (!silent && close !== "$") throw new Error(`数学表达式缺少结束符 ${close}。`);
    return false;
  }
  if (!silent) {
    const math = state.push("af_math", "span", 0);
    math.info = src.slice(pos, to + close.length);
    math.content = mathHTML(src.slice(from, to), close === "$$" || close === "\\]");
  }
  state.pos = to + close.length;
  return true;
});
md.renderer.rules.af_math = (tokens, i) => tokens[i]!.content;

md.inline.ruler.before("image", "af_wiki_image", (state, silent) => {
  if (!state.src.startsWith("![[", state.pos)) return false;
  const end = state.src.indexOf("]]", state.pos + 3);
  if (end === -1 || end >= state.posMax) return false;
  if (!silent) {
    const token = state.push("image", "img", 0);
    const [link, ...alias] = state.src.slice(state.pos + 3, end).split("|");
    token.attrSet("src", link!.trim());
    token.content = alias.join("|").trim();
    token.markup = "wiki";
  }
  state.pos = end + 2;
  return true;
});

// Ordinary vault links are readable text on other devices, never local paths.
md.renderer.rules.link_open = (tokens, i) => {
  const href = String(tokens[i]!.attrGet("href") ?? "");
  return /^https:\/\//i.test(href) ? `<a rel="noreferrer" href="${escapeHtml(href)}">` : "<span>";
};
md.renderer.rules.link_close = (tokens, i) => {
  let j = i;
  while (j && tokens[j]!.type !== "link_open") j--;
  return /^https:\/\//i.test(String(tokens[j]!.attrGet("href") ?? "")) ? "</a>" : "</span>";
};
md.renderer.rules.image = (tokens, i) => {
  const token = tokens[i]!;
  const name = String(token.attrGet("src"));
  if (!name?.match(/^af_[a-f0-9]{64}\.[a-z0-9]+$/)) throw new Error("媒体没有正确转换。");
  if (/\.(mp3|m4a|wav|ogg)$/.test(name)) return `[sound:${name}]`;
  const size = /^(.*?)(?:^|\|)(\d{1,4})(?:x\d{1,4})?$/.exec(token.content);
  const width = size && Number(size[2]) > 0 ? ` style="--af-image-limit:${Number(size[2])}px"` : "";
  return `<img src="${name}" alt="${escapeHtml(size ? size[1]! : token.content)}"${width}>`;
};

async function attach(tokens: Token[], source: string, read: MediaReader, assets: Asset[]): Promise<void> {
  for (const token of tokens) {
    if (token.type === "image") {
      const src = String(token.attrGet("src") || "");
      const path = token.markup === "wiki" ? src : decodeURIComponent(src);
      if (/^(?:[a-z][\w+.-]*:|[\\/]{1,2}|.*[\0\r\n])/i.test(path))
        throw new Error("只允许库内相对路径的图片或音频，请先保存附件。");
      const ext = /\.(png|jpe?g|gif|webp|avif|bmp|mp3|m4a|wav|ogg)$/i.exec(path)?.[1]?.toLowerCase();
      if (!ext) throw new Error(`不支持的附件“${path}”，请改用 PNG、JPG、WebP 等本地图片或常用音频。`);
      const raw = await read(path, source);
      const { hash, data } = raw instanceof Uint8Array ? digest(raw, path) : raw;
      const name = `af_${hash}.${ext}`;
      assets.push(data ? { name, data } : { name });
      token.attrSet("src", name);
    } else if (token.children) await attach(token.children, source, read, assets);
    else if (token.type === "text" && /!\[\[|!\[[^\]]*\]\(/.test(token.content))
      throw new Error("图片语法无效或使用了不安全的地址，请检查附件链接。");
  }
}

export async function renderMarkdown(
  markdown: string,
  path: string,
  read: MediaReader,
  assets: Asset[] = [],
): Promise<string> {
  if (!markdown.trim()) return "";
  const env = { afLanguage: languageForFile(path) };
  const tokens = md.parse(markdown, env);
  await attach(tokens, path, read, assets);
  return md.renderer.render(tokens, md.options, env).trim();
}

export function searchLink(engine: string, name: string): string {
  const bad = new Error("搜索地址必须是包含一个 {query} 的 HTTPS 网址，查询词须在路径、参数或片段中。");
  if (
    engine.split("{query}").length !== 2 ||
    !/^https:\/\/[^/?#{}]+[/?#]/i.test(engine) ||
    /[\s"<>\\]/.test(engine)
  )
    throw bad;
  let url: URL;
  try {
    url = new URL(engine.replace("{query}", "AF_QUERY"));
  } catch {
    throw bad;
  }
  if (url.protocol !== "https:" || url.username || url.password || !url.href.includes("AF_QUERY"))
    throw bad;
  const encoded = encodeURIComponent(name).replace(
    /[!'()*]/g,
    (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase(),
  );
  return escapeHtml(engine.replace("{query}", encoded));
}

export async function renderBlock(
  block: Block,
  path: string,
  settings: Settings,
  read: MediaReader,
): Promise<Rendered> {
  const { subject, deck } = subjectFor(path, settings.rootDeck, settings.fileDecks);
  const media: Rendered["media"] = {};
  const name = block.text.展示名;
  // Do not treat the title as arbitrary link markup (especially an image).
  const title = md.parseInline(name, {});
  if (title[0]?.children?.some((t) => t.type === "image" || t.type === "link_open"))
    throw new Error("标题请使用名称或行内数学式，不要放入链接或图片。");
  const words = title[0]?.children
    ?.map((t) => (t.type === "af_math" ? t.info : t.type === "af_matched" ? "" : t.content))
    .join("")
    .trim();
  const values: Values = {
    展示名: md.renderer.render(title, md.options, {}).trim(),
    公式: "",
    推导: "",
    笔记: "",
    学科: escapeHtml(subject),
    搜索链接: searchLink(settings.search, words || name),
  };
  for (const field of ["公式", "推导", "笔记"] as const) {
    const assets: Asset[] = [];
    let html = await renderMarkdown(block.text[field], path, read, assets);
    // Anki's conditional sections require an actually empty string. Empty
    // paragraphs, invisible spaces and link definitions must not leave a heading.
    if (
      !assets.length &&
      !/<hr\b/.test(html) &&
      !html.replace(/<[^>]*>/g, "").replace(/[\s\u200b\u200c\u200d\u2060\ufeff]/gu, "")
    )
      continue;
    if (
      block.kind === "formula" &&
      field === "推导" &&
      html &&
      !html.includes('class="af-callout"') &&
      [...block.text[field].replace(/!\[\[.*?\]\]|!\[.*?\]\(.*?\)|\s/g, "")].length > 50
    ) {
      html = `<details><summary>查看步骤</summary>${html}</details>`;
    }
    values[field] = html;
    if (assets.length) media[field] = assets;
  }
  if (!values.公式) {
    if (block.kind === "formula") throw new Error("公式内容为空。");
    if (block.kind === "concept") throw new Error("请填写知识点的要点。");
    if (!values.推导) throw new Error("请填写用法或示例，空代码块不会生成卡片。");
  }
  return { values, deck, media };
}
