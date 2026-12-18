import { chromium } from "playwright-core";
import { readFile, writeFile, readdir, stat, mkdir } from "node:fs/promises";
import { resolve, join, basename, dirname } from "node:path";
import assert from "node:assert/strict";

const lab = resolve(".lab");
const candidates = [];
for (const dir of await readdir(lab))
  if (/^run-[\w-]+$/.test(dir)) {
    const path = join(lab, dir, "report", "cards.json");
    const file = await stat(path).catch(() => null);
    if (file) candidates.push({ path, mtime: file.mtimeMs });
  }
const result = candidates.sort((a, b) => b.mtime - a.mtime)[0];
assert(result, "Run npm run test:desktop first");
const cards = JSON.parse(await readFile(result.path, "utf8"));
const rich = JSON.parse(await readFile(join(dirname(result.path), "rich-card.json"), "utf8"));
const templates = JSON.parse(await readFile(join(dirname(result.path), "templates.json"), "utf8"));
const previous = JSON.parse(await readFile(join(dirname(result.path), "previous-card.json"), "utf8"));
const main = cards.find((c) => c.fields.展示名.value === "折射定律");
const long = cards.find((c) => c.fields.展示名.value === "全反射的临界角");
const bare = cards.find((c) => c.fields.展示名.value.includes("真空"));
const out = join(lab, "layout");
await mkdir(out, { recursive: true });
const packages =
  process.env.AF_ANKI_PACKAGES || join(process.env.LOCALAPPDATA, "Programs/Anki/app_packages");
const web = join(packages, "_aqt/data/web");
const chrome =
  process.env.AF_BROWSER || join(process.env.ProgramFiles, "Google/Chrome/Application/chrome.exe");
