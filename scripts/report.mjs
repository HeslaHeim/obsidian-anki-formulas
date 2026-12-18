import { chromium } from "playwright-core";
import { copyFile, mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";

const lab = resolve(".lab");
const dest = resolve("docs/images");
const results = resolve("docs/results");
await Promise.all([dest, results].map((p) => mkdir(p, { recursive: true })));
const list = [];
for (const name of await readdir(lab)) {
  if (!/^run-[\w-]+$/.test(name)) continue;
  const report = join(lab, name, "report");
  const file = join(report, "desktop.json");
  const meta = await stat(file).catch(() => null);
  if (meta) list.push({ report, mtime: meta.mtimeMs });
}
const latest = list.sort((a, b) => b.mtime - a.mtime)[0];
assert(latest, "Run the desktop tests first.");
const report = latest.report;
const layout = join(lab, "layout");
const run = JSON.parse(await readFile(join(report, "desktop.json"), "utf8"));
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
assert(run.fromZip, "Run the installer acceptance test using --zip");
assert.equal(run.pluginSha256, sha(await readFile("dist/anki-formulas/main.js")));
assert(
  (await stat(join(layout, "layout.json"))).mtimeMs >= latest.mtime,
  "Run test:layout on the current desktop result",
);
const manifest = JSON.parse(await readFile("manifest.json", "utf8"));
run.zipSha256 = sha(await readFile("release/anki-formulas-" + manifest.version + ".zip"));
run.ankiConnectSha256 = sha(await readFile(join(lab, "downloads/AnkiConnect.ankiaddon")));
await writeFile(join(results, "desktop.json"), JSON.stringify(run, null, 2) + "\n");
await copyFile(join(report, "review.json"), join(results, "review.json"));
await copyFile(join(report, "rich-review.json"), join(results, "rich-review.json"));
await copyFile(join(report, "code-review.json"), join(results, "code-review.json"));
await copyFile(join(layout, "layout.json"), join(results, "layout.json"));
for (const name of [
  "preview",
  "template-menu",
  "code-preview",
  "ribbon-menu",
  "ribbon-template",
  "folder-preview",
  "first-sync",
  "conflict",
  "settings",
  "file-deck",
  "appearance",
  "source-check",
  "parse-warning",
])
  await copyFile(join(report, name + ".png"), join(dest, name + ".png"));
for (const name of [
  "phone-front",
  "phone-python",
  "phone-matlab",
  "phone-concept",
  "light-python",
  "light-matlab",
  "phone-back",
  "phone-closed",
  "phone-rich",
  "phone-rich-open",
  "light-rich-open",
  "phone-open",
  "phone-bare",
  "light-back",
  "tablet-back",
  "small-back",
  "stress-inline",
  "stress-code",
  "stress-display",
])
  await copyFile(join(layout, name + ".png"), join(dest, name + ".png"));

// Pair unmodified browser captures from the same 390px viewport.
const chrome =
  process.env.AF_BROWSER || join(process.env.ProgramFiles, "Google/Chrome/Application/chrome.exe");
const browser = await chromium.launch({
  executablePath: chrome,
  headless: true,
  args: ["--disable-background-networking", "--no-first-run"],
});
try {
  const page = await browser.newPage({ viewport: { width: 850, height: 906 }, deviceScaleFactor: 1 });
  async function pair(file, names, labels) {
    const captures = await Promise.all(names.map((name) => readFile(join(layout, name + ".png"))));
    for (const bytes of captures) assert.equal(bytes.readUInt32BE(16), 390);
    const height = Math.max(...captures.map((bytes) => bytes.readUInt32BE(20))) + 62;
    await page.setViewportSize({ width: 850, height });
    const sources = captures.map((bytes) => "data:image/png;base64," + bytes.toString("base64"));
    await page.setContent(`<!doctype html><meta charset="utf-8">
    <style>
      body{margin:0;background:#0f1216;display:flex;justify-content:center;gap:20px;font-family:"Microsoft YaHei",sans-serif}
      figure{margin:0}figcaption{color:#a0afb9;font-size:14px;line-height:42px;letter-spacing:2px}
      img{display:block;width:390px;height:auto;box-shadow:0 0 0 1px #27313d;border-radius:14px}
    </style>
    <figure><figcaption>${labels[0]}</figcaption><img src="${sources[0]}"></figure>
    <figure><figcaption>${labels[1]}</figcaption><img src="${sources[1]}"></figure>`);
    await page.screenshot({ path: join(dest, file + ".png") });
  }
  await pair("phone-pair", ["phone-front", "phone-back"], ["正面", "背面"]);
  await pair(
    "list-spacing",
    ["lists-before", "lists-after"],
    ["调整前 · 1.1.0", "调整后 · " + manifest.version],
  );
} finally {
  await browser.close();
}
console.log("Verified the tested build and exported GUI, Anki and layout evidence.");
