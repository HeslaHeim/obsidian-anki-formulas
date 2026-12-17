import { chromium } from "playwright-core";
import { readFile, writeFile, readdir, stat, mkdir } from "node:fs/promises";
import { resolve, join, basename } from "node:path";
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
async function render(side, width, height, dark, key) {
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
  assert.equal(metrics.topic, "光学");
  assert(metrics.heading > metrics.text);
  if (metrics.icon) {
    assert(metrics.icon >= 44 && metrics.iconHeight >= 44);
    assert.equal(metrics.sections, 0);
  } else assert(metrics.math);
  if (metrics.image) {
    assert(metrics.image <= Math.min(metrics.natural, width - 32, 460));
    assert(Math.abs(metrics.image / metrics.imageH - 2) < 0.02);
  }
  measurements.push({ key, ...metrics });
  if (key) await page.screenshot({ path: join(out, key + ".png"), fullPage: true, scale: "css" });
  return metrics;
}

try {
  for (const [width, height, dark, code] of [
    [320, 568, true, "small"],
    [390, 844, true, "phone"],
    [768, 1024, true, "tablet"],
    [1024, 768, false, "light"],
    [1366, 768, true, "desktop"],
    [844, 390, false, "wide"],
  ]) {
    await render(main.question, width, height, dark, code + "-front");
    assert.equal(calls.length, 0);
    const back = await render(main.answer, width, height, dark, code + "-back");
    assert.equal(back.sections, 2);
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
  const wide = Array.from({ length: 55 }, (_, i) => "x_{" + i + "}").join("+");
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
  await render(main.question, 390, 844, true, "");
  assert.equal(calls.length, 0);
  await page
    .locator("a.af-search")
    .tap({ noWaitAfter: true })
    .catch((e) => {
      if (!calls.length) throw e;
    });
  await page.waitForTimeout(150);
  assert.equal(calls.length, 1);
  assert.equal(new URL(calls[0]).searchParams.get("q"), "折射定律");
  assert.deepEqual(errors, []);
  await writeFile(
    join(out, "layout.json"),
    JSON.stringify(
      {
        engine: browser.version(),
        source: basename(result.path),
        measurements,
        blockedNavigation: calls.length,
      },
      null,
      2,
    ),
  );
  console.log("PASS No search on load, one intercepted HTTPS navigation on tap.", browser.version());
} finally {
  await browser.close();
}
