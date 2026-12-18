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
  assert.deepEqual(
    cmd.sort(),
    [
      "insert-formula",
      "insert-concept",
      "insert-code",
      "preview-current",
      "sync-current",
      "preview-folder",
      "sync-folder",
      "preview-containing",
      "sync-containing",
    ]
      .map((id) => "anki-formulas:" + id)
      .sort(),
  );
  const version = await page.evaluate(
    () =>
      app.getVersion?.() ?? navigator.userAgent.match(/obsidian\/([\d.]+)/i)?.[1] ?? navigator.userAgent,
  );
  pass(`Obsidian ${version} loaded the bundled plugin and registered all nine commands`);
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
  async function changePreview(enabled, heading) {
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
    if (heading !== undefined)
      await form.locator(".af-advanced").getByRole("combobox").selectOption(String(heading));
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
  const ribbon = page.locator(".af-ribbon");
  async function chooseTemplate(name, capture = false) {
    await ribbon.click();
    const picker = page.locator(".menu").filter({ hasText: "选择模板" });
    await picker.waitFor();
    if (capture) await screenshot("template-menu");
    if (name) await picker.getByText(name, { exact: true }).click();
    else await page.keyboard.press("Escape");
    await picker.waitFor({ state: "hidden" });
  }
  async function ribbonMenu() {
    assert.equal(await ribbon.count(), 1);
    await ribbon.click({ button: "right" });
    const menu = page.locator(".menu").filter({ hasText: "检查当前文档差异" });
    await menu.waitFor();
    assert.equal(await page.locator(".menu:visible").count(), 1);
    return menu;
  }
  async function action(name, menu) {
    const opened = menu ?? (await ribbonMenu());
    await opened.locator(".menu-item").filter({ hasText: name }).click();
    await opened.waitFor({ state: "hidden" });
  }
  const waitPreview = async () => {
    await modal.locator(".modal-title").filter({ hasText: "同步预览" }).waitFor({ timeout: 22000 });
    return modal.innerText();
  };
  const review = async (name, viaMenu) => {
    if (viaMenu) await palette(viaMenu);
    else await command(name);
    return waitPreview();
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
  const lesson = "课堂/近代物理/光电效应.md";
  const exercise = "课堂/近代物理/习题/能量.md";
  const peer = "课堂/近代物理/波粒二象性.md";
  const sibling = "课堂/力学.md";
  const intro = "## 光子\n\n\n## 课后练习\n";
  await page.evaluate(
    async ({ lesson, intro }) => {
      await app.vault.createFolder("课堂/近代物理/习题");
      await app.vault.create(lesson, intro);
    },
    { lesson, intro },
  );
  await open(lesson);
  const editorState = () =>
    page.evaluate(() => {
      const editor = app.workspace.activeLeaf.view.editor;
      return {
        text: editor.getValue(),
        selected: editor.getSelection(),
        focused: editor.hasFocus(),
        from: editor.getCursor("from"),
        to: editor.getCursor("to"),
      };
    });
  const position = async (line, ch, endLine = line, endCh = ch) =>
    page.evaluate(
      ([line, ch, endLine, endCh]) => {
        const editor = app.workspace.activeLeaf.view.editor;
        editor.focus();
        editor.setSelection({ line, ch }, { line: endLine, ch: endCh });
      },
      [line, ch, endLine, endCh],
    );
  await position(2, 0);
  await chooseTemplate(null, true);
  assert.equal((await editorState()).text, intro);
  await chooseTemplate("公式");
  const inserted = await editorState();
  assert.equal(
    inserted.text,
    "## 光子\n\n### 公式名称\n\n$$\n\n$$\n\n**推导**\n\n\n**笔记**\n\n\n## 课后练习\n",
  );
  assert.equal(inserted.selected, "公式名称");
  assert.equal(inserted.focused, true);
  assert.deepEqual(inserted.from, { line: 2, ch: 4 });
  assert.deepEqual(inserted.to, { line: 2, ch: 8 });
  await page.mouse.move(140, 80);
  await screenshot("ribbon-template");
  await page.keyboard.insertText("光子能量");
  assert.equal((await editorState()).text, inserted.text.replace("公式名称", "光子能量"));
  await position(5, 0);
  await page.keyboard.insertText("E=h\\nu");
  await page.evaluate(() => app.workspace.activeLeaf.view.save());
  const lessonSource = await readFile(join(vault, lesson), "utf8");
  assert(lessonSource.includes("### 光子能量\n\n$$\nE=h\\nu\n$$"));
  assert.equal(await modal.count(), 0);
  assert.deepEqual(await call("findNotes", { query: "" }), []);
  pass(
    "Left-click offered templates, cancellation preserved the document and choosing formula selected only the title for immediate Chinese typing",
  );
  await position(0, 0, 2, 4);
  await ribbon.click();
  await page.locator(".notice").filter({ hasText: "请选择一行" }).first().waitFor();
  assert.equal((await editorState()).text, lessonSource);
  await position(2, 4, 2, 8);
  const lessonMenu = await ribbonMenu();
  assert.match(await lessonMenu.innerText(), /同步指定文件夹/);
  await screenshot("ribbon-menu");
  await action("指定 Anki 牌组", lessonMenu);
  await page.locator(".af-file-deck").waitFor();
  await page.keyboard.press("Escape");
  await page.locator(".af-file-deck").waitFor({ state: "hidden" });
  assert.equal((await editorState()).text, lessonSource);
  pass(
    "Multi-line selections were protected and the ribbon deck picker could be canceled without changing the note",
  );
  const scratch = "课堂/练习.md";
  await page.evaluate(
    (path) => app.vault.create(path, "引言\n光子动量\n\n## 下一章\n").then(() => {}),
    scratch,
  );
  await open(scratch);
  await changePreview(true, 4);
  assert.equal((await state()).settings.heading, 4);
  await position(1, 0, 1, 4);
  await chooseTemplate("公式");
  const titled = await editorState();
  assert.equal(titled.focused, true);
  assert.equal(titled.selected, "光子动量");
  assert.deepEqual(titled.from, { line: 2, ch: 5 });
  assert.deepEqual(titled.to, { line: 2, ch: 9 });
  assert(titled.text.startsWith("引言\n\n#### 光子动量\n\n$$\n\n$$"));
  await page.keyboard.insertText("光子动量公式");
  assert.equal((await editorState()).text, titled.text.replace("光子动量", "光子动量公式"));
  await position(0, 2);
  await chooseTemplate("公式");
  const repeated = await editorState();
  assert.equal(repeated.selected, "公式名称");
  assert.equal(repeated.focused, true);
  assert.deepEqual(repeated.from, { line: 2, ch: 5 });
  assert.equal(repeated.text.match(/^#### /gm)?.length, 2);
  assert(repeated.text.includes("#### 光子动量公式"));
  pass(
    "A fourth-level heading selected exactly the chosen text or placeholder and retained editor focus on repeated insertion",
  );
  await page.evaluate(async () => {
    const view = app.workspace.activeLeaf.view;
    view.editor.setSelections([
      { anchor: { line: 0, ch: 0 }, head: { line: 0, ch: 0 } },
      { anchor: { line: 2, ch: 5 }, head: { line: 2, ch: 5 } },
    ]);
    if (view.editor.listSelections().length !== 2) throw Error("Expected two cursors");
  });
  await ribbon.click();
  await page.locator(".notice").filter({ hasText: "请选择一行" }).first().waitFor();
  assert.equal((await editorState()).text, repeated.text);
  await page.evaluate(async () => {
    const leaf = app.workspace.activeLeaf;
    await leaf.view.save();
    const current = leaf.getViewState();
    await leaf.setViewState({ ...current, state: { ...current.state, mode: "preview" } });
  });
  await page.waitForFunction(() => app.workspace.activeLeaf.view.getMode() === "preview");
  await ribbon.click();
  await page.locator(".notice").filter({ hasText: "切换到编辑模式" }).first().waitFor();
  assert.equal(await readFile(join(vault, scratch), "utf8"), repeated.text);
  await action("检查当前文档差异");
  await waitPreview();
  assert.equal(await modal.locator(".af-row-error").count(), 2);
  await close();
  assert.equal(await readFile(join(vault, scratch), "utf8"), repeated.text);
  assert.equal((await call("findNotes", { query: "" })).length, 0);
  pass(
    "Multiple cursors and reading mode blocked insertion. Right-click preview remained available without writing either unfinished formula",
  );
  await page.evaluate(async () => {
    const leaf = app.workspace.activeLeaf;
    const current = leaf.getViewState();
    await leaf.setViewState({ ...current, state: { ...current.state, mode: "source" } });
  });
  await changePreview(false, 3);
  await open(file);
  const sameFolderMenu = await ribbonMenu();
  assert.equal(await sameFolderMenu.getByText("同步指定文件夹", { exact: true }).count(), 0);
  assert.equal(await sameFolderMenu.getByText("同步所在文件夹", { exact: true }).count(), 1);
  await page.keyboard.press("Escape");
  await sameFolderMenu.waitFor({ state: "hidden" });
  assert.equal(await source(), original);
  pass("A right-click opened a single menu without inserting text and merged identical folder targets");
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
    assert.equal(rendered.topic, face === "rich" ? "波动光学" : face === "code" ? "Python" : "光学");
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
  await action("检查当前文档差异");
  assert((await waitPreview()).includes("新卡 → " + special));
  await close();
  await action("检查所在文件夹差异");
  assert.match(await waitPreview(), /库根目录（仅本层）/);
  await modal.locator(".af-file-list > summary").click();
  const rootFiles = await modal.locator(".af-file-list > div > div").allInnerTexts();
  assert(rootFiles.includes(richFile) && rootFiles.every((p) => !p.includes("/")));
  await close();
  assert.equal((await call("findNotes", { query: "" })).length, 4);
  assert.equal(await readFile(join(vault, richFile), "utf8"), richSource);
  pass(
    "Ribbon previews honored the current deck and the root-only boundary without editing Markdown or Anki",
  );
  await action("同步当前文档");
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
    "Upgrading 1.1.0 adjusted list and code styling after confirmation, preserving Markdown, fields and card ID",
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
  await page.evaluate(
    async ({ peer, exercise, sibling }) => {
      await app.vault.create(peer, "### 德布罗意波长\n$$\\lambda=h/p$$\n");
      await app.vault.create(
        exercise,
        "### 逸出功\n$$W=h\\nu_0$$\n**推导**\n  \n**笔记**\n%%仅在笔记里保留%%\n",
      );
      await app.vault.create(sibling, "### 牛顿第二定律\n$$F=ma$$\n");
    },
    { peer, exercise, sibling },
  );
  await open(lesson);
  const beforeFolder = await state();
  const expectedFiles = [lesson, peer, exercise].sort();
  await action("检查所在文件夹差异");
  assert.match(await waitPreview(), /课堂\/近代物理（含子文件夹）/);
  await modal.locator(".af-file-list > summary").click();
  assert.deepEqual(await modal.locator(".af-file-list > div > div").allInnerTexts(), expectedFiles);
  assert.equal(await modal.locator(".af-row-create").count(), 3);
  await screenshot("folder-preview");
  await close();
  assert.equal(await readFile(join(vault, lesson), "utf8"), lessonSource);
  assert.deepEqual(await state(), beforeFolder);
  assert.equal((await call("findNotes", { query: "" })).length, 7);
  await changePreview(false);
  await action("同步所在文件夹");
  await waitPreview();
  await apply();
  await close();
  assert.equal((await state()).settings.folder, newFolder);
  assert.equal(await readFile(join(vault, sibling), "utf8"), "### 牛顿第二定律\n$$F=ma$$\n");
  for (const path of expectedFiles)
    assert.equal((await readFile(join(vault, path), "utf8")).match(/<!-- anki-formula:/g)?.length, 1);
  const afterFolder = await info(await call("findNotes", { query: "" }));
  assert.equal(afterFolder.length, 10);
  pass(
    "The containing folder preview listed the exact three paths. Sync outside the configured folder required review and skipped siblings without changing settings",
  );
  const additions = afterFolder.filter((n) =>
    ["光子能量", "逸出功", "德布罗意波长"].includes(n.fields.展示名.value),
  );
  assert.equal(additions.length, 3);
  for (const n of additions) {
    assert.equal(n.fields.推导.value, "");
    assert.equal(n.fields.笔记.value, "");
    const answer = (await call("cardsInfo", { cards: n.cards }))[0].answer;
    assert.match(answer, /<main class="af af-back"/);
    assert.doesNotMatch(answer, /<h3>|<section\b/);
  }
  pass(
    "Anki rendered no section or heading for blank, comment-only and omitted derivation and notes fields",
  );
  await review("preview-containing");
  assert.equal(await modal.locator(".af-row-same").count(), 3);
  await close();
  await changeText("**笔记**", "**笔记**\n**推导**过程见教材。");
  await action("检查当前文档差异");
  await waitPreview();
  const updated = modal.locator(".af-row-update");
  assert.equal(await updated.count(), 1);
  await updated.locator("summary").first().click();
  assert.deepEqual(await updated.locator(".af-diff > summary").allInnerTexts(), ["笔记 · 查看两端内容"]);
  await close();
  const lessonNote = additions.find((n) => n.fields.展示名.value === "光子能量");
  const getLesson = async () => (await info([lessonNote.noteId]))[0];
  assert.equal((await getLesson()).fields.笔记.value, "");
  await action("同步当前文档");
  await until(
    async () =>
      (await getLesson()).fields.笔记.value.includes("过程见教材") &&
      !(await page.evaluate(() => app.plugins.plugins["anki-formulas"].busy)),
    "Ribbon edit did not sync",
    16000,
  );
  assert.equal((await getLesson()).fields.推导.value, "");
  const lessonAnswer = (await call("cardsInfo", { cards: lessonNote.cards }))[0].answer;
  assert.match(lessonAnswer, /<h3>笔记<\/h3>/);
  assert.match(lessonAnswer, /<strong>推导<\/strong>过程见教材/);
  assert.doesNotMatch(lessonAnswer, /<h3>推导<\/h3>/);
  await changeText("**笔记**\n**推导**过程见教材。", "**笔记**旧版同行写法");
  await action("同步当前文档");
  assert.match(await waitPreview(), /第 \d+ 行「笔记」.*没有冒号/);
  assert.equal(await modal.locator(".af-row-protected").count(), 1);
  assert.equal(await modal.locator(".af-apply").count(), 0);
  await close();
  assert.equal((await call("cardsInfo", { cards: lessonNote.cards }))[0].answer, lessonAnswer);
  await changeText("**笔记**旧版同行写法", "**笔记**：**推导**过程见教材。");
  await action("检查当前文档差异");
  await waitPreview();
  assert.equal(await modal.locator(".af-row-same").count(), 1);
  await close();
  pass(
    "Ambiguous old inline syntax blocked a destructive one-click change, identified the line and recovered when given an explicit colon",
  );
  await changeText("**推导**过程见教材。", "");
  await command("sync-containing");
  await waitPreview();
  await apply();
  await close();
  assert.equal((await getLesson()).fields.笔记.value, "");
  assert.doesNotMatch((await call("cardsInfo", { cards: lessonNote.cards }))[0].answer, /<section\b/);
  assert.equal((await call("findNotes", { query: "" })).length, 10);
  pass(
    "A sentence starting in bold stayed in notes through diff and sync. Clearing that text hid its entire section on the same Anki card",
  );
  await action("检查所在文件夹差异");
  await waitPreview();
  const snapshot = await state();
  await page.evaluate(async () => {
    await app.vault.create("课堂/近代物理/新文档.md", "### 另一个章节\n$$a=b$$\n");
  });
  await modal.locator(".af-apply").click();
  await page.locator(".notice").filter({ hasText: "文件夹清单已变化" }).first().waitFor();
  assert.deepEqual(await state(), snapshot);
  assert.equal((await call("findNotes", { query: "" })).length, 10);
  pass(
    "Adding a file between folder preview and approval invalidated the snapshot without committing any new writes",
  );
  // Use the same ribbon and real editor for all three types, then inspect
  // actual Anki notes, rendered answers and the update of one example.
  const pyPath = "编程/python.md",
    matPath = "编程/MATLAB.md";
  await page.evaluate(
    async ([py, mat]) => {
      await app.vault.createFolder("编程");
      await app.vault.create(py, "");
      await app.vault.create(mat, "");
    },
    [pyPath, matPath],
  );
  await open(pyPath);
  await position(0, 0);
  await chooseTemplate("代码");
  const pyTemplate = await editorState();
  assert.equal(pyTemplate.selected, "函数或命令名称");
  assert.equal(pyTemplate.focused, true);
  assert.match(pyTemplate.text, /\*\*示例\*\*\n\n```python\n\n```/);
  assert.doesNotMatch(pyTemplate.text, /推导|\$\$/);
  await page.keyboard.insertText("enumerate");
  await page.evaluate(() => app.workspace.activeLeaf.view.save());
  await action("检查当前文档差异");
  assert.match(await waitPreview(), /请填写用法或示例/);
  assert.equal(await modal.locator(".af-apply").count(), 0);
  await close();
  const pythonSource = await readFile("examples/python.md", "utf8");
  const [codeSource] = pythonSource.split("\n### 迭代器");
  await setEditor(codeSource);
  await position(codeSource.split("\n").length - 1, 0);
  await chooseTemplate("知识点");
  const conceptTemplate = await editorState();
  assert.equal(conceptTemplate.selected, "知识点名称");
  assert.equal(conceptTemplate.focused, true);
  assert.match(conceptTemplate.text, /\*\*要点\*\*[\s\S]*\*\*说明\*\*/);
  await page.keyboard.insertText("迭代器和列表有什么区别？");
  assert((await editorState()).text.includes("### 迭代器和列表有什么区别？"));
  await setEditor(
    pythonSource +
      "\n\n" +
      pyTemplate.text
        .replace("函数或命令名称", "len")
        .replace("**用法**：", "**用法**：`len(items)` 返回元素数。"),
  );
  await action("同步当前文档");
  assert.match(await waitPreview(), /首次创建.*代码.*知识点/);
  assert.equal(await modal.locator(".af-row-create").count(), 3);
  assert(!(await call("modelNames")).includes("代码 · Obsidian v1"));
  await modal.locator(".af-row-create > summary").first().click();
  assert.match(await modal.innerText(), /示例/);
  assert.doesNotMatch(await modal.innerText(), /推导/);
  await screenshot("code-preview");
  await apply();
  await close();
  pass(
    "The template picker inserted python fences and knowledge sections, focused both titles, rejected a blank card and previewed before creating two new models",
  );
  await open(matPath);
  await position(0, 0);
  await chooseTemplate("代码");
  const matTemplate = await editorState();
  assert.match(matTemplate.text, /```matlab\n\n```/);
  assert.equal(matTemplate.selected, "函数或命令名称");
  await page.keyboard.insertText("mean");
  await setEditor(await readFile("examples/MATLAB.md", "utf8"));
  await action("同步所在文件夹");
  await waitPreview();
  assert.equal(await modal.locator(".af-row-create").count(), 2);
  assert.equal(await modal.locator(".af-row-same").count(), 3);
  await apply();
  await close();
  const mixed = await info(await call("findNotes", { query: "" }));
  assert.equal(mixed.length, 15);
  const named = (title) => mixed.find((n) => n.fields.展示名.value === title);
  const answerFor = async (n) => (await call("cardsInfo", { cards: n.cards }))[0];
  const pyNote = named("enumerate");
  const matNote = named("mean");
  const kNote = named("迭代器和列表有什么区别？");
  const pyCard = await answerFor(pyNote),
    matCard = await answerFor(matNote),
    kCard = await answerFor(kNote);
  for (const [n, c, topic] of [
    [pyNote, pyCard, "python"],
    [matNote, matCard, "MATLAB"],
  ]) {
    assert.equal(n.modelName, "代码 · Obsidian v1");
    assert.equal(c.deckName, "数理::" + topic);
    assert.equal(n.cards.length, 1);
    assert(!("推导" in n.fields));
    assert.match(c.answer, /<h3>示例<\/h3>/);
    assert.match(n.fields.示例.value, /hljs-comment/);
    assert.match(n.fields.示例.value, /hljs-number/);
    assert.match(n.fields.示例.value, /hljs-built_in/);
    assert.doesNotMatch(c.answer, /<h3>推导|<script/);
  }
  assert.equal(named("len").fields.示例.value, "");
  assert.doesNotMatch((await answerFor(named("len"))).answer, /<h3>示例|<pre>|<h3>笔记/);
  assert.equal(kNote.modelName, "知识点 · Obsidian v1");
  assert.match(kCard.answer, /<h3>要点<\/h3>/);
  assert.match(kCard.answer, /<h3>说明<\/h3>/);
  assert.doesNotMatch(kCard.answer, /<h3>推导|<h3>笔记/);
  assert.equal(named("算术平均值").modelName, name);
  await json(join(artifacts, "templates.json"), { python: pyCard, matlab: matCard, concept: kCard });
  pass(
    "MATLAB and Python received distinct syntax tokens, blank code stayed hidden and five mixed cards shared their file decks with the correct native Anki fields",
  );
  await action("检查所在文件夹差异");
  await waitPreview();
  assert.equal(await modal.locator(".af-row-same").count(), 5);
  await close();
  await changeText("每一列的均值", "按列计算");
  await changeText("沿第一维", "沿第一个维度");
  await call("updateNoteFields", { note: { id: matNote.noteId, fields: { 示例: "<pre>手工示例</pre>" } } });
  for (let i = 0; i < 2; i++) {
    await action("同步当前文档");
    assert.match(await waitPreview(), /跳过 · 示例/);
    assert.doesNotMatch(await modal.innerText(), /跳过 · 推导/);
    if (!i) assert.match(await modal.innerText(), /安全更新 · 用法/);
    await apply();
    await close();
    const same = (await info([matNote.noteId]))[0];
    assert.equal(same.fields.示例.value, "<pre>手工示例</pre>");
    assert.match(same.fields.用法.value, /第一个维度/);
    assert.deepEqual(same.cards, matNote.cards);
  }
  assert.equal((await call("findNotes", { query: "" })).length, 15);
  pass(
    "Re-running a mixed folder kept all five IDs. An Anki conflict in 示例 survived two syncs while 用法 updated independently",
  );
  const privateProse = "原有正文不应进入卡片。";
  const detached = "课堂/Python.md";
  await page.evaluate(
    async ([path, body]) => {
      await app.vault.create(path, body);
    },
    [detached, privateProse],
  );
  await open(detached);
  await position(0, 0);
  await chooseTemplate("代码");
  await page.keyboard.insertText("输出字符串");
  const literalCode = "print('[sound:clip.mp3]', 7)  # 仅为文字";
  await changeText("```python\n\n```", "```python\n" + literalCode + "\n```");
  assert((await editorState()).text.endsWith("<!-- anki-end -->\n\n" + privateProse));
  await action("检查当前文档差异");
  await waitPreview();
  assert.equal(await modal.locator(".af-row-create").count(), 1);
  await apply();
  await close();
  const isolatedNote = (await info(await call("findNotes", { query: "" }))).find(
    (n) => n.fields.展示名.value === "输出字符串",
  );
  assert.equal(isolatedNote.fields.笔记.value, "");
  assert.equal(isolatedNote.fields.用法.value, "");
  assert(!JSON.stringify(isolatedNote).includes(privateProse));
  assert((await readFile(join(vault, detached), "utf8")).endsWith(privateProse));
  const syntaxDeck = "隔离验收::展示代码";
  await call("createDeck", { deck: syntaxDeck });
  await call("changeDeck", { cards: isolatedNote.cards, deck: syntaxDeck });
  assert(await call("guiDeckReview", { name: syntaxDeck }));
  await until(() => call("guiCurrentCard"));
  assert(await call("guiShowAnswer"));
  const codeBack = await inspect("code");
  assert.equal(codeBack.sections, 1);
  assert.equal(codeBack.literal.trim(), literalCode);
  assert.equal(codeBack.playback, false);
  assert(new Set(codeBack.syntax.map((token) => token.color)).size >= 4);
  await json(join(artifacts, "code-review.json"), codeBack);
  await call("guiDeckBrowser");
  pass(
    "Anki desktop displayed an example-only card in four syntax colors, kept sound syntax literal and excluded the original prose following the cursor",
  );
  const linkedText = (await editorState()).text;
  const exampleLine = linkedText.split("\n").findIndex((s) => s === "**示例**");
  assert(exampleLine > 1);
  const draft = privateProse + "\n\n## 其他章节\n~~~python\nx=42";
  await changeText(privateProse, draft);
  await position(exampleLine - 1, 0);
  await chooseTemplate("知识点");
  await page
    .locator(".notice")
    .filter({ hasText: /未插入模板。第 \d+ 行的代码块缺少结束符/ })
    .first()
    .waitFor();
  assert.equal((await editorState()).text, linkedText.replace(privateProse, draft));
  await changeText(draft, privateProse);
  pass(
    "An unfinished code fence in a different section did not bypass insertion protection for linked cards",
  );
  await position(exampleLine - 1, 0);
  await chooseTemplate("知识点");
  await page.locator(".notice").filter({ hasText: "截断已同步的卡片" }).first().waitFor();
  assert.equal((await editorState()).text, linkedText);
  await position(0, 0);
  await chooseTemplate("公式");
  assert((await editorState()).text.endsWith(linkedText));
  assert.equal((await editorState()).selected, "公式名称");
  pass(
    "Inserting inside an existing linked card was blocked without modifying it, while insertion before its title remained available",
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
