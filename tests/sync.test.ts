import test from "node:test";
import assert from "node:assert/strict";
import { Lab, fragment, path } from "./fakes";
import { totals } from "../src/sync";
import { hashField, initialState, loadState, type Field } from "../src/types";
import { parseDocument } from "../src/parser";
import { remapPaths } from "../src/decks";

test("preview is read-only; repeated sync doesn't modify the file or Anki", async () => {
  const t = new Lab();
  const plan = await t.engine.preview([path]);
  assert.equal(totals(plan).create, 1);
  assert.deepEqual(t.state, initialState());
  assert.equal(t.saved, undefined);
  assert.equal(t.changes, 0);
  assert.deepEqual(t.writes, []);
  await t.sync();
  const id = parseDocument(t.files.get(path)!).blocks[0]!.id!;
  assert.equal(id, t.first.fields.FormulaID);
  assert.equal(t.first.deckName, "数理::光学");
  assert.deepEqual(t.first.tags, ["数理::光学"]);
  assert.equal(t.first.cards.length, 1);
  assert.equal(t.changes, 1);
  t.writes = [];
  t.state = loadState(t.saved);
  assert.equal(totals(await t.sync()).same, 1);
  assert.equal(t.changes, 1);
  assert.deepEqual(t.writes, []);
  assert.equal(t.notes.size, 1);
});

test("renaming a title, moving or renaming a file preserves the card, history, custom deck and tags", async () => {
  const t = new Lab();
  await t.sync();
  const n = t.first,
    id = n.fields.FormulaID;
  n.deckName = "手动::重点";
  n.tags.push("期末", "个人::易错");
  n.reviews = 125;
  t.edit("折射定律", "折射 + Snell & θ");
  const dest = "archive/几何光学.md";
  t.files.set(dest, t.files.get(path)!);
  t.files.delete(path);
  remapPaths(t.state, path, dest);
  const plan = await t.sync();
  assert.equal(totals(plan).update, 1);
  assert.equal(n.fields.展示名, "折射 + Snell &amp; θ");
  assert.equal(new URL(n.fields.搜索链接).searchParams.get("q"), "折射 + Snell & θ");
  assert.equal(n.fields.学科, "几何光学");
  assert.deepEqual(Object.keys(t.patches[0]!), ["展示名", "学科", "搜索链接"]);
  assert.equal(t.notes.size, 1);
  assert.equal(n.fields.FormulaID, id);
  assert.equal(t.entry.path, dest);
  assert.equal(n.reviews, 125);
  assert.equal(n.deckName, "手动::重点");
  assert.deepEqual(n.tags, ["数理::光学", "期末", "个人::易错"]);
});

test("Anki-only edit is not adopted on reruns; conflicting fields stay blocked through independent updates", async () => {
  const t = new Lab();
  await t.sync();
  const base = t.entry.base.笔记;
  t.first.fields.笔记 = "<p>手改</p>";
  for (let i = 0; i < 3; i++) {
    const result = await t.sync();
    assert.equal(totals(result).keep, 1);
    assert.equal(t.entry.base.笔记, base);
    t.state = loadState(structuredClone(t.saved));
  }
  assert.equal(t.patches.length, 0);
  t.edit("附注", "本地版本");
  t.edit("x=1", "x=2");
  for (let i = 0; i < 4; i++) {
    const plan = await t.sync();
    assert.equal(totals(plan).conflict, 1);
    assert.equal(totals(plan).update, i === 0 ? 1 : 0);
    assert.equal(t.entry.base.笔记, base);
    assert.equal(t.first.fields.笔记, "<p>手改</p>");
    assert.match(t.first.fields.公式, /x=2/);
    t.state = loadState(structuredClone(t.saved));
  }
  assert.deepEqual(Object.keys(t.patches[0]!), ["公式"]);
  t.edit("本地版本", "手改");
  assert.equal(totals(await t.sync()).conflict, 0);
  assert.equal(t.entry.base.笔记, hashField("<p>手改</p>"));
  t.edit("手改", "合并后继续");
  await t.sync();
  assert.equal(t.first.fields.笔记, "<p>合并后继续</p>");
});

test("independent editing in every field leaves safe siblings eligible", async () => {
  for (const [field, from, to] of [
    ["展示名", "折射定律", "新标题"],
    ["公式", "x=1", "x=N"],
    ["推导", "变化前", "推导新版本"],
    ["笔记", "附注", "笔记新版本"],
  ] as [Field, string, string][]) {
    const t = new Lab();
    await t.sync();
    t.first.fields[field] = "手动";
    t.edit(from, to);
    t.edit(field === "笔记" ? "变化前" : "附注", "安全编辑");
    const result = await t.sync();
    assert.deepEqual(result.rows[0]!.merge.conflict, [field]);
    assert.equal(t.first.fields[field], "手动");
    assert.deepEqual(Object.keys(t.patches[0]!), [field === "笔记" ? "推导" : "笔记"]);
  }
});