const browser = await chromium.launch({
  executablePath: chrome,
  headless: true,
  args: ["--disable-background-networking", "--no-first-run"],
});
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  hasTouch: true,
  isMobile: true,
  serviceWorkers: "block",
});
const page = await context.newPage();
const origin = "https://formulas.test";
let content = "",
  calls = [];
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
await context.route("**/*", async (route) => {
  const url = new URL(route.request().url());
  if (url.origin !== origin) {
    calls.push(url.href);
    return route.abort();
  }
  if (url.pathname === "/")
    return route.fulfill({ contentType: "text/html; charset=utf-8", body: content });
  if (url.pathname.match(/^\/af_[a-f0-9]{64}\.png$/))
    return route.fulfill({ path: resolve("examples/折射示意.png") });
  if (url.pathname.startsWith("/_anki/js/") && !url.pathname.includes("..")) {
    const path = join(web, url.pathname.slice(7));
    return route.fulfill({ path }).catch(() => {
      errors.push(path);
      return route.abort();
    });
  }
  return route.fulfill({ status: 404, body: "" });
});
const measurements = [];
const listChecks = [];
async function checkLists(viewport, old = false) {
  const info = await page.locator(".af-note .af-text").evaluate((body) => {
    const box = (el) => el.getBoundingClientRect();
    const lists = Array.from(body.querySelectorAll("ol,ul"), (list) => {
      const nested = list.parentElement !== body;
      const next = list.nextElementSibling;
      const after = next?.matches(".af-blank") ? next.nextElementSibling : next;
      const item = list.firstElementChild;
      return {
        kind: list.localName,
        nested,
        marker: getComputedStyle(item).listStyleType,
        indent: box(item).left - box(list.parentElement).left,
        before: nested ? undefined : box(list).top - box(list.previousElementSibling).bottom,
        after: nested ? undefined : box(after).top - box(list).bottom,
      };
    });
    const last = body.querySelector("ul ol > li:last-child");
    const range = document.createRange();
    range.selectNodeContents(last);
    const lines = Array.from(range.getClientRects(), (rect) => rect.left - box(last).left);
    const callouts = body.querySelectorAll(".af-callout");
    return {
      font: parseFloat(getComputedStyle(body).fontSize),
      lists,
      lines,
      otherGap: box(callouts[1]).top - box(callouts[0]).bottom,
    };
  });
  const near = (px, em) =>
    assert(Math.abs(px - em * info.font) < 0.1, `${viewport}: ${px}px expected ${em}em`);
  assert.deepEqual(
    info.lists.map((x) => x.marker),
    ["decimal", "circle", "disc", "decimal", "square"],
  );
  for (const list of info.lists) {
    near(list.indent, old ? 1.8 : list.nested ? 1.2 : 1.4);
    if (!list.nested) {
      near(list.before, old ? 1.75 : 0.65);
      near(list.after, old ? 1.75 : 0.65);
    }
  }
  near(info.otherGap, 1.75);
  assert(info.lines.every((x) => Math.abs(x) < 0.1));
  if (viewport === "small") assert(info.lines.length >= 2, "Expected wrapping on the narrow screen");
  listChecks.push({ viewport, ...info });
  if (viewport !== "phone" && !old) return;
  const clip = await page.locator(".af-note").evaluate((el) => {
    el.scrollIntoView({ block: "start", behavior: "instant" });
    const top = Math.floor(el.querySelector("h3").getBoundingClientRect().top) - 10;
    const bottom = Math.ceil(el.querySelector(".af-callout").getBoundingClientRect().top);
    return { x: 0, y: top, width: innerWidth, height: bottom - top };
  });
  await page.screenshot({
    path: join(out, old ? "lists-before.png" : "lists-after.png"),
    clip,
    scale: "css",
  });
}
async function render(side, width, height, dark, key, topic = "光学") {
  await page.setViewportSize({ width, height });
  content = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <script src="/_anki/js/mathjax.js"></script>
    <script src="/_anki/js/vendor/mathjax/tex-chtml-full.js"></script></head>
    <body class="card${dark ? " nightMode" : ""}">${side}</body></html>`;
  await page.goto(origin + "/");
  await page.evaluate(async () => {
    await window.MathJax.startup.promise;
    await window.MathJax.typesetPromise();
    await document.fonts.ready;
  });
  const metrics = await page.evaluate(() => {
    const q = (s) => document.querySelector(s);
    const box = (s) => q(s)?.getBoundingClientRect();
    const size = (s) => q(s) && parseFloat(getComputedStyle(q(s)).fontSize);
    const image = q(".af img");
    return {
      width: innerWidth,
      scroll: document.documentElement.scrollWidth,
      text: size(".af"),
      heading: size("h1,h2"),
      accent: q("h1") && getComputedStyle(q("h1"), "::after").width,
      isFront: !!q(".af-front"),
      sectionSize: size("h3"),
      sectionColor: q("h3") && getComputedStyle(q("h3")).color,
      search: q(".af-search")?.getAttribute("href"),
      math: q("mjx-container")?.textContent !== undefined,
      display: box(".af-equation")?.width,
      sections: document.querySelectorAll(".af section").length,
      topic: q(".af-topic")?.textContent,
      icon: box(".af-search")?.width,
      iconHeight: box(".af-search")?.height,
      natural: image?.naturalWidth,
      image: box("img")?.width,
      imageH: box("img")?.height,
      error: !!q("mjx-merror,[data-mjx-error]"),
      color: getComputedStyle(document.body).backgroundColor,
    };
  });
  assert.equal(metrics.width, width);
  assert.equal(metrics.scroll, width);
  assert.equal(metrics.error, false);
  assert.equal(metrics.topic, topic);
  assert(metrics.heading > metrics.text);
  assert(metrics.icon >= 44 && metrics.iconHeight >= 44);
  assert.match(metrics.search, /^https:\/\//);
  if (metrics.isFront) {
    assert.equal(metrics.accent, "32px");
    assert.equal(metrics.sections, 0);
  } else {
    if (/class="af af-back af-(?:code|concept)"/.test(side)) assert.equal(metrics.math, false);
    else assert(metrics.math);
    if (metrics.sections) {
      assert(metrics.sectionSize > metrics.text && metrics.sectionSize < metrics.heading);
      const [r, g, b] = metrics.sectionColor.match(/\d+/g).map(Number);
      assert(b > g && g > r);
    }
  }
  if (metrics.image) {
    assert(metrics.image <= Math.min(metrics.natural, width - 32, 460));
    assert(Math.abs(metrics.image / metrics.imageH - 2) < 0.02);
  }
  measurements.push({ key, ...metrics });
  if (key) await page.screenshot({ path: join(out, key + ".png"), fullPage: true, scale: "css" });
  return metrics;
}

try {
  const viewports = [
    [320, 568, true, "small"],
    [390, 844, true, "phone"],
    [768, 1024, true, "tablet"],
    [1024, 768, false, "light"],
    [1366, 768, true, "desktop"],
    [844, 390, false, "wide"],
  ];
  for (const [width, height, dark, code] of viewports) {
    const front = await render(main.question, width, height, dark, code + "-front");
    assert.equal(calls.length, 0);
    const back = await render(main.answer, width, height, dark, code + "-back");
    assert.equal(back.sections, 2);
    assert.equal(back.search, front.search);
    assert.equal(back.natural, 920);
    assert.equal(await page.locator("details").count(), 0);
    const detail = await render(long.answer, width, height, dark, code + "-closed");
    assert.equal(detail.sections, 1);
    assert.equal(await page.locator("details").evaluate((el) => el.open), false);
    await page.locator("summary").tap();
    await page.waitForTimeout(250);
    assert.equal(await page.locator("details").evaluate((el) => el.open), true);
    assert.equal(await page.locator("details mjx-container[display=true]").count(), 1);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    if (code === "phone")
      await page.screenshot({ path: join(out, "phone-open.png"), fullPage: true, scale: "css" });
    const empty = await render(bare.answer, width, height, dark, code + "-bare");
    assert.equal(empty.sections, 0);
    const richView = await render(rich.answer, width, height, dark, code + "-rich", "波动光学");
    assert.equal(richView.sections, 2);
    const panels = page.locator("details.af-callout");
    assert(
      await panels
        .locator("summary")
        .evaluateAll((labels) => labels.every((el) => el.getBoundingClientRect().height >= 44)),
    );
    await checkLists(code);
    assert.deepEqual(await panels.evaluateAll((nodes) => nodes.map((n) => n.open)), [true, false]);
    assert.equal(await page.locator("div.af-callout").count(), 1);
    assert.equal(await page.locator(".af-text mark").innerText(), "小角度");
    assert.equal(await page.locator(".af-text s").innerText(), "单缝宽度");
    assert.equal(await page.locator(".af-note .af-text > ol > li").count(), 2);
    assert.equal(await page.locator(".af-note .af-text > ul > li").count(), 2);
    assert.equal(
      await page
        .locator('.af-text span[style*="color:#df7951"]')
        .evaluate((el) => getComputedStyle(el).color),
      "rgb(223, 121, 81)",
    );
    const spaces = await page
      .locator('.af-text span[style*="pre-wrap"]')
      .first()
      .evaluate((el) => [el.textContent, getComputedStyle(el).whiteSpace]);
    assert.deepEqual(spaces, ["   ", "pre-wrap"]);
    assert.equal(await page.locator(".af-callout pre").isVisible(), false);
    await panels.last().locator("summary").tap();
    await page.locator(".af-callout pre").waitFor({ state: "visible" });
    assert((await page.locator(".af-callout pre").innerText()).includes("dx = wavelength * L / d"));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    if (code === "phone" || code === "light") {
      await page.screenshot({ path: join(out, code + "-rich-open.png"), fullPage: true, scale: "css" });
    }
    await panels.first().locator("summary").tap();
    assert.deepEqual(await panels.evaluateAll((nodes) => nodes.map((n) => n.open)), [false, true]);
    assert.equal(calls.length, 0);
    console.log(
      "PASS",
      code,
      width,
      height,
      "image",
      back.image,
      "sections",
      back.sections,
      detail.sections,
      empty.sections,
    );
  }
  const highlighting = [];
  for (const [width, height, dark, device] of viewports) {
    for (const [language, card] of Object.entries(templates)) {
      const key = device + "-" + language;
      const topic = language === "matlab" ? "MATLAB" : "python";
      const item = await render(card.answer, width, height, dark, key, topic);
      assert.equal(item.sections, language === "concept" ? 2 : 3);
      const titles = await page.locator(".af h3").allTextContents();
      assert.deepEqual(titles, language === "concept" ? ["要点", "说明"] : ["用法", "示例", "笔记"]);
      if (language === "concept") continue;
      const colors = await page.locator(".af-secondary pre").evaluate((pre) => {
        const color = (s) => getComputedStyle(pre.querySelector(s)).color;
        return {
          normal: color("code"),
          numeric: color(".hljs-number"),
          builtin: color(".hljs-built_in"),
          comment: color(".hljs-comment"),
          surface: getComputedStyle(pre).backgroundColor,
          overflow: getComputedStyle(pre).overflowX,
          pane: pre.clientWidth,
          content: pre.scrollWidth,
        };
      });
      assert.equal(new Set([colors.normal, colors.numeric, colors.builtin, colors.comment]).size, 4);
      assert.equal(colors.overflow, "auto");
      assert(colors.pane < width);
      for (const color of [colors.normal, colors.numeric, colors.builtin, colors.comment]) {
        const luminance = (rgb) =>
          rgb
            .match(/\d+/g)
            .slice(0, 3)
            .map((n) => Number(n) / 255)
            .reduce(
              (l, v, i) =>
                l + [0.2126, 0.7152, 0.0722][i] * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4),
              0,
            );
        const a = luminance(color),
          b = luminance(colors.surface);
        assert((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) >= 4.5, key + " contrast " + color);
      }
      highlighting.push({ key, ...colors });
    }
  }
  assert.notEqual(
    highlighting.find((v) => v.key === "phone-python").numeric,
    highlighting.find((v) => v.key === "light-python").numeric,
  );
  console.log(
    "PASS Knowledge, Python and MATLAB sections, code colors, contrast and overflow in six viewports",
  );
  await render(previous.answer, 390, 844, true, "previous-rich", "波动光学");
  await checkLists("phone-1.1.0", true);
  // Isolate list boundaries from the rest of the card. Keep the original
  // desktop template and exercise HTML produced for tight and loose lists.
  const cases = [
    "<p>从第 9 步开始</p>",
    '<ol start="9" style="margin-top:1.75em;"><li>读数</li><li>记录</li></ol>',
    '<p style="margin-top:3.5em;">这里保留两行。</p>',
    '<ul><li>第一项</li><li style="padding-top:1.75em;">第二项</li></ul>',
    '<div class="af-blank" aria-hidden="true" style="height:3.5em"></div><pre><code>dx = 2.4</code></pre>',
    '<ol style="margin-top:1.75em;">' + "<li>计算</li>".repeat(10) + "</ol>",
  ].join("\n");
  await render(
    rich.answer.replace(rich.fields.笔记.value, cases),
    320,
    568,
    true,
    "stress-lists",
    "波动光学",
  );
  const boundaries = await page.locator(".af-note .af-text").evaluate((el) => {
    const box = (node) => node.getBoundingClientRect();
    const gap = (a, b) => box(b).top - box(a).bottom;
    const [intro, start, para, list, , code, long] = el.children;
    return {
      font: parseFloat(getComputedStyle(el).fontSize),
      indents: [start, long].map((ol) => box(ol.firstElementChild).left - box(el).left),
      single: gap(intro, start),
      tight: gap(para, list),
      looseItem: parseFloat(getComputedStyle(list.lastElementChild).paddingTop),
      double: [gap(start, para), gap(list, code)],
    };
  });
  for (const px of boundaries.indents) assert(Math.abs(px - boundaries.font * 1.8) < 0.1);
  for (const px of boundaries.double) assert(Math.abs(px - boundaries.font * 3.5) < 0.1);
  for (const px of [boundaries.tight, boundaries.looseItem])
    assert(Math.abs(px - boundaries.font * 0.35) < 0.1);
  assert(Math.abs(boundaries.single - boundaries.font * 0.65) < 0.1);
  const wide = Array.from({ length: 55 }, (_, i) => "x_{" + i + "}").join("+");
  await render(
    rich.answer.replace("wavelength = ", "wavelength = " + "2 + ".repeat(100)),
    320,
    568,
    true,
    "stress-code",
    "波动光学",
  );
  await page.locator('details.af-callout[data-callout="example"] summary').tap();
  assert(
    await page
      .locator(".af-callout pre")
      .evaluate((el) => el.scrollWidth > el.clientWidth + 100 && getComputedStyle(el).overflowX === "auto"),
  );
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  await page.screenshot({ path: join(out, "stress-code.png"), fullPage: true, scale: "css" });
  const wideDisplay = main.answer.replace(/\\\[[^]*?\\\]/, "\\[" + wide + "\\]");
  const tiny = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 48;
    c.height = 24;
    c.getContext("2d").fillRect(0, 0, c.width, c.height);
    return c.toDataURL();
  });
  const natural = await render(
    wideDisplay.replace(/af_[0-9a-f]{64}\.png/, tiny),
    320,
    568,
    true,
    "stress-display",
  );
  assert.equal(natural.image, 48);
  const area = await page
    .locator(".af-equation")
    .evaluate((el) =>
      [el, ...el.querySelectorAll("*")].some(
        (node) => node.scrollWidth > node.clientWidth + 100 && getComputedStyle(node).overflowX === "auto",
      ),
    );
  assert(area, "Unusually long display math needs a local scroll area");
  await render(main.answer.replace(/\\\([^]*?\\\)/, "\\(" + wide + "\\)"), 320, 568, true, "stress-inline");
  assert(
    await page
      .locator(".af-text mjx-container")
      .first()
      .evaluate((el) => el.scrollWidth > el.clientWidth && getComputedStyle(el).overflowX === "auto"),
  );
  await render(
    main.question.replace("<h1>折射定律", "<h1>很长的公式名称（包含特殊字符 + &amp; ）折射定律"),
    320,
    568,
    true,
    "stress-title",
  );
  assert.equal(calls.length, 0);
  for (const [width, height, dark, code] of viewports) {
    for (const [label, face] of [
      ["front", main.question],
      ["back", main.answer],
    ]) {
      const i = calls.length;
      await render(face, width, height, dark, "");
      assert.equal(calls.length, i);
      await page
        .locator("a.af-search")
        .tap({ noWaitAfter: true })
        .catch((e) => {
          if (calls.length === i) throw e;
        });
      await page.waitForTimeout(150);
      assert.equal(calls.length, i + 1);
      const link = new URL(calls[i]);
      assert.equal(link.protocol, "https:");
      assert.equal(link.searchParams.get("q"), "折射定律");
      measurements.at(-1).key = code + "-tap-" + label;
    }
  }
  assert.equal(calls.length, 2 * viewports.length);
  assert.deepEqual(errors, []);
  await writeFile(
    join(out, "layout.json"),
    JSON.stringify(
      {
        engine: browser.version(),
        source: basename(result.path),
        measurements,
        highlighting,
        listChecks,
        boundaries,
        blockedNavigation: calls.length,
      },
      null,
      2,
    ),
  );
  console.log(
    "PASS Both sides work, no search on load, one intercepted HTTPS request per tap.",
    browser.version(),
  );
} finally {
  await browser.close();
}
