import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Anki } from "../src/anki";
import { back, css, front, modelParams } from "../src/card";
import { deckName, remapDecks, subjectFor } from "../src/decks";
import { defaults, initialState, loadState } from "../src/types";
import { Lab, path } from "./fakes";

const legacy: typeof modelParams = JSON.parse(await readFile("tests/v1-model.json", "utf8"));
const previousStyle: string = JSON.parse(await readFile("tests/v1.1.0-style.json", "utf8")).css;
async function oldCollection() {
  const t = new Lab();
  await t.sync();
  t.template = { ...legacy.cardTemplates[0]! };
  t.css = legacy.css;
  t.writes.length = 0;
  return t;
}

test("fresh settings are simple and old saved preferences and registries are retained", () => {
  const current = initialState();
  assert.deepEqual(
    [defaults.rootDeck, defaults.heading, defaults.previewFirst, defaults.folder],
    ["数理", 3, false, ""],
  );
  current.settings.fileDecks[path] = "单独复习";
  assert.deepEqual(defaults.fileDecks, {});
  const existing = loadState({
    version: 1,
    settings: { previewFirst: true, rootDeck: "原牌组", folder: "以往" },
    entries: {},
  });
  assert.equal(existing.settings.previewFirst, true);
  assert.equal(existing.settings.rootDeck, "原牌组");
  assert.deepEqual(existing.settings.fileDecks, {});
  for (const bad of [false, [], null, { name: 12 }, { [path]: "   " }]) {
    assert.throws(() => loadState({ ...existing, settings: { fileDecks: bad } }), /同步记录/);
  }
});

test("choosing a deck is read-only, de-duplicates results and rejects changed profiles", async () => {
  const t = new Lab();
  t.decks = ["数理::10", "数理::2", "数理::2"];
  const client = new Anki(t.call);
  assert.deepEqual(await client.listDecks(), { profile: "Test", decks: ["数理::2", "数理::10"] });
  assert(!t.requests.includes("findNotes") && !t.requests.includes("createDeck"));
  const expected = await client.identify();
  t.hook = (action) => {
    if (action === "deckNames") t.profile = "Changed";
  };
  await assert.rejects(client.listDecks(expected), /切换/);
  assert.deepEqual(t.writes, []);
});

test("exact deck overrides do not append a file name, and survive file or folder renames", () => {
  assert.equal(deckName(" 考研 :: 物理 "), "考研::物理");
  for (const s of ["", "A::", "::B", "A::::B", "A:B", "X\nY", 'A"<>']) assert.throws(() => deckName(s));
  assert.deepEqual(subjectFor(path, "考研::物理"), { subject: "光学", deck: "考研::物理::光学" });
  const decks = { [path]: "专题::强化", "公式2/光学.md": "其他" };
  assert.deepEqual(subjectFor(path, "数理", decks), { subject: "光学", deck: "专题::强化" });
  const folder = remapDecks(decks, "公式", "归档");
  assert.deepEqual(folder, { "归档/光学.md": "专题::强化", "公式2/光学.md": "其他" });
  const renamed = remapDecks(folder, "归档/光学.md", "归档/折射.md");
  assert.equal(renamed["归档/折射.md"], "专题::强化");
  assert.deepEqual(remapDecks(renamed, "归档/折射.md"), { "公式2/光学.md": "其他" });
  assert.equal(remapDecks(decks, "无关"), decks);
});

test("switching deck choice only affects new cards, preserving moved decks and manual tags", async () => {
  const t = new Lab();
  await t.sync();
  t.first.deckName = "已移动";
  t.first.tags.push("手写");
  t.state.settings.fileDecks[path] = "专项 复习::今天";
  t.edit("附注", "附注\n\n### 下一张\n$$z=x$$");
  const preview = await t.engine.preview([path]);
  assert.equal(preview.rows[1]!.local!.deck, "专项 复习::今天");
  assert.equal(preview.rows[1]!.local!.values.学科, "光学");
  await t.engine.apply(preview);
  assert.equal(t.first.deckName, "已移动");
  assert.deepEqual(t.first.tags, ["数理::光学", "手写"]);
  const another = [...t.notes.values()][1]!;
  assert.equal(another.deckName, "专项 复习::今天");
  assert.deepEqual(another.tags, ["专项_复习::今天"]);
  const stale = await t.engine.preview([path]);
  delete t.state.settings.fileDecks[path];
  await assert.rejects(t.engine.apply(stale), /设置已变化/);
  await t.sync();
  assert.equal(another.deckName, "专项 复习::今天");
});

