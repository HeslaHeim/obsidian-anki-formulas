import test from "node:test";
import assert from "node:assert/strict";
import { addIds, parseDocument } from "../src/parser";
import { renderBlock } from "../src/render";
import { defaults } from "../src/types";
import { totals } from "../src/sync";
import { Lab, path } from "./fakes";

const subject = "### 例题\n$$x=1$$\n";
function block(body: string) {
  const scan = parseDocument(subject + body);
  assert.deepEqual(scan.problems, []);
  assert.equal(scan.blocks.length, 1);
  assert.equal(scan.blocks[0]!.problem, undefined);
  return scan.blocks[0]!;
}

test("a word in a sentence, including a bold first word, is not a field delimiter", () => {
  for (const [key, other] of [
    ["推导", "笔记"],
    ["笔记", "推导"],
  ] as const) {
    for (const line of [
      `**${key}**过程见书`,
      `**${key}** 很重要`,
      `**${key}**，见下文。`,
      `**${key}技巧**`,
      `${key}要点：步骤`,
      `这段**${key}**：仅供参考。`,
      `${key}`,
    ]) {
      const b = block(`**${other}**\n${line}`);
      assert.equal(b.text[other], line, line);
      assert.equal(b.text[key], "");
    }
  }
});

test("formula emphasis used in optional sections stays prose while a compact formula still opens a block", () => {
  for (const field of ["推导", "笔记"] as const) {
    const sentence = "**公式**中的角度以法线为准。";
    assert.equal(block(`**${field}**\n${sentence}`).text[field], sentence);
  }
  assert.equal(parseDocument("### 条件\n**公式** 等速直线运动").blocks[0]?.text.公式, "等速直线运动");
});

test("standalone labels, explicit colons and deeper headings mark fields unambiguously", () => {
  for (const field of ["推导", "笔记"] as const) {
    for (const label of [
      `**${field}**\n`,
      `**${field}：**`,
      `**${field}:** `,
      `**${field}** ： `,
      `**${field}**:`,
      `${field}：`,
      `${field} :`,
      `#### ${field}\n`,
    ]) {
      assert.equal(block(label + "说明").text[field], "说明", label);
    }
  }
});

test("labels inside lists, quotes, code and math remain part of the surrounding section", () => {
  const lines = [
    "1. 说明",
    "   **推导**",
    "   推导：保留",
    "   - **推导**：列表",
    "",
    "> **推导**",
    "> 推导：引文",
    "",
    "~~~md",
    "**推导**",
    "~~~",
    "",
    "$$",
    "推导：x",
    "$$",
  ];
  assert.equal(block("**笔记**\n" + lines.join("\n")).text.笔记, lines.join("\n"));
});

test("omitted sections and empty or invisible optional content produce exactly the same fields", async () => {
  const render = async (s: string) =>
    (
      await renderBlock(block(s), path, defaults, async () => {
        throw Error("unexpected media");
      })
    ).values;
  const none = await render("");
  for (const padding of [
    "",
    "\n",
    "\t  \n \t",
    "%%私有注释%%",
    "<!-- 空 -->",
    "\u00a0\u200b\u2060",
    "&nbsp;",
    "&#160;",
    "[ref]: https://example.com/this-is-a-long-reference-definition-without-visible-content",
  ]) {
    assert.deepEqual(await render(`**推导**\n${padding}\n**笔记**\n${padding}`), none, padding);
  }
  assert.equal((await render("**推导**\n\n**笔记**\n内容")).笔记, "<p>内容</p>");
  assert.equal((await render("推导：内容\n笔记：")).推导, "<p>内容</p>");
});

test("all heading levels, line endings and ID states agree on empty optional sections", async () => {
  const empty = [
    "",
    "**推导**\n",
    "**推导**:\n",
    "**推导：**\n",
    "推导：\n",
    "**推导**\n%%隐藏%%\n",
    "**推导**\n  \n",
    "**推导**\n\u200b\n",
    "**推导**\n&nbsp;\n",
  ];
  const id = "7848102d-2d7b-4c94-af9a-a5dbc36526b2";
  const noMedia = async () => {
    throw Error("unexpected media");
  };
  const expected = await renderBlock(block(""), path, defaults, noMedia);
  for (const level of [2, 3, 4, 5])
    for (const nl of ["\n", "\r\n"]) {
      for (const derivation of empty)
        for (const note of empty) {
          const source = (
            subject.replace("###", "#".repeat(level)) +
            derivation +
            note.replaceAll("推导", "笔记")
          ).replaceAll("\n", nl);
          for (const text of [source, addIds(source, new Map([[1, id]]))]) {
            const scan = parseDocument(text);
            assert.deepEqual(scan.problems, [], text);
            assert.equal(scan.blocks.length, 1, text);
            const formula = scan.blocks[0]!;
            assert.equal(formula.problem, undefined, text);
            assert.deepEqual(await renderBlock(formula, path, defaults, noMedia), expected, text);
          }
        }
    }
});

