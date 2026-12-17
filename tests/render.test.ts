import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDocument } from "../src/parser";
import { defaults, FIELDS, sha } from "../src/types";
import { renderBlock, renderMarkdown, searchLink, subjectFor, type Asset } from "../src/render";
import { front, back, modelParams } from "../src/card";

const none = async () => {
  throw new Error("unexpected file read");
};
const render = (text: string) => renderMarkdown(text, "光学.md", none);
const bytes = Uint8Array.from([2, 4, 6]);

test("MathJax delimiters, aligned rows, untrusted HTML and normal markdown", async () => {
  const tex = "$$\n\\begin{aligned}\na_1 &= b < c \\\\\n d &= e > f\n\\end{aligned}\n$$";
  const result = await render("**例** $x_i$，\\(a^2\\)。\n" + tex + "\n\n<script>alert(1)</script>");
  assert.match(result, /<strong>例<\/strong> \\\(x_i\\\)，\\\(a\^2\\\)/);
  assert(result.includes("\\[\\begin{aligned}"));
  assert(result.includes("a_1 &amp;= b &lt; c \\\\"));
  assert(result.includes("\\end{aligned}\\]"));
  assert(!result.includes("<script>"));
  assert(!result.includes("<br>"));
  assert.match(await render("`$x$` 和 \\$5"), /<code>\$x\$<\/code> 和 \$5/);
  assert.match(await render("\\[ y \\]"), /\\\[y\\\]/);
  await assert.rejects(render("$$\na"), /结束符/);
  await assert.rejects(render("$$$$"), /为空/);
});

test("wiki and Markdown media are content addressed with no local path dependency", async () => {
  const seen: string[] = [];
  const assets: Asset[] = [];
  const rendered = await renderMarkdown(
    "![[图 片.png|200x60]]\n![a & b](图%20片.png)\n![[提示.mp3]]",
    "光学.md",
    async (target) => {
      seen.push(target);
      return bytes;
    },
    assets,
  );
  assert.deepEqual(seen, ["图 片.png", "图 片.png", "提示.mp3"]);
  assert.equal(assets[0]!.name, "af_" + sha(bytes) + ".png");
  assert.equal(assets[0]!.name, assets[1]!.name);
  assert(rendered.includes("--af-image-limit:200px"));
  assert(rendered.includes('alt="a &amp; b"'));
  assert(!rendered.includes("图"));
  assert(rendered.includes("[sound:af_" + sha(bytes) + ".mp3]"));
  assert.match(await render("`![[a.png]]`"), /<code>/);
});

test("unsafe or unsupported images are not fetched or silently uploaded", async () => {
  for (const target of [
    "https://example.test/a.png",
    "file:///C:/a.png",
    "//server/test.jpg",
    "C:\\Data\\img.png",
    "a.exe",
    "input.svg",
  ])
    await assert.rejects(render("![[" + target + "]]"), /只允许|不支持/);
  await assert.rejects(render("![](https://example.test/a.png)"), /只允许/);
  await assert.rejects(
    renderMarkdown("![x](a.png)", "光学.md", async () => new Uint8Array()),
    /为空/,
  );
  assert(!(await render("[参考](file:///C:/Data)")).includes("href="));
});

test("HTTPS links encode reserved characters and preserve engine parameters", () => {
  const name = "光速 & Snell's + 50% / ? # <x> (θ)";
  const href = searchLink("https://search.example/?lang=zh&q={query}", name);
  assert.equal(new URL(href.replaceAll("&amp;", "&")).searchParams.get("q"), name);
  assert(!href.includes("'") && href.includes("%2B") && href.includes("%26") && href.includes("%27"));
  for (const engine of [
    "http://a/?s={query}",
    "javascript:{query}",
    "https://{query}.test/path",
    "https://a/?q={query}&b={query}",
    "https://user:pass@test/?q={query}",
    "https://a/",
  ])
    assert.throws(() => searchLink(engine, name), /HTTPS/);
});

test("short derivations are open, long ones are native details, empty sections vanish", async () => {
  for (const n of [0, 1, 49, 50, 51, 100]) {
    const block = parseDocument("#### a\n$$x$$\n**推导**\n" + "光".repeat(n)).blocks[0]!;
    const r = await renderBlock(block, "物理/光学.md", defaults, none);
    assert.equal(r.values.推导.includes("<details>"), n > 50);
    assert.equal(r.values.笔记, "");
    assert.equal(r.deck, "数理::光学");
    assert.equal(r.values.学科, "光学");
  }
  assert.equal(modelParams.cardTemplates.length, 1);
  assert.deepEqual(modelParams.inOrderFields, FIELDS);
  assert(!front.includes("{{公式}}") && !front.includes("{{Tags}}") && !front.includes("{{Deck}}"));
  assert(back.includes("{{#笔记}}") && back.includes("{{#推导}}"));
  assert(!/<script|onclick|onload|target=/.test(front + back));
  assert.throws(() => subjectFor("光学.md", "A::::B"));
});
