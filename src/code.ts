import type { MarkdownIt } from "markdown-it";
import hljs from "highlight.js/lib/core";
import python from "highlight.js/lib/languages/python";
import matlab from "highlight.js/lib/languages/matlab";
import javascript from "highlight.js/lib/languages/javascript";
import typescript from "highlight.js/lib/languages/typescript";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import csharp from "highlight.js/lib/languages/csharp";
import java from "highlight.js/lib/languages/java";
import go from "highlight.js/lib/languages/go";
import rust from "highlight.js/lib/languages/rust";
import sql from "highlight.js/lib/languages/sql";
import bash from "highlight.js/lib/languages/bash";
import powershell from "highlight.js/lib/languages/powershell";
import json from "highlight.js/lib/languages/json";
import xml from "highlight.js/lib/languages/xml";
import css from "highlight.js/lib/languages/css";
import r from "highlight.js/lib/languages/r";
import julia from "highlight.js/lib/languages/julia";
import lua from "highlight.js/lib/languages/lua";
import ruby from "highlight.js/lib/languages/ruby";
import swift from "highlight.js/lib/languages/swift";
import kotlin from "highlight.js/lib/languages/kotlin";
import yaml from "highlight.js/lib/languages/yaml";
import latex from "highlight.js/lib/languages/latex";

const languages = {
  python,
  matlab,
  javascript,
  typescript,
  c,
  cpp,
  csharp,
  java,
  go,
  rust,
  sql,
  bash,
  powershell,
  json,
  xml,
  css,
  r,
  julia,
  lua,
  ruby,
  swift,
  kotlin,
  yaml,
  latex,
};
for (const [name, grammar] of Object.entries(languages)) hljs.registerLanguage(name, grammar);

const aliases = new Map<string, string>();
for (const language of Object.keys(languages)) aliases.set(language, language);
for (const [language, short] of Object.entries({
  python: "py python3 py3",
  matlab: "m",
  javascript: "js jsx",
  typescript: "ts tsx",
  cpp: "c++ cxx cc",
  csharp: "c# cs",
  go: "golang",
  rust: "rs",
  bash: "sh shell zsh",
  powershell: "ps1 pwsh",
  xml: "html htm svg",
  ruby: "rb",
  kotlin: "kt",
  julia: "jl",
  yaml: "yml",
  latex: "tex",
  sql: "mysql postgresql sqlite",
}))
  for (const alias of short.split(" ")) aliases.set(alias, language);

// Only the document's own name can suggest a language. Ambiguous names
// deliberately leave the fence unlabelled, so the writer can choose.
export function languageForFile(path: string): string {
  const name = path.split(/[\\/]/).pop()!.replace(/\.md$/i, "").normalize("NFKC").trim().toLowerCase();
  if (aliases.has(name)) return aliases.get(name)!;
  const found = new Set<string>();
  for (const word of name.match(/[a-z][a-z0-9]*(?:\+\+|#)?/g) ?? []) {
    const language = aliases.get(word);
    if (language && (word !== "m" || name === "m")) found.add(language);
  }
  return found.size === 1 ? [...found][0]! : "";
}

export function installCode(md: MarkdownIt) {
  // Anki scans raw HTML for sound and LaTeX directives before the webview
  // sees it. Preserve their literal spelling when teaching these in code.
  for (const type of ["code_inline", "code_block", "fence"] as const) {
    const original = md.renderer.rules[type]!;
    md.renderer.rules[type] = (...args) =>
      original(...args).replace(/\[(?=sound:|\/?latex\]|\/?\${1,2}\]|\/?anki:tts\b)/gi, "&#91;");
  }
  md.core.ruler.before("af_layout", "af_fences", (state) => {
    if (state.inlineMode) return;
    state.tokens = state.tokens.filter((token) => {
      if (token.type !== "fence") return true;
      if (!token.content.replace(/[\s\u200b\u200c\u200d\u2060\ufeff]/gu, "")) return false;
      if (!token.info.trim() && typeof state.env.afLanguage === "string") token.info = state.env.afLanguage;
      return true;
    });
  });
  // Highlight on the desktop at sync time. Returning "" delegates escaping
  // to MarkdownIt for plain text, unsupported languages and very large samples.
  md.options.highlight = (source, info) => {
    const language = aliases.get(info.toLowerCase());
    if (!language || source.length > 50000) return "";
    try {
      return hljs.highlight(source, { language, ignoreIllegals: true }).value;
    } catch {
      return "";
    }
  };
}