test("an image or audio file alone keeps its section visible", async () => {
  const b = block("**推导**\n![[图.png]]\n**笔记**\n![[录音.mp3]]");
  const fields = (await renderBlock(b, path, defaults, async () => new Uint8Array([1, 2, 3]))).values;
  assert.match(fields.推导, /<img /);
  assert.match(fields.笔记, /\[sound:/);
});

test("old colonless inline labels cannot silently clear previously linked fields", async () => {
  const t = new Lab();
  await t.sync();
  const original = structuredClone(t.first.fields);
  t.edit("**推导**\n变化前", "**推导** 变化前");
  t.edit("**笔记**\n附注", "**笔记**附注");
  for (let i = 0; i < 2; i++) {
    const p = await t.sync();
    assert.equal(totals(p).protected, 1);
    assert.match(p.rows[0]!.message!, /冒号/);
    assert.deepEqual(t.first.fields, original);
  }
  t.edit("**推导** 变化前", "**推导**：变化前");
  t.edit("**笔记**附注", "**笔记**：附注");
  assert.equal(totals(await t.sync()).same, 1);
  assert.equal(t.patches.length, 0);
});

test("ambiguous old labels never leak notes into another field during an Anki-side conflict", async () => {
  const t = new Lab();
  await t.sync();
  t.first.fields.笔记 = "<p>手动改过的附注</p>";
  const original = structuredClone(t.first.fields);
  t.edit("**笔记**\n附注", "**笔记**附注");
  for (let i = 0; i < 2; i++) {
    const p = await t.sync();
    assert.equal(totals(p).protected, 1);
    assert.deepEqual(t.first.fields, original);
  }
  t.edit("**笔记**附注", "**笔记**：附注");
  assert.deepEqual((await t.sync()).rows[0]!.merge.keep, ["笔记"]);
  assert.equal(t.patches.length, 0);
});

test("manually clearing an old field in Anki does not move its ambiguous label into the previous section", async () => {
  const t = new Lab();
  await t.sync();
  t.first.fields.笔记 = "";
  t.edit("**笔记**\n附注", "**笔记**附注");
  const p = await t.sync();
  assert.equal(totals(p).protected, 1);
  assert.equal(t.first.fields.推导, "<p>变化前</p>");
  assert.equal(t.first.fields.笔记, "");
  assert.equal(t.patches.length, 0);
});

test("prose beginning in bold round-trips on new cards and still permits safe edits", async () => {
  const t = new Lab();
  t.files.set(path, subject + "**笔记**\n**推导**过程见书。");
  assert.equal(totals(await t.sync()).create, 1);
  assert.equal(t.first.fields.推导, "");
  assert.match(t.first.fields.笔记, /<strong>推导<\/strong>过程见书/);
  t.edit("见书", "见下文");
  assert.equal(totals(await t.sync()).update, 1);
  assert.deepEqual(t.patches, [{ 笔记: "<p><strong>推导</strong>过程见下文。</p>" }]);
});

test("explicit empty sections clear only unchanged remote fields and preserve manual Anki edits", async () => {
  const t = new Lab();
  await t.sync();
  t.first.fields.笔记 = "<p>手工补记</p>";
  t.edit("变化前", " \t");
  t.edit("附注", "");
  for (let i = 0; i < 2; i++) {
    const p = await t.sync();
    assert.deepEqual(p.rows[0]!.merge.conflict, ["笔记"]);
    assert.equal(t.first.fields.推导, "");
    assert.equal(t.first.fields.笔记, "<p>手工补记</p>");
  }
  assert.deepEqual(t.patches, [{ 推导: "" }]);
});