test("both faces share a manual search, the original accent remains and section headings are blue", () => {
  assert.equal(front, legacy.cardTemplates[0]!.Front);
  for (const side of [front, back]) {
    assert.equal((side.match(/class="af-search"/g) ?? []).length, 1);
    assert(side.includes('href="{{搜索链接}}"'));
    assert(!/<script|onload|onclick|target=/i.test(side));
  }
  assert.match(css, /\.af h1:after/);
  assert.match(css, /\.af h3 [^{]*\{[^}]*color:var\(--af-blue\)/);
});

test("an original v1.0 card style upgrades only on confirmation and can rerun without further writes", async () => {
  const t = await oldCollection();
  t.first.deckName = "我的牌组";
  t.first.reviews = 27;
  t.first.fields.笔记 = "<p>手改</p>";
  const before = structuredClone(t.first);
  const plan = await t.engine.preview([path]);
  assert.equal(plan.appearance, "upgrade");
  assert.deepEqual(t.writes, []);
  await t.engine.apply(plan);
  assert.deepEqual(t.writes, ["updateModelTemplates", "updateModelStyling"]);
  assert.equal(t.css, css);
  assert.equal(t.template.Back, back);
  assert.deepEqual(t.first, before);
  assert.equal((await t.sync()).appearance, "current");
  assert.equal(t.writes.length, 2);
});

test("1.1.0 list layout upgrades only CSS and does not rewrite existing fields, reviews or source", async () => {
  const t = new Lab();
  t.edit("附注", "条件\n\n1. 第一步\n2. 第二步\n\n说明\n\n- 甲\n- 乙\n\n结论");
  await t.sync();
  t.css = previousStyle;
  t.first.reviews = 18;
  t.first.fields.推导 = "<p>Anki 中保存的推导</p>";
  const before = structuredClone(t.first);
  const source = await t.read(path);
  t.writes.length = 0;
  const plan = await t.engine.preview([path]);
  assert.equal(plan.appearance, "upgrade");
  assert.equal(t.css, previousStyle);
  assert.deepEqual(t.writes, []);
  await t.engine.apply(plan);
  assert.deepEqual(t.writes, ["updateModelStyling"]);
  assert.equal(t.css, css);
  assert.equal((await t.sync()).appearance, "current");
  assert.deepEqual(t.writes, ["updateModelStyling"]);
  assert.deepEqual(t.first, before);
  assert.equal(await t.read(path), source);
});

test("personalizing the 1.1.0 list indent keeps the entire stylesheet intact", async () => {
  const t = new Lab();
  await t.sync();
  t.css = previousStyle;
  t.writes.length = 0;
  const plan = await t.engine.preview([path]);
  const customized = previousStyle.replace("padding-left:1.8em", "padding-left:1.2em");
  assert.notEqual(customized, previousStyle);
  t.css = customized;
  await assert.rejects(t.engine.apply(plan), /样式已变化/);
  assert.equal((await t.sync()).appearance, "custom");
  assert.equal(t.css, customized);
  assert.deepEqual(t.writes, []);
});

test("user changes in either template or styling always stop model migration, including after preview", async () => {
  for (const key of ["css", "Front", "Back"] as const) {
    const t = await oldCollection();
    const plan = await t.engine.preview([path]);
    if (key === "css") t.css += " /* user */";
    else t.template[key] += "<!-- user -->";
    await assert.rejects(t.engine.apply(plan), /样式已变化/);
    assert.deepEqual(t.writes, []);
    t.edit("附注", "普通内容更新");
    assert.equal((await t.sync()).appearance, "custom");
    assert.deepEqual(t.writes, ["updateNoteFields"]);
    assert.equal(t.first.fields.笔记, "<p>普通内容更新</p>");
  }
});

test("interrupted migration resumes at the missing part, never rewriting an edited sheet", async () => {
  const t = await oldCollection();
  t.hook = (a) => {
    if (a === "updateModelStyling") throw new Error("故障");
  };
  await assert.rejects(t.sync(), /故障/);
  assert.deepEqual(t.writes, ["updateModelTemplates"]);
  t.hook = undefined;
  await t.sync();
  assert.deepEqual(t.writes, ["updateModelTemplates", "updateModelStyling"]);
  const edited = await oldCollection();
  edited.hook = (a) => {
    if (a === "updateModelTemplates") edited.css += " /* hand edited */";
  };
  await assert.rejects(edited.sync(), /样式已变动/);
  assert(edited.css.endsWith("/* hand edited */"));
  assert.equal((await edited.sync()).appearance, "custom");
  assert.deepEqual(edited.writes, ["updateModelTemplates"]);
});