test("conflict detected after preview also skips only the unsafe field", async () => {
  const t = new Lab();
  await t.sync();
  t.edit("变化前", "推导二");
  t.edit("附注", "笔记二");
  const engine = t.engine,
    preview = await engine.preview([path]);
  t.first.fields.推导 = "Anki 手改";
  const result = await engine.apply(preview);
  assert.deepEqual(result.rows[0]!.merge.conflict, ["推导"]);
  assert.deepEqual(t.patches, [{ 笔记: "<p>笔记二</p>" }]);
  assert.equal(t.first.fields.推导, "Anki 手改");
});

test("deleted card, replaced card, deleted note and removed source never trigger destructive writes", async () => {
  const t = new Lab();
  await t.sync();
  t.writes = [];
  const n = t.first;
  t.edit("x=1", "x=2");
  n.cards = [];
  assert.equal(totals(await t.sync()).error, 1);
  n.cards = [777];
  assert.equal(totals(await t.sync()).error, 1);
  t.notes.clear();
  for (let i = 0; i < 2; i++) assert.equal(totals(await t.sync()).protected, 1);
  t.state = initialState();
  assert.equal(totals(await t.sync()).protected, 1);
  t.files.clear();
  assert.equal((await t.sync()).rows.length, 0);
  assert.deepEqual(t.writes, []);
});

test("duplicate IDs in one file, sibling guard files or Anki are quarantined", async () => {
  const t = new Lab();
  await t.sync();
  const original = t.files.get(path)!;
  t.files.set("副本.md", original);
  t.writes = [];
  assert.equal(totals(await t.sync()).error, 2);
  assert.equal(totals(await t.sync([path], ["副本.md"])).error, 1);
  assert.equal(totals(await t.sync(["副本.md"])).error, 1);
  t.files.delete("副本.md");
  t.files.set(path, original + "\n" + original);
  assert.equal(totals(await t.sync()).error, 2);
  t.files.set(path, original);
  t.notes.set(3000, { ...structuredClone(t.first), id: 3000 });
  assert.equal(totals(await t.sync()).error, 1);
  assert.deepEqual(t.writes, []);
});

test("partial rejection retries only the missing note, with the same UUID", async () => {
  const t = new Lab();
  t.files.set(path, fragment + "\n" + fragment.replace("折射定律", "另一个") + "\n" + fragment);
  t.failAdd.add(2);
  const a = await t.sync();
  assert.equal(totals(a).error, 1);
  assert.equal(t.notes.size, 2);
  const ids = parseDocument(t.files.get(path)!)
    .ids.map((x) => x.id)
    .sort();
  assert.equal(new Set(ids).size, 3);
  t.state = loadState(t.saved);
  const b = await t.sync();
  assert.equal(totals(b).create, 1);
  assert.equal(totals(b).same, 2);
  assert.deepEqual([...t.notes.values()].map((x) => x.fields.FormulaID).sort(), ids);
  assert.equal(t.changes, 1);
});

test("lost add response is reconciled by identity, uncertain deletion remains protected", async () => {
  for (const deleted of [false, true]) {
    const t = new Lab();
    t.loseReceipt = true;
    assert.equal(totals(await t.sync()).error, 1);
    assert.equal(t.entry.phase, "sending");
    t.state = loadState(t.saved);
    if (deleted) t.notes.clear();
    const b = await t.sync();
    assert.equal(totals(b).protected, deleted ? 1 : 0);
    assert.equal(t.count, 1);
    if (!deleted) assert.equal(t.entry.phase, "linked");
  }
});

test("interrupted updates do not advance a baseline before successful readback", async () => {
  const t = new Lab();
  await t.sync();
  const base = t.entry.base.公式;
  t.edit("x=1", "x=9");
  t.failUpdate = true;
  assert.equal(totals(await t.sync()).error, 1);
  assert.equal(t.entry.base.公式, base);
  t.failUpdate = false;
  assert.equal(totals(await t.sync()).update, 1);
  assert.notEqual(t.entry.base.公式, base);
});

test("changed media bytes with the same path update only referencing fields, never overwrite remote media", async () => {
  const t = new Lab();
  t.edit("附注", "![[图.png|150]]");
  t.mediaFiles.set("图.png", new Uint8Array([1]));
  await t.sync();
  assert.equal(t.remoteMedia.size, 1);
  const first = t.first.fields.笔记;
  t.mediaFiles.set("图.png", new Uint8Array([1, 2]));
  const plan = await t.sync();
  assert.equal(totals(plan).update, 1);
  assert.equal(t.remoteMedia.size, 2);
  assert.notEqual(t.first.fields.笔记, first);
  assert.deepEqual(Object.keys(t.patches[0]!), ["笔记"]);
  t.edit("图.png", "新图.png");
  t.mediaFiles.set("新图.png", new Uint8Array([1, 2]));
  assert.equal(totals(await t.sync()).same, 1);
  t.first.fields.笔记 = "Anki 版本";
  t.mediaFiles.set("新图.png", new Uint8Array([3]));
  assert.equal(totals(await t.sync()).conflict, 1);
  assert.equal(t.remoteMedia.size, 2);
});

