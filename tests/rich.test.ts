import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parseDocument } from "../src/parser";
import { renderMarkdown, renderBlock, type Asset } from "../src/render";
import { defaults } from "../src/types";

const none = async () => {
  throw new Error("no external or media read expected");
};
const html = (text: string) => renderMarkdown(text, "光学.md", none);

test("indented code with unmatched math cannot swallow the next card", async () => {
  const { blocks } = parseDocument("### A\n$$x$$\n**笔记**\n    $$\n    **推导**\n\n### B\n$$y$$");
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0]!.text.笔记, "    $$\n    **推导**");
  assert.equal(blocks[1]!.text.公式, "$$y$$");
  assert.match(await html(blocks[0]!.text.笔记), /<code>\$\$\n\*\*推导\*\*/);
});

test("bold, italic, strike, highlights, colors and TeX can be combined in one sentence", async () => {
  const s = await html(
    '**粗体** *斜体* ~~删去~~ ==**重点** $x_i$== <font color="red">红色</font> <span style="color:#F8a; background-color:rgb(1,2,3)">颜色</span> <mark style="background: #bada5566;">底色</mark>',
  );
  assert.match(s, /<strong>粗体<\/strong> <em>斜体<\/em> <s>删去<\/s>/);
  assert(s.includes("<mark><strong>重点</strong> \\(x_i\\)</mark>"));
  assert(s.includes('<span style="color:red">红色</span>'));
  assert(s.includes('<span style="color:#F8a;background-color:rgb(1,2,3)">颜色</span>'));
  assert(s.includes('<mark style="background-color:#bada5566">底色</mark>'));
  assert.match(
    await html("<u>U</u> <sup>2</sup> <sub>i</sub> <kbd>Alt</kbd><br>下一行"),
    /<u>U<\/u> <sup>2<\/sup> <sub>i<\/sub> <kbd>Alt<\/kbd><br>/,
  );
  assert.equal(await html("==未闭合"), "<p>==未闭合</p>");
  assert.equal(await html("\\==忽略=="), "<p>==忽略==</p>");
});

test("format whitelist rejects event handlers, unsafe CSS, unbalanced and malformed tags", async () => {
  for (const s of [
    '<span style="color:red" onmouseover="alert(1)">x</span>',
    '<mark style="background:url(https://bad.invalid/t)">x</mark>',
    '<span style="color:blue;display:none">x</span>',
    '<font color="red;&quot; onerror=1">x</font>',
    '<span style="color:var(--bad)">x</span>',
    '<span style="color:#fff">x',
    '<span style="color:rgb(1,2,3);position:absolute">x</span>',
    "</span></details><script>window.test()</script>",
    '<br onload="oops">',
    '<img src="file:///secret" onerror="oops">',
  ]) {
    const out = await html(s);
    assert(
      !/<\/?(?:font|mark|script|img|br|details)\b|<span style="(?!white-space)|<\/span><\/details>/.test(
        out,
      ),
      out,
    );
    assert(out.includes("&lt;"), out);
  }
  assert.match(
    await html("`<font color='red'>` 和 ``==标记==``"),
    /<code>&lt;font.*&gt;<\/code> 和 <code>==标记==<\/code>/,
  );
});

test("field padding is trimmed but actual spaces, indentation, tabs, hard lines and gaps survive", async () => {
  const note = "  开头    中间\t字  \n  续行\n\n空一行\n\n\n空两行";
  const scan = parseDocument(
    "### 测试\r\n$$x$$\r\n**推导**\r\n  \r\n**笔记**\r\n\r\n" + note.replaceAll("\n", "\r\n") + "\r\n\r\n",
  );
  assert.equal(scan.blocks[0]!.text.笔记, note);
  assert.equal(scan.blocks[0]!.text.推导, "");
  const s = await html(note);
  assert.equal(s.match(/<br>/g)?.length, 1);
  assert(s.includes('">  </span>开头'));
  assert(s.includes('">    </span>中间'));
  assert(s.includes('">\t</span>字'));
  assert(s.includes('">  </span>续行'));
  assert(s.includes('style="margin-top:1.75em;">空一行'));
  assert(s.includes('style="margin-top:3.5em;">空两行'));
  assert.equal(await html("a b"), "<p>a b</p>");
  assert.equal(await html("  \n \n"), "");
});

test("ordered start, deliberate jumps, automatic numbering, nested bullets, task states and tables", async () => {
  const ordered = await html("3. 甲\n4. 乙\n   - 嵌套\n7. 丙");
  assert(ordered.includes('<ol start="3">') && ordered.includes('<li value="7">丙'));
  assert(ordered.includes("<ul>") && ordered.includes("<li>嵌套"));
  assert(!(await html("1. 一\n1. 二\n1. 三")).includes('value="1"'));
  const tasks = await html("- [x] 已完成\n- [ ] 待办");
  assert(tasks.includes("☑") && tasks.includes("☐") && !tasks.includes("<input"));
  const table = await html("|符号|解释|\n|---|---|\n|$d$|**距离**|");
  assert(table.includes("<table>") && table.includes("\\(d\\)") && table.includes("<strong>距离</strong>"));
});

