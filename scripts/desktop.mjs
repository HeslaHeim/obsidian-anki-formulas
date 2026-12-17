import assert from "node:assert/strict";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createLab, launchAnki, launchObsidian, until, json } from "./lab.mjs";

const lab = await createLab();
let obs, anki;
const results = [];
const pass = (line) => {
  results.push(line);
  console.log("PASS", line);
};
const artifacts = join(lab.dir, "report");
await mkdir(artifacts);
const screenshot = async (name) => obs.page.screenshot({ path: join(artifacts, name + ".png") });

try {
  anki = await launchAnki(lab);
  const { port, key, proof, call } = anki;
  obs = await launchObsidian(lab, { version: 1, settings: { port }, entries: {} });
  const { page, vault, plugin } = obs;
  const file = "公式/光学.md";
  const source = () => readFile(join(vault, file), "utf8");
  const original = await source();
  const state = async () => JSON.parse(await readFile(join(plugin, "data.json"), "utf8"));
  page.setDefaultTimeout(9000);
  page.on("pageerror", (e) =>
    console.error("Renderer", (e.stack ?? e.message).replaceAll(key, "[redacted]").slice(0, 900)),
  );
  page.on("console", (m) => {
    if (m.type() === "error") console.error(m.text().replaceAll(key, "[redacted]").slice(0, 300));
  });
  await page.getByRole("button", { name: "Trust author and enable plugins" }).click();
  await page.waitForFunction(() => window.app.plugins.plugins["anki-formulas"]);
  const installed = await page.evaluate(() => {
    const { author, version } = app.plugins.plugins["anki-formulas"].manifest;
    return { author, version };
  });
  const project = JSON.parse(await readFile("package.json", "utf8"));
  assert.deepEqual(installed, { author: project.author, version: project.version });
  console.log("Loaded metadata", installed);
  const cmd = await page.evaluate(() =>
    Object.keys(app.commands.commands).filter((k) => k.startsWith("anki-formulas:")),
  );
  assert.equal(cmd.length, 5);
  const version = await page.evaluate(
    () =>
      app.getVersion?.() ?? navigator.userAgent.match(/obsidian\/([\d.]+)/i)?.[1] ?? navigator.userAgent,
  );
  pass(`Obsidian ${version} loaded the bundled plugin and registered five commands`);
  await page.evaluate(async () => {
    await app.setting.open();
    await app.setting.openTabById("anki-formulas");
  });
  const windowSettings = await until(
    async () => {
      for (const p of page.context().pages()) if (await p.locator(".af-settings").count()) return p;
    },
    "Settings tab did not open",
    10000,
  );
  const settings = windowSettings.locator(".af-settings");
  await settings.getByRole("button", { name: "选择", exact: true }).click();
  const picker = await until(
    async () => {
      for (const p of page.context().pages())
        if (await p.locator(".prompt .suggestion-item").count()) return p;
    },
    "No folder picker",
    8000,
  );
  await picker.locator(".prompt .suggestion-item").filter({ hasText: "公式" }).first().click();
  assert.equal(await settings.locator("input").first().inputValue(), "公式");
  await settings.locator('input[type="password"]').fill(key);
  await settings.getByRole("button", { name: "只读检查连接" }).click();
  await settings.locator(".af-connection").filter({ hasText: proof.profile }).waitFor();
  await settings.getByRole("button", { name: "保存设置" }).click();
  await until(async () => await page.evaluate(() => !!app.plugins.plugins["anki-formulas"].key));
  assert.equal((await state()).settings.folder, "公式");
  assert(!(await readFile(join(plugin, "data.json"), "utf8")).includes(key));
  await page.evaluate(() => app.setting.close());
  if (page !== windowSettings && !windowSettings.isClosed())
    await until(() => windowSettings.isClosed(), "Settings still open", 5000);
  await page.bringToFront();
  pass("Settings UI selected a folder, checked the isolated profile and persisted no API key");
  async function open(path) {
    await page.evaluate(async (path) => {
      const file = app.vault.getFileByPath(path);
      if (!file) throw Error(path);
      await app.workspace.getLeaf(false).openFile(file);
    }, path);
    await page.waitForFunction((p) => app.workspace.getActiveFile()?.path === p, path);
  }
  async function palette(name) {
    assert(await page.evaluate(() => app.commands.executeCommandById("command-palette:open")));
    const input = page.locator(".prompt input").first();
    await input.fill(name);
    const option = page.locator(".prompt .suggestion-item").filter({ hasText: name }).first();
    await option.click();
  }
  async function command(name) {
    assert(cmd.includes("anki-formulas:" + name));
    assert(await page.evaluate((k) => app.commands.executeCommandById("anki-formulas:" + k), name));
  }
  const modal = page.locator(".af-review");
  const review = async (name, viaMenu) => {
    if (viaMenu) await palette(viaMenu);
    else await command(name);
    await modal.locator(".modal-title").filter({ hasText: "同步预览" }).waitFor({ timeout: 22000 });
    return modal.innerText();
  };
  async function apply() {
    await modal.locator(".af-apply").click();
    await modal.locator(".modal-title").filter({ hasText: "同步结果" }).waitFor({ timeout: 45000 });
    const errors = await modal.locator(".af-row-error").allInnerTexts();
    assert.deepEqual(errors, []);
    return modal.innerText();
  }
  async function close() {
    await modal.locator(".af-actions button").first().click();
    await modal.waitFor({ state: "hidden" });
  }
  await open(file);
  await review("preview-current", "预览当前文档");
  await screenshot("preview");
  assert.equal(await modal.locator(".af-row-create").count(), 3);
  await close();
  assert.equal(await source(), original);
  assert.deepEqual(await call("findNotes", { query: "" }), []);
  assert.equal(
    (await call("modelNames")).some((name) => name.includes("Obsidian")),
    false,
  );
  pass("Command palette preview and cancellation left Markdown and Anki untouched");
  await review("sync-folder", "同步指定文件夹");
  await apply();
  await screenshot("first-sync");
  await close();
  const ids = await call("findNotes", { query: "" });
  const info = async (notes) => call("notesInfo", { notes });
  const notes = await info(ids);
  const note = notes.find((n) => n.fields.展示名.value === "折射定律");
  assert.equal(ids.length, 3);
  assert.equal((await source()).match(/<!-- anki-formula:/g)?.length, 3);
  assert(notes.every((n) => n.cards.length === 1 && n.tags.includes("数理::光学")));
  const card = async () => (await call("cardsInfo", { cards: note.cards }))[0];
  const first = await card();
  assert.equal(first.deckName, "数理::光学");
  assert.match(first.question, /<main class="af af-front"/);
  assert(!first.question.includes('class="af-equation"'));
  assert.match(first.answer, /class="af-equation"/);
  assert.match(note.fields.笔记.value, /af_[0-9a-f]{64}\.png/);
  assert(!JSON.stringify(notes).includes("file:///"));
  await json(join(artifacts, "first-card.json"), first);
  pass(
    "Folder command created three ID-linked notes, one card each, with the correct deck, tag and local image",
  );
  await review("sync-current");
  assert.equal(await modal.locator(".af-row-same").count(), 3);
  await apply();
  await close();
  assert.deepEqual(await call("findNotes", { query: "" }), ids);
  assert.equal((await state()).binding.profile, proof.profile);
  pass("Current-document resync was idempotent");
  const cards = await call("cardsInfo", { cards: notes.flatMap((n) => n.cards) });
  await json(join(artifacts, "cards.json"), cards);
  const inspect = async (face) => {
    await writeFile(join(lab.dir, "inspect-" + face), "");
    const rendered = await until(
      async () => JSON.parse(await readFile(join(lab.dir, "review-" + face + ".json"), "utf8")),
      "No rendered Anki " + face,
      15000,
    );
    console.log("Anki renderer", face, rendered);
    assert.equal(rendered.topic, "光学");
    assert.equal(rendered.error, false);
    return rendered;
  };
  assert(await call("guiDeckReview", { name: "数理::光学" }));
  const reviewed = await until(() => call("guiCurrentCard"));
  const front = await inspect("front");
  assert.equal(front.sections, 0);
  assert.equal(new URL(front.search).searchParams.get("q"), front.title);
  assert(await call("guiShowAnswer"));
  const back = await inspect("back");
  assert.equal(front.title, back.title);
  assert(back.equations >= 1);
  if (back.title === "折射定律") assert.deepEqual(back.images, [920]);
  await json(join(artifacts, "review.json"), { front, back });
  assert(await call("guiAnswerCard", { ease: 3 }));
  await call("guiDeckBrowser");
  pass("Anki reviewer rendered real MathJax and confirmed matching front/back titles");
  const current = async () => (await info([note.noteId]))[0];
  const changeText = async (from, to) => {
    await page.evaluate(
      async ([from, to]) => {
        const view = app.workspace.activeLeaf.view;
        const old = view.editor.getValue();
        if (!old.includes(from)) throw new Error("Missing Markdown fixture " + from);
        view.editor.setValue(old.replace(from, () => to));
        await view.save();
      },
      [from, to],
    );
  };
  const writeAnki = (fields) => call("updateNoteFields", { note: { id: note.noteId, fields } });
  const runCurrent = async (want = {}) => {
    await review("sync-current");
    for (const [sel, n] of Object.entries(want)) {
      assert.equal(await modal.locator(sel).count(), n, sel + " " + (await modal.innerText()));
    }
    await apply();
    await close();
  };
  const reviewedInfo = (await call("cardsInfo", { cards: [reviewed.cardId] }))[0];
  assert(reviewedInfo.reps >= 1);
  const custom = "单独复习::标记";
  await call("createDeck", { deck: custom });
  await call("changeDeck", { cards: note.cards, deck: custom });
  await call("addTags", { notes: [note.noteId], tags: "考前::重点" });
  await changeText("### 折射定律", "### 折射 + Snell & θ / 100%");
  await page.evaluate(async (file) => {
    await app.vault.createFolder("公式/归档");
    await app.fileManager.renameFile(app.vault.getFileByPath(file), "公式/归档/光学.md");
  }, file);
  await open("公式/归档/光学.md");
  await runCurrent({ ".af-row-update": 1 });
  const moved = await current();
  assert.equal(moved.fields.FormulaID.value, note.fields.FormulaID.value);
  assert.deepEqual(moved.cards, note.cards);
  assert(moved.tags.includes("考前::重点"));
  const changed = await card();
  assert.equal(changed.deckName, custom);
  assert.equal(new URL(moved.fields.搜索链接.value).searchParams.get("q"), "折射 + Snell & θ / 100%");
  const recheck = (await call("cardsInfo", { cards: [reviewed.cardId] }))[0];
  for (const k of ["cardId", "type", "queue", "due", "reps", "lapses", "interval", "factor"])
    assert.equal(recheck[k], reviewedInfo[k], k);
  pass("Moving the file and renaming the title kept IDs, manual tags, manual deck and review state");
  const oldMedia = note.fields.笔记.value.match(/af_[0-9a-f]{64}\.png/)[0];
  const originalImage = await call("retrieveMediaFile", { filename: oldMedia });
  const secondPNG = await page.evaluate(async () => {
    const c = document.createElement("canvas");
    c.width = 48;
    c.height = 24;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#218d8d";
    ctx.fillRect(0, 0, c.width, c.height);
    const raw = atob(c.toDataURL().split(",")[1]);
    const data = Uint8Array.from(raw, (char) => char.charCodeAt(0));
    await app.vault.modifyBinary(app.vault.getFileByPath("公式/折射示意.png"), data.buffer);
    return c.toDataURL().split(",")[1];
  });
  await runCurrent({ ".af-row-update": 1 });
  const newMedia = (await current()).fields.笔记.value.match(/af_[0-9a-f]{64}\.png/)[0];
  assert.notEqual(oldMedia, newMedia);
  assert.equal(await call("retrieveMediaFile", { filename: oldMedia }), originalImage);
  assert.equal(await call("retrieveMediaFile", { filename: newMedia }), secondPNG);
  pass(
    "Changing bytes under an existing image name created a new media reference and preserved the old bytes",
  );
  await writeAnki({ 推导: "<p>手写推导</p>" });
  for (let i = 0; i < 2; i++) {
    await runCurrent({ ".af-kept": 1, ".af-row-update": 0 });
    assert.equal((await current()).fields.推导.value, "<p>手写推导</p>");
  }
  await changeText("波前沿界面的相位连续", "改写推导");
  await changeText("n_1 \\sin", "n_{1} \\sin");
  for (let i = 0; i < 3; i++) {
    await review("sync-current");
    assert.equal(await modal.locator(".af-row summary .af-conflict").count(), 1);
    assert.equal(await modal.locator(".af-row-update").count(), i === 0 ? 1 : 0);
    if (i === 0) await screenshot("conflict");
    await apply();
    await close();
    const both = await current();
    assert.equal(both.fields.推导.value, "<p>手写推导</p>");
    assert.match(both.fields.公式.value, /n_\{1\}/);
  }
  pass(
    "Anki-only edits survived two syncs and a same-field conflict survived three syncs while the safe field updated",
  );
  await changeText("改写推导，因此 $k_1\\sin\\theta_1=k_2\\sin\\theta_2$。", "手写推导");
  await runCurrent({ ".af-row-update": 0, ".af-conflict": 0 });
  await changeText("手写推导", "合并推导");
  await runCurrent({ ".af-row-update": 1 });
  assert.equal((await current()).fields.推导.value, "<p>合并推导</p>");
  pass("Manual convergence re-enabled updates for the resolved field");
  await page.evaluate(async () => {
    const body = app.workspace.activeLeaf.view.editor.getValue();
    await app.vault.create("公式/复制.md", body);
  });
  await review("preview-folder");
  assert.equal(await modal.locator(".af-row-error").count(), 6);
  assert.equal(await modal.locator(".af-apply").count(), 0);
  await close();
  await review("preview-current");
  assert.equal(await modal.locator(".af-row-error").count(), 3);
  await close();
  assert.equal((await call("findNotes", { query: "" })).length, 3);
  await page.evaluate(
    async () => await app.vault.modify(app.vault.getFileByPath("公式/复制.md"), "# 复制\n"),
  );
  pass("A copied ID blocked both files and current-only sync, without creating duplicate notes");
  const disposable = notes.find((n) => n.fields.展示名.value.includes("真空"));
  await call("deleteNotes", { notes: [disposable.noteId] });
  await runCurrent({ ".af-row-protected": 1 });
  await runCurrent({ ".af-row-protected": 1 });
  assert.equal((await call("findNotes", { query: "" })).length, 2);
  pass("Deleting a test note in Anki was respected across two runs");
  await open("公式/复制.md");
  await page.evaluate(() => {
    const e = app.workspace.activeLeaf.view.editor;
    e.focus();
    e.setCursor({ line: 1, ch: 0 });
  });
  await palette("插入公式块");
  assert(
    await page.evaluate(() => app.workspace.activeLeaf.view.editor.getValue().includes("### 公式名称")),
  );
  await changeText("公式名称", "模板插入");
  await changeText("$$\n\n$$", "$$\ny=2\n$$");
  await changeText("**笔记**", "**笔记**\n示例\n\n### 待补图\n$$z=3$$\n\n**笔记**\n![[待补.png]]");
  await review("sync-current");
  assert.equal(await modal.locator(".af-row-create").count(), 1);
  assert.equal(await modal.locator(".af-row-error").count(), 1);
  await modal.locator(".af-apply").click();
  await modal.locator(".modal-title").filter({ hasText: "同步结果" }).waitFor({ timeout: 20000 });
  assert.equal(await modal.locator(".af-row-error").count(), 1);
  await close();
  assert.equal((await call("findNotes", { query: "" })).length, 3);
  await page.evaluate(async () => {
    await app.vault.copy(app.vault.getFileByPath("公式/折射示意.png"), "公式/待补.png");
  });
  await runCurrent({ ".af-row-same": 1, ".af-row-create": 1 });
  assert.equal((await call("findNotes", { query: "" })).length, 4);
  pass("Real insert command and partial retry after a missing diagram created only the failed note");
  await page.evaluate(async () => {
    await app.setting.open();
    await app.setting.openTabById("anki-formulas");
  });
  const secondSettings = await until(
    async () => {
      for (const p of page.context().pages()) if (await p.locator(".af-settings").count()) return p;
    },
    "Missing settings",
    10000,
  );
  const form = secondSettings.locator(".af-settings");
  await form.locator(".checkbox-container").first().click();
  await form.getByRole("button", { name: "保存设置" }).click();
  await until(async () => !(await state()).settings.previewFirst, "Preview preference not saved", 5000);
  await page.evaluate(() => app.setting.close());
  if (page !== secondSettings && !secondSettings.isClosed())
    await until(() => secondSettings.isClosed(), "Settings still open", 5000);
  await page.bringToFront();
  await changeText("y=2", "y=9");
  await command("sync-current");
  await until(
    async () => !(await page.evaluate(() => app.plugins.plugins["anki-formulas"].busy)),
    "Direct sync timed out",
    16000,
  );
  assert.equal(await modal.count(), 0);
  const finalNotes = await info(await call("findNotes", { query: "" }));
  assert(finalNotes.some((n) => n.fields.公式.value.includes("y=9")));
  assert.equal(finalNotes.length, 4);
  pass("One-click mode updated exactly one formula through the registered current-file command");
  const pluginSha256 = createHash("sha256")
    .update(await readFile(join(plugin, "main.js")))
    .digest("hex");
  await json(join(artifacts, "desktop.json"), {
    version,
    installed,
    anki: proof.version,
    pluginSha256,
    fromZip: process.argv.includes("--zip"),
    results,
  });
} catch (e) {
  if (obs) {
    console.error(
      (
        await obs.page
          .locator(".af-review, .notice, .af-connection, .prompt")
          .allInnerTexts()
          .catch(() => [])
      )
        .join("\n")
        .slice(0, 2000),
    );
    await screenshot("failed").catch(() => {});
  }
  throw e;
} finally {
  if (obs) await obs.browser.close().catch(() => {});
  if (anki) await anki.call("guiExitAnki").catch(() => {});
  lab.close();
}
