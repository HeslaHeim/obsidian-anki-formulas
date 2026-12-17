import assert from "node:assert/strict";
import { join, resolve } from "node:path";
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
const screenshot = async (name) => {
  if (name !== "failed")
    await obs.page.locator(".notice:visible").first().waitFor({ state: "hidden", timeout: 12000 });
  await obs.page.screenshot({ path: join(artifacts, name + ".png") });
};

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
  const rendererErrors = [];
  const watchRenderer = (p) => {
    p.on("pageerror", (e) => {
      const message = (e.stack || e.message || e.name || "Unknown error").replaceAll(key, "[redacted]");
      console.error("Renderer", message.slice(0, 900));
      rendererErrors.push(message.slice(0, 900));
    });
  };
  watchRenderer(page);
  page.context().on("page", watchRenderer);
  page.on("console", (m) => {
    if (m.type() === "error") console.error(m.text().replaceAll(key, "[redacted]").slice(0, 300));
  });
  await page.getByRole("button", { name: "Trust author and enable plugins" }).click();
  await page.waitForFunction(() => window.app.plugins.plugins["anki-formulas"]);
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
  const special = "物理特训::重点";
  await call("createDeck", { deck: special });
  assert.equal(await settings.locator(".af-advanced").evaluate((el) => el.open), false);
  assert.equal(await settings.locator('input[type="password"]').isVisible(), false);
  const parent = settings.getByPlaceholder("数理", { exact: true });
  assert.equal(await parent.inputValue(), "数理");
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
  const settingsClip = await settings.evaluate((el) => {
    const { x, y, width, height } = el.getBoundingClientRect();
    const bottom = el.lastElementChild.getBoundingClientRect().bottom;
    return { x, y, width, height: Math.min(height, bottom - y + 40) };
  });
  await windowSettings.screenshot({ path: join(artifacts, "settings.png"), clip: settingsClip });
  await settings.locator(".af-advanced > summary").click();
  assert.equal(await settings.locator(".checkbox-container.is-enabled").count(), 0);
  await settings.locator('input[type="password"]').fill(key);
  await settings.getByRole("button", { name: "只读检查连接" }).click();
  await settings.locator(".af-connection").filter({ hasText: proof.profile }).waitFor();
  await settings.locator(".af-advanced > summary").click();
  const chooseDeck = async (container) => {
    await container.getByRole("button", { name: "从 Anki 选择" }).click();
    const win = await until(
      async () => {
        for (const p of page.context().pages())
          if (await p.locator(".prompt .suggestion-item").count()) return p;
      },
      "No deck picker",
      12000,
    );
    await win.locator(".prompt input").first().fill("重点");
    await win.locator(".prompt .suggestion-item").filter({ hasText: special }).first().click();
  };
  await chooseDeck(settings);
  assert.equal(await parent.inputValue(), special);
  assert((await settings.innerText()).includes(special + "::光学"));
  await parent.fill("数理");
  assert(!(await call("deckNames")).includes(special + "::光学"));
  pass(
    "Simple settings and advanced defaults, searchable local decks and live destination preview required no Anki writes",
  );
  await settings.getByRole("button", { name: "保存设置" }).click();
  await until(async () => await page.evaluate(() => !!app.plugins.plugins["anki-formulas"].key));
  assert.equal((await state()).settings.folder, "公式");
  assert.equal((await state()).settings.previewFirst, false);
  assert(!(await readFile(join(plugin, "data.json"), "utf8")).includes(key));
  await page.evaluate(() => app.setting.close());
  if (page !== windowSettings && !windowSettings.isClosed())
    await until(() => windowSettings.isClosed(), "Settings still open", 5000);
  await page.bringToFront();
  pass("Settings UI selected a folder, checked the isolated profile and persisted no API key");
  async function changePreview(enabled) {
    await page.evaluate(async () => {
      await app.setting.open();
      await app.setting.openTabById("anki-formulas");
    });
    const win = await until(
      async () => {
        for (const p of page.context().pages()) if (await p.locator(".af-settings").count()) return p;
      },
      "Missing settings",
      10000,
    );
    const form = win.locator(".af-settings");
    await form.locator(".af-advanced > summary").click();
    const secret = form.locator('input[type="password"]');
    if (!(await secret.inputValue())) await secret.fill(key);
    assert.equal(!!(await form.locator(".checkbox-container.is-enabled").count()), !enabled);
    await form.locator(".checkbox-container").first().click();
    await form.getByRole("button", { name: "保存设置" }).click();
    await until(
      async () =>
        (await state()).settings.previewFirst === enabled &&
        !(await page.evaluate(() => app.plugins.plugins["anki-formulas"].busy)),
      "Preview preference not saved",
      5000,
    );
    await page.evaluate(() => app.setting.close());
    if (page !== win && !win.isClosed()) await until(() => win.isClosed(), "Settings still open", 5000);
    await page.bringToFront();
  }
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
  for (const side of [first.question, first.answer])
    assert.equal((side.match(/<a class="af-search"/g) ?? []).length, 1);
  assert.match(note.fields.笔记.value, /af_[0-9a-f]{64}\.png/);
  assert(!JSON.stringify(notes).includes("file:///"));
  await json(join(artifacts, "first-card.json"), first);
  pass(
    "Folder command created three ID-linked notes, one card each, with the correct deck, tag and local image",
  );
  await review("preview-current");
  assert.equal(await modal.locator(".af-row-same").count(), 3);
  await apply();
  await close();
  assert.deepEqual(await call("findNotes", { query: "" }), ids);
  assert.equal((await state()).binding.profile, proof.profile);
  await command("sync-current");
  await until(
    async () => !(await page.evaluate(() => app.plugins.plugins["anki-formulas"].busy)),
    "Default one-click sync timed out",
    16000,
  );
  assert.equal(await modal.count(), 0);
  await page.locator(".notice").filter({ hasText: "未变 3" }).first().waitFor();
  assert.deepEqual(await call("findNotes", { query: "" }), ids);
  pass("Default settings required first-run confirmation and then synchronized directly");
  pass("Current-document resync was idempotent");
  const legacy = JSON.parse(await readFile("tests/v1-model.json", "utf8"));
  const name = legacy.modelName;
  const stockStyle = (await call("modelStyling", { modelName: name })).css;
  const stockCard = (await call("modelTemplates", { modelName: name })).公式;
  assert.equal(stockCard.Front, legacy.cardTemplates[0].Front);
  const putCss = (css) => call("updateModelStyling", { model: { name, css } });
  const putBack = (Back) =>
    call("updateModelTemplates", { model: { name, templates: { 公式: { Back } } } });
  const getCss = async () => (await call("modelStyling", { modelName: name })).css;
  await putBack(legacy.cardTemplates[0].Back);
  await putCss(legacy.css);
  await review("preview-current");
  assert.equal(await modal.locator(".af-style-info").count(), 1);
  await close();
  assert.equal(await getCss(), legacy.css);
  assert.equal((await call("modelTemplates", { modelName: name })).公式.Back, legacy.cardTemplates[0].Back);
  await review("sync-current");
  assert.equal(await modal.locator(".af-apply").innerText(), "同步并更新外观");
  await page.locator(".notice").filter({ hasText: "未变 3" }).first().waitFor({ state: "hidden" });
  await screenshot("appearance");
  await apply();
  await close();
  assert.equal(await getCss(), stockStyle);
  assert.deepEqual((await call("modelTemplates", { modelName: name })).公式, stockCard);
  assert.deepEqual(
    (await info(ids)).map((n) => n.cards),
    notes.map((n) => n.cards),
  );
  pass(
    "Original v1.0 model stayed unchanged after cancellation and upgraded on confirmation without replacing cards",
  );
  await changePreview(true);
  const personal = legacy.css + "\\n/* personal */";
  await putCss(personal);
  await putBack(legacy.cardTemplates[0].Back);
  assert.match(await review("sync-current"), /保留现有卡片外观/);
  await apply();
  await close();
  assert.equal(await getCss(), personal);
  assert.equal((await call("modelTemplates", { modelName: name })).公式.Back, legacy.cardTemplates[0].Back);
  await putCss(stockStyle);
  await putBack(stockCard.Back);
  pass("A personalized stylesheet blocked changes to both original CSS and answer template");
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
    assert.equal(rendered.topic, face === "rich" ? "波动光学" : "光学");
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
  assert.equal(front.search, back.search);
  assert.equal(front.accent, true);
  if (back.sections > 0)
    assert(back.blue && back.sectionSize < back.titleSize && back.sectionSize > back.bodySize);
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
  // Only the isolated, freshly created collection may lose this generated fixture.
  assert.equal(await call("getActiveProfile"), proof.profile);
  assert.equal(resolve(await call("getMediaDirPath")), proof.media);
  assert.match(newMedia, /^af_[0-9a-f]{64}\.png$/);
  const afterImage = await current();
  await call("deleteMediaFile", { filename: newMedia });
  assert.equal(await call("retrieveMediaFile", { filename: newMedia }), false);
  await review("sync-current");
  assert.equal(await modal.locator(".af-row-same").count(), 3);
  assert.equal(await call("retrieveMediaFile", { filename: newMedia }), false);
  assert.match(await apply(), /补齐 1 个缺失附件/);
  await close();
  assert.equal(await call("retrieveMediaFile", { filename: newMedia }), secondPNG);
  assert.deepEqual((await current()).fields, afterImage.fields);
  pass(
    "Sync repaired a missing media file byte for byte without rewriting fields, preview made no repairs",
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
  await changePreview(false);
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
  const richFile = "波动光学.md";
  const richSource = await readFile(join("examples", richFile), "utf8");
  await page.evaluate(
    async ({ file, md }) => {
      await app.vault.create(file, md);
    },
    { file: richFile, md: richSource },
  );
  await open(richFile);
  const fileDeck = page.locator(".af-file-deck");
  async function showFileDeck(path) {
    await page.evaluate(async (path) => {
      const explorer = app.workspace.getLeavesOfType("file-explorer")[0];
      if (explorer) {
        await app.workspace.revealLeaf(explorer);
        await explorer.view.revealInFolder?.(app.vault.getFileByPath(path));
      }
    }, path);
    await page.locator(`.nav-file-title[data-path="${path}"]`).first().click({ button: "right" });
    await page.locator(".menu-item").filter({ hasText: "指定 Anki 牌组" }).first().click();
    await fileDeck.waitFor();
  }
  await showFileDeck(richFile);
  await chooseDeck(fileDeck);
  assert.equal(await fileDeck.locator("input").inputValue(), special);
  await fileDeck.screenshot({ path: join(artifacts, "file-deck.png") });
  await fileDeck.getByRole("button", { name: "保存", exact: true }).click();
  await fileDeck.waitFor({ state: "hidden" });
  assert.equal((await state()).settings.fileDecks[richFile], special);
  assert.equal(await readFile(join(vault, richFile), "utf8"), richSource);
  await open(richFile);
  assert((await review("preview-current")).includes("新卡 → " + special));
  await close();
  await page.locator('[aria-label="公式同步 · 当前文档"]').first().click();
  await until(
    async () =>
      (await call("findNotes", { query: "" })).length === 5 &&
      !(await page.evaluate(() => app.plugins.plugins["anki-formulas"].busy)),
    "Ribbon sync failed",
    25000,
  );
  const specialNotes = await info(await call("findNotes", { query: 'deck:"' + special + '"' }));
  assert.equal(specialNotes.length, 1);
  const rich = specialNotes[0];
  assert.deepEqual(rich.tags, [special]);
  const previousStyle = JSON.parse(await readFile("tests/v1.1.0-style.json", "utf8")).css;
  const originalText = await readFile(join(vault, richFile), "utf8");
  await putCss(previousStyle);
  const oldRichCard = (await call("cardsInfo", { cards: rich.cards }))[0];
  assert.match(await review("sync-current"), /有序列表和无序列表/);
  assert.equal(await modal.locator(".af-row-same").count(), 1);
  await close();
  assert.equal(await getCss(), previousStyle);
  await review("sync-current");
  assert.equal(await modal.locator(".af-apply").innerText(), "同步并更新外观");
  await apply();
  await close();
  assert.equal(await getCss(), stockStyle);
  assert.deepEqual((await call("modelTemplates", { modelName: name })).公式, stockCard);
  assert.equal(await readFile(join(vault, richFile), "utf8"), originalText);
  const richCard = (await call("cardsInfo", { cards: rich.cards }))[0];
  assert.deepEqual(richCard.fields, oldRichCard.fields);
  assert.equal(richCard.cardId, oldRichCard.cardId);
  assert.equal(richCard.answer.replace(stockStyle, previousStyle), oldRichCard.answer);
  await json(join(artifacts, "previous-card.json"), oldRichCard);
  pass(
    "Upgrading 1.1.0 adjusted only list styling after confirmation, preserving Markdown, fields and card ID",
  );
  assert.equal(richCard.deckName, special);
  assert.equal(richCard.fields.学科.value, "波动光学");
  assert.match(richCard.answer, /<details class="af-callout" data-callout="tip" open/);
  assert.match(richCard.answer, /<code class="language-python">/);
  await json(join(artifacts, "rich-card.json"), richCard);
  pass(
    "The right-click deck override and actual ribbon button created one card in the exact deck with the file topic",
  );
  assert(await call("guiDeckReview", { name: special }));
  await until(() => call("guiCurrentCard"));
  assert(await call("guiShowAnswer"));
  const richBack = await inspect("rich");
  assert.equal(richBack.callouts, 3);
  assert.deepEqual(richBack.folds, [true, false]);
  assert(
    richBack.blue && richBack.sectionSize < richBack.titleSize && richBack.sectionSize > richBack.bodySize,
  );
  assert(richBack.code && richBack.mark && richBack.strike && richBack.equations >= 2);
  assert.deepEqual(
    richBack.lists.map((x) => x.kind),
    ["ol", "ul"],
  );
  for (const list of richBack.lists) {
    assert(Math.abs(list.indent - 1.4 * richBack.bodySize) < 0.1);
    for (const gap of [list.before, list.after]) assert(Math.abs(gap - 0.65 * richBack.bodySize) < 0.1);
  }
  assert.deepEqual(
    richBack.nested.map((x) => x.marker),
    ["circle", "decimal", "square"],
  );
  for (const list of richBack.nested) assert(Math.abs(list.indent - 1.2 * richBack.bodySize) < 0.1);
  pass("Desktop reviewer measured spacing, indents and mixed markers through three list levels");
  assert.equal(new URL(richBack.search).searchParams.get("q"), richBack.title);
  await json(join(artifacts, "rich-review.json"), richBack);
  await call("guiDeckBrowser");
  pass(
    "The desktop Anki reviewer displayed blue headings, back search, three callout modes, highlight, strike and code",
  );
  const renamed = "新版波动光学.md";
  await page.evaluate(
    async ([from, to]) => app.fileManager.renameFile(app.vault.getFileByPath(from), to),
    [richFile, renamed],
  );
  await until(async () => (await state()).settings.fileDecks[renamed] === special);
  await showFileDeck(renamed);
  assert.equal(await fileDeck.locator("input").inputValue(), special);
  await fileDeck.getByRole("button", { name: "恢复默认" }).click();
  await fileDeck.getByRole("button", { name: "保存", exact: true }).click();
  await fileDeck.waitFor({ state: "hidden" });
  assert.deepEqual((await state()).settings.fileDecks, {});
  await open(renamed);
  await review("preview-current");
  await apply();
  await close();
  assert.equal((await call("cardsInfo", { cards: rich.cards }))[0].deckName, special);
  assert.equal((await call("findNotes", { query: "" })).length, 5);
  pass(
    "Renaming the document carried its override, and restoring automatic naming did not move existing cards",
  );
  const getRich = async () => (await info([rich.noteId]))[0];
  const getRichId = rich.fields.FormulaID.value;
  const linkedSource = await readFile(join(vault, renamed), "utf8");
  const beforeRecovery = await getRich();
  const setEditor = async (text) => {
    await page.evaluate(async (value) => {
      const view = app.workspace.activeLeaf.view;
      view.editor.setValue(value);
      await view.save();
    }, text);
  };
  await setEditor(richSource);
  await review("sync-current");
  assert.equal(await modal.locator(".af-row-protected").count(), 1);
  assert.equal(await modal.locator(".af-apply").count(), 0);
  assert((await modal.innerText()).includes(getRichId));
  const optIn = modal.locator(".af-approve input");
  assert.equal(await optIn.isChecked(), false);
  await screenshot("source-check");
  await optIn.click();
  assert.equal(await optIn.isChecked(), true);
  assert.equal(await modal.locator(".af-row-create").count(), 1);
  await optIn.click();
  assert.equal(await optIn.isChecked(), false);
  assert.equal(await modal.locator(".af-apply").count(), 0);
  await close();
  assert.equal((await call("findNotes", { query: "" })).length, 5);
  assert.equal(await readFile(join(vault, renamed), "utf8"), richSource);
  assert.deepEqual((await getRich()).fields, beforeRecovery.fields);
  pass("Restoring a backup without IDs forced a protected preview, with a reversible per-card choice");
  await setEditor(linkedSource);
  const duplicate = "公式/新副本.md";
  await page.evaluate(
    async ({ copy, md }) => {
      await app.vault.create(copy, md);
    },
    { copy: duplicate, md: linkedSource.replace("小角度", "副本改写") },
  );
  await open(duplicate);
  assert.match(await review("sync-current"), /重复 ID/);
  assert.equal(await modal.locator(".af-apply").count(), 0);
  await close();
  assert.deepEqual((await getRich()).fields, beforeRecovery.fields);
  const newFolder = "公式归档";
  await page.evaluate(async (folder) => {
    await app.fileManager.renameFile(app.vault.getAbstractFileByPath("公式"), folder);
  }, newFolder);
  const archived = "公式归档/归档/光学.md";
  await until(
    async () =>
      (await state()).settings.folder === newFolder &&
      (await state()).entries[note.fields.FormulaID.value].path === archived,
    "Folder association not migrated",
  );
  await open(newFolder + "/新副本.md");
  assert.match(await review("preview-folder"), /重复 ID/);
  await close();
  pass(
    "Renaming the selected folder moved associations and the duplicate guard checked sources outside that folder",
  );
  const sample =
    "### 列表里的代码\n$$a=b$$\n**笔记**\n1. ~~~md\n   ### 仅为示例\n   $$z$$\n   ~~~\n2. 说明\n   推导：这是正文。\n\n### 下一条\n$$u=v$$\n";
  await setEditor(sample.replace("   ~~~\n2.", "\n2."));
  assert.match(await review("sync-current"), /第 4 行的代码块缺少结束符/);
  assert.equal(await modal.locator(".af-apply").count(), 0);
  await screenshot("parse-warning");
  await close();
  await setEditor(sample);
  await review("preview-current");
  assert.equal(await modal.locator(".af-row-create").count(), 2);
  await apply();
  await close();
  const listNotes = await info(await call("findNotes", { query: "" }));
  assert.equal(listNotes.length, 7);
  assert(!listNotes.some((n) => n.fields.展示名.value === "仅为示例"));
  const listNote = listNotes.find((n) => n.fields.展示名.value === "列表里的代码");
  assert.match(listNote.fields.笔记.value, /### 仅为示例/);
  assert.match(listNote.fields.笔记.value, /推导：这是正文/);
  assert.equal(listNote.fields.推导.value, "");
  assert.equal(
    (await readFile(join(vault, newFolder, "新副本.md"), "utf8")).match(/<!-- anki-formula:/g)?.length,
    2,
  );
  pass(
    "An unfinished fence stopped the document, then a valid nested example and continuation produced only the two real cards",
  );
  // Fail the first save after the real Anki field update, leaving the prior
  // on-disk checkpoint intact. Only this temporary Obsidian instance is patched.
  const listId = listNote.fields.FormulaID.value;
  const originalBody = listNote.fields.笔记.value;
  const readList = async () => (await info([listNote.noteId]))[0];
  await changeText("推导：这是正文。", "推导：本地修改。");
  await page.evaluate((id) => {
    const instance = app.plugins.plugins["anki-formulas"];
    const save = instance.saveData.bind(instance);
    let armed = false;
    instance.saveData = async (snapshot) => {
      if (snapshot.entries[id]?.pending?.includes("笔记")) armed = true;
      else if (armed) {
        instance.saveData = save;
        throw new Error("测试写盘失败");
      }
      return save(snapshot);
    };
  }, listId);
  await command("sync-current");
  await page.locator(".notice").filter({ hasText: "测试写盘失败" }).first().waitFor();
  assert.deepEqual((await state()).entries[listId].pending, ["笔记"]);
  assert.match((await readList()).fields.笔记.value, /本地修改/);
  await call("updateNoteFields", { note: { id: listNote.noteId, fields: { 笔记: originalBody } } });
  await page.evaluate(async (id) => {
    await app.plugins.disablePlugin(id);
    if (app.plugins.plugins[id]) throw Error("Test plugin failed to unload");
    await app.plugins.enablePlugin(id);
  }, "anki-formulas");
  await page.waitForFunction(() => window.app.plugins.plugins["anki-formulas"]);
  assert.equal(await page.evaluate(() => app.plugins.plugins["anki-formulas"].state.settings.port), port);
  assert.equal(await page.evaluate(() => !!app.plugins.plugins["anki-formulas"].key), false);
  await changePreview(true);
  await changeText("$$a=b$$", "$$a=b+1$$");
  for (let i = 0; i < 2; i++) {
    assert.match(await review("sync-current"), /上次写入未完成核对/);
    assert.equal(await modal.locator(".af-row-update").count(), i === 0 ? 1 : 0);
    await apply();
    await close();
    const readback = await readList();
    assert.equal(readback.fields.笔记.value, originalBody);
    assert.match(readback.fields.公式.value, /a=b\+1/);
    assert.deepEqual((await state()).entries[listId].pending, ["笔记"]);
  }
  await changeText("推导：本地修改。", "推导：这是正文。");
  await runCurrent({ ".af-row-same": 2, ".af-conflict": 0 });
  assert.equal((await state()).entries[listId].pending, undefined);
  pass(
    "Injected a failed final save, reloaded the plugin, protected the manual Anki edit twice, synced a safe field and resolved the conflict",
  );
  assert.deepEqual(rendererErrors, []);
  const pluginSha256 = createHash("sha256")
    .update(await readFile(join(plugin, "main.js")))
    .digest("hex");
  await json(join(artifacts, "desktop.json"), {
    version,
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
