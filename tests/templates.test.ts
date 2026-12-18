import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import MarkdownIt from "markdown-it";
import { languageForFile } from "../src/code";
import { modelFor, css } from "../src/card";
import { formats, kinds, ankiFields } from "../src/kinds";
import { idLine, insertionEnd, insertionProblem, parseDocument, template } from "../src/parser";
import { renderBlock, renderMarkdown } from "../src/render";
import { defaults, MODEL, sha } from "../src/types";
import { totals } from "../src/sync";
import { Lab, path } from "./fakes";

const none = async () => {
  throw Error("unexpected attachment");
};
const py = "课堂/python.md";
const file = async (name: string) => readFile("examples/" + name + ".md", "utf8");
async function render(text: string, source = py) {
  const scan = parseDocument(text);
  assert.deepEqual(scan.problems, []);
  assert.equal(scan.blocks.length, 1);
  const block = scan.blocks[0]!;
  if (block.problem) throw Error(block.problem);
  return ankiFields(block.kind, (await renderBlock(block, source, defaults, none)).values);
}

test("language is inferred from the filename, never from the parent, ambiguous names stay blank", () => {
  for (const [name, expected] of Object.entries({
    "python.md": "python",
    "课堂/MaTlAb.MD": "matlab",
    "语言\\Python基础.md": "python",
    "Python 3.md": "python",
    "python3.md": "python",
    "MATLAB 函数.md": "matlab",
    "C++.md": "cpp",
    "C#.md": "csharp",
    "JS.md": "javascript",
    "JavaScript.md": "javascript",
    "SQL.md": "sql",
    "TypeScript.md": "typescript",
    "Java.md": "java",
    "go.md": "go",
    "C语言.md": "c",
    "学习C语言.md": "c",
    "MATLAB与C.md": "",
    "Python 与 R.md": "",
    "Python 和 matlab.md": "",
    "python/光学.md": "",
    "物理.md": "",
    "课件.md": "",
    "javascript:foo().md": "javascript",
  }))
    assert.equal(languageForFile(name), expected, name);
  assert(template(3, undefined, "code", languageForFile(py)).includes("```python\n\n```"));
});

test("filename inference, syntax tokens and exact source text for all 24 bundled languages", async () => {
  const samples = {
    python: 'print("Hello") # 文字',
    matlab: "y = mean([1 2]); % 示例",
    javascript: "const n = 2",
    typescript: "const n: number = 2",
    c: "int n = 2;",
    cpp: "class Demo {};",
    csharp: "public class Demo {}",
    java: "class Demo {}",
    go: "func main() {}",
    rust: "fn main() {}",
    sql: "SELECT 5 FROM users;",
    bash: 'echo "demo"',
    powershell: 'Write-Output "demo"',
    json: '{"n":12}',
    xml: "<p>Hi</p>",
    css: "p { color: red; }",
    r: "x <- c(1,2)",
    julia: "function f(x)\n return x\nend",
    lua: "local n = 5",
    ruby: 'puts "Hello"',
    swift: "let n = 3",
    kotlin: "val n = 2",
    yaml: "name: 3",
    latex: "\\frac{a}{b}",
  };
  const md = new MarkdownIt();
  for (const [language, source] of Object.entries(samples)) {
    const name = language + ".md";
    assert.equal(languageForFile(name), language);
    const html = await renderMarkdown("~~~\n" + source + "\n~~~", name, none);
    assert.match(html, /hljs-/, language);
    assert.equal(md.utils.unescapeAll(html.replace(/<[^>]*>/g, "")), source + "\n", language);
  }
});

