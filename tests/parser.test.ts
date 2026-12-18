import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { addIds, idLine, parseDocument, template } from "../src/parser";
import { defaults, loadState } from "../src/types";

const id = "54170179-2c63-4a52-a592-dd44a1d07412";

test("library example produces three notes and treats chapters as structure", async () => {
  const source = await readFile("examples/光学.md", "utf8");
  const { blocks, problems } = parseDocument(source);
  assert.deepEqual(problems, []);
  assert.deepEqual(
    blocks.map((b) => b.text.展示名),
    ["折射定律", "全反射的临界角", "真空中的波速、频率与波长"],
  );
  assert.deepEqual(
    blocks.map((b) => b.problem),
    [undefined, undefined, undefined],
  );
  assert(blocks[0]!.text.笔记.includes("![[折射示意.png|460]]"));
  assert.equal(blocks[2]!.text.推导, "");
  assert.equal(blocks[2]!.text.笔记, "");
});

test("insertion snippet and template are reusable and never carry an identity", async () => {
  const snippet = await readFile("templates/公式块.md", "utf8");
  for (const example of [snippet, await readFile("test-vault/模板/公式块.md", "utf8")])
    assert.equal(example.replaceAll("\r\n", "\n"), template(defaults.heading));
  assert.equal(parseDocument(snippet + "\n\n" + snippet).ids.length, 0);
  assert(parseDocument(snippet).blocks[0]?.problem);
  for (let i = 2; i <= 5; i++) {
    const block = parseDocument(template(i, "定律").replace("$$\n\n", () => "$$\nx\n")).blocks[0]!;
    assert.equal(block.problem, undefined);
    assert.equal(block.text.公式, "$$\nx\n$$");
    assert.equal(block.text.笔记, "");
  }
});

test("explicit field headings, compact labels and optional colons", () => {
  const { blocks } = parseDocument(
    "#### A\n##### 公式\n$x$\n##### 推导\nabc\n##### 笔记\nok\n## B\n**公式**：光速\n推导: 文\n**笔记：** 例子",
  );
  assert.deepEqual(
    blocks.map((b) => b.text),
    [
      { 展示名: "A", 公式: "$x$", 推导: "abc", 笔记: "ok" },
      { 展示名: "B", 公式: "光速", 推导: "文", 笔记: "例子" },
    ],
  );
});

test("compact field labels can start multiline display math without exposing internal headings", () => {
  for (const [open, close] of [
    ["$$", "$$"],
    ["\\[", "\\]"],
  ] as const) {
    const math = [open, "### TeX", "推导：x", close].join("\n");
    const good = parseDocument(
      "### A\n**公式** " + math + "\n推导：简短\n笔记：" + math + "\n### B\n$$b$$",
    );
    assert.deepEqual(good.problems, []);
    assert.equal(good.blocks.length, 2);
    assert.deepEqual(good.blocks[0]!.text, { 展示名: "A", 公式: math, 推导: "简短", 笔记: math });
    const bad = parseDocument("### A\n公式：" + open + "\nx");
    assert.match(bad.problems[0]!, /第 2 行的数学块/);
    assert.equal(bad.blocks.length, 0);
  }
});

test("punctuation after display math is valid, but the next standalone formula cannot close an unfinished one", () => {
  for (const [open, close] of [
    ["$$", "$$"],
    ["\\[", "\\]"],
  ] as const) {
    const math = [open, "x=y", close + "。"].join("\n");
    const good = parseDocument("### 公式甲\n" + math + "\n### 公式乙\n$$a=b$$");
    assert.deepEqual(good.problems, []);
    assert.equal(good.blocks.length, 2);
    assert.equal(good.blocks[0]!.text.公式, math);
    const bad = parseDocument("### 公式甲\n" + open + "\nx=y\n### 公式乙\n" + open + "a=b" + close);
    assert.match(bad.problems[0]!, /第 2 行的数学块/);
    assert.equal(bad.blocks.length, 0);
  }
});

test("an unfinished ID comment cannot expose later headings as new notes", () => {
  const bad = parseDocument("### 甲\n<!-- anki-formula: " + id + "\n$$a$$\n### 乙\n$$b$$");
  assert.match(bad.problems[0]!, /第 2 行的注释/);
  assert.equal(bad.blocks.length, 0);
});