test("list layout uses the same stored HTML as 1.1.0, including extra blanks and mixed nesting", async () => {
  const out = await html(
    "说明\n\n1. 一级\n   - 二级\n     - 三级\n2. 下一步\n\n小结\n\n- 一项\n- 另一项\n\n\n末段",
  );
  assert.equal(
    out,
    [
      "<p>说明</p>",
      '<ol style="margin-top:1.75em;">',
      "<li>一级",
      "<ul>",
      "<li>二级",
      "<ul>",
      "<li>三级</li>",
      "</ul>",
      "</li>",
      "</ul>",
      "</li>",
      "<li>下一步</li>",
      "</ol>",
      '<p style="margin-top:1.75em;">小结</p>',
      '<ul style="margin-top:1.75em;">',
      "<li>一项</li>",
      "<li>另一项</li>",
      "</ul>",
      '<p style="margin-top:3.5em;">末段</p>',
    ].join("\n"),
  );
});

test("fenced code and indented code keep literal HTML, formulas, blank lines and field labels", async () => {
  const code = "  abc    z\n\n### 假标题\n$$假数学$$\n**笔记**\n![[不要读.png]]\n<script>1</script>";
  const { blocks } = parseDocument(
    "### 真标题\n$$x$$\n**笔记**\n```md\n" + code + "\n```\n\n    **推导**\n    tail",
  );
  assert.equal(blocks.length, 1);
  assert(!blocks[0]?.problem);
  const s = await html(blocks[0]!.text.笔记);
  assert(s.includes('<pre><code class="language-md">  abc    z\n\n### 假标题\n$$假数学$$\n**笔记**'));
  assert(s.includes("![[不要读.png]]"));
  assert(s.includes("&lt;script&gt;1&lt;/script&gt;"));
  assert(s.includes("<pre><code>**推导**\ntail"));
  assert(!s.includes("<br>"));
});

test("callouts support static, open and closed variants without creating an outer automatic fold", async () => {
  const block = parseDocument(await readFile("examples/波动光学.md", "utf8")).blocks[0]!;
  const { values } = await renderBlock(block, "波动光学.md", defaults, none);
  assert.match(values.推导, /^<details class="af-callout" data-callout="tip" open /);
  assert.equal(values.推导.match(/<details/g)?.length, 1);
  assert(!values.推导.includes("查看步骤"));
  assert.match(values.笔记, /<div class="af-callout" data-callout="warning" /);
  assert.match(values.笔记, /<details class="af-callout" data-callout="example" style=/);
  assert.match(values.笔记, /<summary [^>]*>代入数值<\/summary>/);
  assert(values.笔记.includes('<pre><code class="language-python">wavelength'));
  assert(values.笔记.includes("2.4\\,\\mathrm{mm}"));
  assert(!values.笔记.includes("[!"));
  assert.match(await html("> [!Note]"), /<div class="af-callout-title">Note<\/div>/);
});

test("nested and adjacent callouts keep images, equations, lists and code inside the correct body", async () => {
  const assets: Asset[] = [];
  const s = await renderMarkdown(
    [
      "> [!info]+ **标题** $x$",
      "> 1. $x_1$",
      "> 2. $x_2$",
      ">",
      "> > [!tip]- 内层",
      "> > ![[示例.png|180]]",
      "> > $$",
      "> > a=b",
      "> > $$",
      "> [!custom] 另一块",
      "> ```md",
      "> [!tip] 保持原文",
      "> ```",
      "后面的普通段落",
    ].join("\n"),
    "光学.md",
    async (name) => {
      assert.equal(name, "示例.png");
      return Uint8Array.of(1);
    },
    assets,
  );
  assert.equal(assets.length, 1);
  assert.equal(s.match(/class="af-callout"/g)?.length, 3);
  assert(s.includes("<strong>标题</strong> \\(x\\)") && s.includes("<ol>"));
  assert.match(s, /af_[0-9a-f]{64}\.png/);
  assert(s.includes("--af-image-limit:180px") && s.includes("\\[a=b\\]"));
  assert(s.includes("</div></details>\n</div></details>"));
  assert(s.includes("[!tip] 保持原文"));
  assert(s.endsWith("<p>后面的普通段落</p>"));
  await assert.rejects(html("> [!note]- 内容\n> ![](https://bad.invalid/z.png)"), /只允许/);
  assert.match(await html("> 普通引用"), /^<blockquote>/);
});

test("rich titles use visible words for search and keep math, without external image links", async () => {
  const block = parseDocument('### **光**的~~反~~折射 <font color="red">A+B</font> $n_i$\n$$x$$')
    .blocks[0]!;
  const { values } = await renderBlock(block, "光学.md", defaults, none);
  assert.equal(new URL(values.搜索链接).searchParams.get("q"), "光的反折射 A+B $n_i$");
  assert.match(values.展示名, /<strong>光<\/strong>/);
  assert.match(values.展示名, /<s>反<\/s>/);
  const bad = parseDocument("### ==![[图.png]]==\n$$x$$").blocks[0]!;
  await assert.rejects(renderBlock(bad, "光学.md", defaults, none), /标题/);
});