test("media upload failure before add and a corrupt same-name media are retryable and non-destructive", async () => {
  const t = new Lab();
  t.edit("附注", "![[图.png]]");
  t.mediaFiles.set("图.png", new Uint8Array([1]));
  t.failReadMedia = true;
  const a = await t.sync();
  assert.equal(totals(a).error, 1);
  assert.equal(t.count, 0);
  t.failReadMedia = false;
  const name = a.rows[0]!.local!.media.笔记![0]!.name;
  t.remoteMedia.set(name, "AQI=");
  assert.equal(totals(await t.sync()).error, 1);
  assert.equal(t.remoteMedia.get(name), "AQI=");
  assert.equal(t.count, 0);
  t.remoteMedia.delete(name);
  assert.equal(totals(await t.sync()).create, 1);
});

test("a newly converged field uploads its missing image after a manual merge", async () => {
  const t = new Lab();
  await t.sync();
  t.first.fields.笔记 = "<p>手动不同</p>";
  t.edit("附注", "![[补图.png]]");
  t.mediaFiles.set("补图.png", new Uint8Array([3, 4]));
  const conflict = await t.sync();
  assert.equal(totals(conflict).conflict, 1);
  assert.equal(t.remoteMedia.size, 0);
  t.first.fields.笔记 = conflict.rows[0]!.local!.values.笔记;
  t.writes = [];
  await t.sync();
  assert.equal(t.remoteMedia.size, 1);
  assert.deepEqual(t.writes, ["storeMediaFile"]);
  assert.equal(t.entry.base.笔记, hashField(t.first.fields.笔记));
});

test("wrong Anki profile, model drift, storage failure and changed source abort before mutation", async () => {
  for (const kind of ["profile", "model", "disk", "document", "settings"]) {
    const t = new Lab();
    const engine = t.engine,
      plan = await engine.preview([path]);
    if (kind === "profile") t.profile = "Other";
    if (kind === "model") {
      t.models = ["数理公式 · Obsidian v1"];
      t.fields.pop();
    }
    if (kind === "disk") t.badSave = true;
    if (kind === "document") t.edit("x=1", "x=3");
    if (kind === "settings") t.state.settings.port++;
    await assert.rejects(engine.apply(plan));
    assert.equal(t.writes.length, 0, kind);
    assert.equal(t.changes, 0, kind);
  }
});

test("if registry is lost or FormulaID changed, divergent content stays safe", async () => {
  const t = new Lab();
  await t.sync();
  t.writes = [];
  t.first.fields.笔记 = "手写";
  t.state = initialState();
  assert.equal(totals(await t.sync()).conflict, 1);
  assert.equal(t.first.fields.笔记, "手写");
  t.first.fields.FormulaID = "altered";
  assert.equal(totals(await t.sync()).error, 1);
  assert.equal(t.writes.length, 0);
});

test("81 unchanged entries are read in three bounded batches per pass with zero writes", async () => {
  const t = new Lab();
  t.files.set(
    path,
    Array.from({ length: 81 }, (_, i) => fragment.replace("折射定律", "定律 " + i)).join("\n"),
  );
  assert.equal(totals(await t.sync()).create, 81);
  t.requests = [];
  t.writes = [];
  t.badSave = true;
  assert.equal(totals(await t.sync()).same, 81);
  assert.equal(t.requests.filter((x) => x === "findNotes").length, 6);
  assert.equal(t.requests.filter((x) => x === "notesInfo").length, 6);
  assert.deepEqual(t.writes, []);
});

test("Anki profile switch during a write and document change during upload stop affected fields", async () => {
  const t = new Lab();
  await t.sync();
  t.writes = [];
  t.edit("附注", "![[图.png]]");
  t.mediaFiles.set("图.png", new Uint8Array([1]));
  t.hook = (a) => {
    if (a === "retrieveMediaFile") t.profile = "switched";
  };
  assert.equal(totals(await t.sync()).error, 1);
  assert.deepEqual(t.writes, []);
  t.profile = "Test";
  t.hook = (a) => {
    if (a === "storeMediaFile") t.edit("图.png", "改图.png");
  };
  assert.equal(totals(await t.sync()).error, 1);
  assert.deepEqual(t.writes, ["storeMediaFile"]);
  assert.equal(t.first.fields.笔记, "<p>附注</p>");
});