test("all three copied templates match the editor, contain no IDs and reject unfinished cards", async () => {
  for (const kind of kinds) {
    const t = template(3, undefined, kind);
    for (const folder of ["templates", "test-vault/模板"])
      assert.equal(
        (await readFile(folder + "/" + formats[kind].name + "块.md", "utf8")).replaceAll("\r\n", "\n"),
        t,
      );
    const scan = parseDocument(t);
    assert.equal(scan.ids.length, 0);
    assert.equal(scan.blocks.length, 1);
    assert.equal(scan.blocks[0]!.kind, kind);
    assert(scan.blocks[0]!.problem);
  }
  assert.doesNotMatch(template(3, undefined, "code"), /推导|公式|\$\$/);
});

test("knowledge uses Markdown without a formula and ordinary chapters remain outside the sync scope", async () => {
  for (const s of [
    "这是普通知识。",
    "要点：普通段落",
    "用法：文字",
    "**用法**只是例子",
    "普通段落\n**要点**\n正文",
    "```python\nprint(1)\n```",
    "> **用法**",
    "- **要点**",
    "**说明**",
    "**示例**",
  ])
    assert.equal(parseDocument("### 普通段落\n" + s).blocks.length, 0, s);
  const values = await render(
    "## 条件\n**要点**\n**主要观点**，含 $x$。\n**说明**：补充\n**笔记**\n**用法**作为正文。",
  );
  assert.match(values.要点!, /<strong>主要观点<\/strong>，含 \\\(x\\\)/);
  assert.equal(values.说明, "<p>补充</p>");
  assert.match(values.笔记!, /<strong>用法<\/strong>作为正文/);
  assert(!("公式" in values) && !("推导" in values));
  const formula = await render("### 依然是公式\n$$a=b$$\n**笔记**\n**示例**\n**说明**\n**用法**\nx");
  assert.match(formula.笔记!, /<strong>示例<\/strong>/);
  assert.match(formula.笔记!, /<strong>说明<\/strong>/);
  assert.match(formula.笔记!, /<strong>用法<\/strong>/);
});

test("empty code fences count as empty fields, a usage or a code example alone is sufficient", async () => {
  const empty = template(3, "sum", "code", "python");
  await assert.rejects(render(empty), /用法或示例/);
  await assert.rejects(render(empty.replace("```python\n\n", "```python\n   \t\n\n")), /用法或示例/);
  const usage = await render(empty.replace("**用法**：", "**用法**：`sum(items)`"));
  assert.equal(usage.示例, "");
  assert.equal(usage.笔记, "");
  assert.equal(usage.用法, "<p><code>sum(items)</code></p>");
  const code = await render(empty.replace("```python\n\n", "```python\nprint(1)\n"));
  assert.equal(code.用法, "");
  assert.match(code.示例!, /hljs-built_in/);
  assert(!("推导" in code));
  assert.equal(
    (await render("### 用法\n**用法**：用来求和。\n**示例**\n文字\n\n```python\n\n```")).示例,
    "<p>文字</p>",
  );
});

test("fenced examples preserve math, field names, paths, HTML and whitespace without executing or auto-folding", async () => {
  const raw =
    "### 子标题\n**笔记**\n**示例**\n$$x$$\n![[私有.png]]\nprint('<script>')  # 文字\n\tprint(2)\n";
  const values = await render(
    "### print\n**用法**\n输出文字。\n**示例**\n```python\n" + raw + "```\n**笔记**\n依据",
  );
  assert.doesNotMatch(values.示例!, /<details|<script>|<img|af-display/);
  assert.match(values.示例!, /hljs-comment/);
  assert.equal(
    values
      .示例!.replace(/<[^>]+>/g, "")
      .replaceAll("&lt;", "<")
      .replaceAll("&gt;", ">")
      .replaceAll("&#x27;", "'"),
    raw,
  );
  assert.equal(values.笔记, "<p>依据</p>");
});