test("ordered and unordered list fences respect nested quote prefixes, line endings and stable ID positions", () => {
  const prefixes = [
    "1. ",
    "- ",
    "* ",
    "+ ",
    "7) ",
    "- 1. ",
    "1. - ",
    "1. 1. ",
    "1. 2. - ",
    "> ",
    "> - ",
    "> 1. ",
    "> > 1. ",
  ];
  for (const prefix of prefixes)
    for (const fence of ["~~~", "```", "~~~~", "````"]) {
      const indent = prefix.replace(/[^\s>]/g, " ");
      const code = [
        prefix + fence + "md",
        indent + "### 示例",
        indent + "$$q=0$$",
        indent + "推导：文字",
        indent + fence,
      ];
      for (const eol of ["\n", "\r\n"])
        for (const blank of [[], [""]]) {
          const text = ["### 甲", "$$a$$", "**笔记**", ...code, ...blank, "### 乙", "$$b$$"].join(eol);
          const scan = parseDocument(text);
          assert.deepEqual(scan.problems, [], text);
          assert.deepEqual(
            scan.blocks.map((b) => b.text.展示名),
            ["甲", "乙"],
            text,
          );
          assert.equal(scan.blocks[0]!.text.笔记, code.join("\n"), text);
          const tagged = addIds(
            text,
            new Map(scan.blocks.map((b, i) => [b.line, i === 0 ? id : id.slice(0, -1) + "3"])),
          );
          const repeat = parseDocument(tagged);
          assert.equal(repeat.ids.length, 2);
          assert.deepEqual(
            repeat.blocks.map((b) => b.text),
            scan.blocks.map((b) => b.text),
            text,
          );
        }
    }
});

test("YAML, inline examples, comments and fenced headings are not synced", () => {
  const lines = [
    "---",
    "### YAML",
    "$x$",
    "---",
    "~~~md",
    "### example",
    "$z$",
    idLine(id),
    "~~~",
    "%%",
    "### comment",
    "$x$",
    "%%",
    "<!--",
    "### ignored",
    "$x$",
    "-->",
    "## 普通笔记",
    "这是行内 $x$，不是公式块。",
    "# end",
    "### real",
    "$$",
    "### inside TeX",
    "$$",
    "**笔记**",
    "```",
    "## inside code",
    "**推导**",
    "```",
    "## stop",
  ];
  const scan = parseDocument(lines.join("\n"));
  assert.equal(scan.blocks.length, 1);
  assert.equal(scan.blocks[0]!.text.展示名, "real");
  assert(scan.blocks[0]!.text.公式.includes("### inside TeX"));
  assert(scan.blocks[0]!.text.笔记.includes("## inside code"));
  assert.equal(scan.ids.length, 0);
});

test("ID insertion preserves CRLF, BOM, trailing bytes and all original lines", () => {
  const source = "\ufeff### A\r\n$$x$$\r\n\r\n#### B\r\n$y$";
  const next = addIds(
    source,
    new Map([
      [1, id],
      [4, id],
    ]),
  );
  assert.equal(next.split(idLine(id) + "\r\n").join(""), source);
  assert.equal(parseDocument(next).ids.length, 2);
  assert.equal(parseDocument(next).blocks[0]!.id, id);
  assert.throws(() => idLine("bad"));
});

test("malformed, misplaced and repeated markers cannot fall back to creates", () => {
  assert.equal(parseDocument(idLine(id)).problems.length, 1);
  for (const text of [
    "<!-- anki-formula: wrong -->",
    idLine(id) + "\n" + idLine(id),
    "$x$\n" + idLine(id),
  ]) {
    const block = parseDocument("### 标题\n" + text + "\n$$x$$").blocks[0]!;
    assert.match(block.problem!, /ID/);
  }
  assert.match(parseDocument("### 标题\n$x$\n**推导**\nA\n**推导**\nB").blocks[0]!.problem!, /多次/);
});

test("bad registry versions fail closed", () => {
  assert.throws(() => loadState({ version: 2, entries: {} }));
  assert.throws(() =>
    loadState({ version: 1, settings: defaults, entries: { [id]: { phase: "linked", base: {} } } }),
  );
});

test("standalone private comments and examples are excluded without stripping math content", () => {
  const source = [
    "### 价格",
    "$15",
    "### 真实",
    "%%内部批注%%",
    "$$",
    "\\text{折扣 } 2\\%",
    "$$",
    "**笔记**",
    "<!-- 私有备注 -->",
    "公开内容",
  ].join("\n");
  const { blocks } = parseDocument(source);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0]!.text.公式, "$$\n\\text{折扣 } 2\\%\n$$");
  assert.equal(blocks[0]!.text.笔记, "公开内容");
});