test("Anki playback and LaTeX directives remain literal in inline, indented and fenced code", async () => {
  for (const source of [
    "`[sound:clip.mp3]`",
    "    [sound:clip.mp3]",
    "~~~python\nprint('[sound:clip.mp3]')\n~~~",
  ]) {
    const html = await renderMarkdown(source, py, none);
    assert.doesNotMatch(html, /\[sound:/);
    assert.match(html, /&#91;sound:clip\.mp3\]/);
  }
  assert.match(
    await renderMarkdown("![[录音.mp3]]", py, async () => new Uint8Array([2])),
    /\[sound:af_[a-f0-9]{64}\.mp3\]/,
  );
  assert.equal(
    await renderMarkdown("`[latex]x[/latex]`", py, none),
    "<p><code>&#91;latex]x&#91;/latex]</code></p>",
  );
});

test("inserting before prose never absorbs it, but a boundary inside a code example stays literal", () => {
  for (const kind of kinds) {
    for (const rest of [
      "原有文字",
      "\n原有段落\n## 尾章",
      "\n\n- 旧列表",
      "\n    # 代码示例",
      "\n#### 笔记\n原有内容",
    ]) {
      const filled = template(3, "名称", kind)
        .replace("$$\n\n$$", () => "$$x$$")
        .replace("**要点**：", "**要点**：内容")
        .replace("**用法**：", "**用法**：文字");
      const scan = parseDocument(filled + insertionEnd(rest, 3, kind) + rest);
      assert.deepEqual(scan.problems, []);
      assert.equal(scan.blocks[0]!.text.笔记, "", kind + rest);
    }
    for (const rest of ["", "\n\n", "\n## 下一章", "\n### 另一条\n$$x$$", "\n<!-- anki-end -->\n正文"])
      assert.equal(insertionEnd(rest, 3, kind), "");
  }
  const scan = parseDocument(
    "### foo\n**用法**：函数\n**示例**\n~~~\n<!-- anki-end -->\n~~~\n**笔记**\n后一段\n<!-- anki-end -->\n私有原文",
  );
  assert.match(scan.blocks[0]!.text.推导, /anki-end/);
  assert.equal(scan.blocks[0]!.text.笔记, "后一段");
});

test("ambiguous inline secondary labels protect both code and knowledge cards with their actual field names", async () => {
  for (const [primary, secondary] of [
    ["用法", "示例"],
    ["要点", "说明"],
  ] as const) {
    const t = new Lab();
    t.files.set(path, `### 内容\n**${primary}**：简介\n**${secondary}**\n第一段`);
    await t.sync();
    t.edit(`**${secondary}**\n第一段`, `**${secondary}** 第一段`);
    const p = await t.sync();
    assert.equal(totals(p).protected, 1);
    assert(p.rows[0]!.message!.includes("「" + secondary + "」"));
    assert.equal(t.first.fields[secondary], "<p>第一段</p>");
    assert.equal(t.patches.length, 0);
  }
});

test("no insertion or selection may truncate an existing linked card, before or after it is safe", async () => {
  const t = new Lab();
  t.files.set(path, "### 旧卡\n$$x$$\n**笔记**\n第一段\n\n第二段\n\n## 章节\n原有文字");
  await t.sync();
  const source = t.files.get(path)!;
  for (const kind of kinds) {
    const at = (from: number, to = from) =>
      insertionProblem(
        source,
        from,
        to,
        template(3, undefined, kind) + insertionEnd(source.slice(to), 3, kind),
      );
    assert(at(source.indexOf("\n第二段")));
    assert(at(source.indexOf("第一段"), source.indexOf("第一段") + 3));
    assert(at(source.indexOf("<!--")));
    assert(!at(0));
    assert(!at(source.indexOf("## 章节")));
    assert(!at(source.indexOf("原有文字")));
    assert(!at(source.length));
  }
});

test("an unfinished region elsewhere cannot bypass linked card protection during template insertion", () => {
  const id = "dbb7334a-baab-40cd-bd31-1574a5e3d46d";
  const drafts = [
    ["~~~python\nx=42", "~~~"],
    ["```matlab\nx=42", "```"],
    ["$$\nx", "$$"],
    ["\\[\nx", "\\]"],
    ["<!-- 草稿", "-->"],
    ["%% 草稿", "%%"],
  ] as const;
  for (const body of ["$$x$$", "**要点**：文字", "**用法**：文字"]) {
    for (const level of [2, 3, 4, 5]) {
      const original = [
        "#".repeat(level) + " 旧卡",
        idLine(id),
        body,
        "**笔记**",
        "第一段",
        "",
        "第二段",
        "",
        "## 其他章节",
      ];
      for (const eol of ["\n", "\r\n"])
        for (const [open, close] of drafts) {
          const source = [...original, open].join("\n").replaceAll("\n", eol);
          const fixed = source + eol + close + eol;
          const at = source.indexOf("第二段");
          for (const kind of kinds) {
            const insert = template(level, undefined, kind);
            const middle = insert + insertionEnd(source.slice(at), level, kind);
            assert.match(insertionProblem(source, at, at, middle)!, /未插入模板。第 10 行的.+缺少结束符/);
            assert.match(insertionProblem(fixed, at, at, middle)!, /截断已同步的卡片/);
            assert.equal(insertionProblem(fixed, 0, 0, insert), undefined);
            assert.equal(insertionProblem(open, 0, 0, insert), undefined);
            const old = parseDocument(insert + fixed).blocks.filter((block) => block.id === id);
            assert.equal(old.length, 1);
            assert.equal(old[0]!.text.笔记, "第一段\n\n第二段");
          }
        }
    }
  }
});

test("manual language overrides the file, unlabelled fences inherit it, unknown languages are escaped", async () => {
  const source = "x = 1; % 文字";
  assert.match(await renderMarkdown("~~~MATLAB\n" + source + "\n~~~", py, none), /hljs-comment.*% 文字/);
  assert.match(
    await renderMarkdown("~~~\nfor i in range(3):\n  print(i)\n~~~", py, none),
    /language-python.*hljs-keyword/,
  );
  for (const label of ["text", "not-a-language", "__proto__", "constructor"]) {
    const html = await renderMarkdown("~~~" + label + "\n<script>1</script>\n~~~", py, none);
    assert.doesNotMatch(html, /hljs-|<script>/);
    assert.match(html, /&lt;script&gt;1/);
  }
  const nested = await renderMarkdown(
    "> [!example]- 可展开\n> ```python\n> print(3)  # 注释\n> ```",
    py,
    none,
  );
  assert.match(nested, /hljs-number/);
  assert.match(nested, /hljs-comment/);
});

test("both new Anki types have distinct real fields, conditional sections and no scripts", () => {
  for (const kind of ["code", "concept"] as const) {
    const model = modelFor(kind);
    const format = formats[kind];
    assert.deepEqual(model.inOrderFields, [
      "FormulaID",
      "展示名",
      format.primary,
      format.secondary,
      "笔记",
      "学科",
      "搜索链接",
    ]);
    assert.equal(model.cardTemplates.length, 1);
    const card = model.cardTemplates[0]!;
    assert.doesNotMatch(card.Back, /推导|<script|af-equation|{{公式}}/);
    for (const name of [format.primary, format.secondary, "笔记"])
      assert(card.Back.includes("{{#" + name + "}}") && card.Back.includes("{{/" + name + "}}"));
    assert.match(card.Front, /af-search/);
    assert.match(card.Back, /af-search/);
    assert.match(model.css, /hljs-comment/);
  }
});

test("mixed files create three types once, re-sync without new cards and protect separate fields", async () => {
  const t = new Lab();
  t.files.clear();
  t.files.set(py, await file("python"));
  t.files.set("课堂/MATLAB.md", await file("MATLAB"));
  const p = await t.engine.preview([...t.files.keys()]);
  assert.deepEqual(p.newKinds?.sort(), ["code", "concept"]);
  assert.equal(t.models.length, 0);
  assert.equal(totals(await t.sync()).create, 4);
  assert.equal(t.models.length, 3);
  assert.equal(totals(await t.sync()).same, 4);
  assert.equal(t.count, 4);
  assert.equal(t.first.modelName, formats.code.model);
  assert.equal(t.first.deckName, "数理::python");
  assert.match(t.first.fields.示例!, /hljs-keyword/);
  t.first.fields.示例 = "<pre>手写</pre>";
  t.edit("从 1 开始", "起始编号", py);
  t.edit("元素编号", "每个元素编号", py);
  for (let i = 0; i < 2; i++) {
    const plan = await t.sync();
    assert.equal(totals(plan).conflict, 1);
    assert.equal(t.first.fields.示例, "<pre>手写</pre>");
    assert.match(t.first.fields.用法!, /每个元素编号/);
  }
  assert.equal(t.patches.length, 1);
  assert.deepEqual(Object.keys(t.patches[0]!), ["用法"]);
  t.edit("迭代器取完", "迭代器被取完", py);
  assert.equal(totals(await t.sync()).update, 1);
  assert.deepEqual(Object.keys(t.patches[1]!), ["说明"]);
});

test("a template switch on a linked ID is blocked and an Anki duplicate across models is detected", async () => {
  const t = new Lab();
  t.files.set(path, await file("python"));
  await t.sync();
  t.edit("**用法**", "**要点**");
  const switched = await t.sync();
  assert.match(switched.rows[0]!.message!, /模板不符/);
  assert.equal(t.patches.length, 0);
  assert.equal(t.notes.size, 2);
  t.edit("**要点**", "**用法**");
  const concept = [...t.notes.values()][1]!;
  concept.fields.FormulaID = t.first.fields.FormulaID;
  const dup = await t.sync();
  assert.match(dup.rows[0]!.message!, /共用这个 ID/);
  assert.equal(t.count, 2);
});

test("example-only cards are matched by nonempty code, never by two identical blank usage fields", async () => {
  const source = (title: string, x: number) =>
    `### ${title}\n**用法**\n**示例**\n~~~python\nprint(${x})\n~~~`;
  const t = new Lab();
  t.files.set(path, source("A", 1));
  await t.sync();
  t.files.set(path, source("B", 2));
  assert.equal(totals(await t.engine.preview([path])).create, 1);
  t.files.set(path, source("B", 1));
  assert.equal(totals(await t.engine.preview([path])).protected, 1);
});

test("a model removed after preview prevents ID reservations, creation and Anki writes", async () => {
  const t = new Lab();
  t.files.set(path, "### A\n**用法**\n第一个");
  await t.sync();
  t.edit("第一个", "第一个\n### B\n**用法**\n第二个");
  const source = t.files.get(path);
  const engine = t.engine;
  const p = await engine.preview([path]);
  t.models = [];
  t.notes.clear();
  t.writes = [];
  await assert.rejects(engine.apply(p), /笔记类型.*变化/);
  assert.equal(t.files.get(path), source);
  assert.deepEqual(t.writes, []);
});

test("new models do not migrate a legacy formula style when no formula is being synced", async () => {
  const t = new Lab();
  await t.sync();
  const old = css.replace(/\.af pre \{ --af-keyword:[\s\S]*?(?=\.af mark \{)/, "");
  assert.equal(sha(old), "a66183550976fe9c360e9652bb6959fb43c901dcff230ffe4608f3173274b510");
  t.css = old;
  t.files.set(py, await file("python"));
  const preview = await t.engine.preview([py]);
  assert.notEqual(preview.appearance, "upgrade");
  await t.sync([py]);
  assert.equal(t.css, old);
  assert(t.models.includes(MODEL));
  assert.equal((await t.engine.preview([path])).appearance, "upgrade");
  await t.sync([path]);
  assert.equal(t.css, css);
});
