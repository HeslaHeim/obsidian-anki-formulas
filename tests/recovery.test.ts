import test from "node:test";
import assert from "node:assert/strict";
import { Lab, fragment, path } from "./fakes";
import { loadState, type State } from "../src/types";
import { confirmSource, totals } from "../src/sync";
import { remapPaths } from "../src/decks";
import { Rejected } from "../src/anki";
import { parseDocument } from "../src/parser";

function restart(t: Lab) {
  t.state = loadState(structuredClone(t.saved));
}

function failSave(t: Lab, when: (s: State) => boolean) {
  const save = t.save.bind(t);
  let failed = false;
  t.save = async (s) => {
    if (!failed && when(s)) {
      failed = true;
      throw new Error("disk full");
    }
    await save(s);
  };
}

test("a failed final save cannot silently lose the baseline on retry and restart", async () => {
  const t = new Lab();
  await t.sync();
  const initial = t.first.fields.笔记;
  t.edit("附注", "改写");
  failSave(t, () => t.patches.length > 0);
  await assert.rejects(t.sync(), /无法保存/);
  assert.equal(t.first.fields.笔记, "<p>改写</p>");
  assert.equal(totals(await t.sync()).same, 1);
  assert.deepEqual(t.saved, t.state);
  t.first.fields.笔记 = initial;
  restart(t);
  assert.equal(totals(await t.sync()).keep, 1);
  assert.equal(t.first.fields.笔记, initial);
  assert.equal(t.patches.length, 1);
});

test("restarting immediately after a failed update checkpoint protects uncertain fields only", async () => {
  const t = new Lab();
  await t.sync();
  const old = t.first.fields.笔记;
  t.edit("附注", "新内容");
  failSave(t, () => t.patches.length > 0);
  await assert.rejects(t.sync(), /无法保存/);
  restart(t);
  t.first.fields.笔记 = old;
  t.edit("x=1", "x=8");
  for (let i = 0; i < 2; i++) {
    const row = (await t.sync()).rows[0]!;
    assert.deepEqual(row.merge.conflict, ["笔记"]);
    assert.equal(t.first.fields.笔记, old);
    assert.match(t.first.fields.公式, /x=8/);
    restart(t);
  }
  t.first.fields.笔记 = "<p>新内容</p>";
  assert.equal(totals(await t.sync()).conflict, 0);
  t.edit("新内容", "最终版");
  assert.equal(totals(await t.sync()).update, 1);
  assert.equal(t.first.fields.笔记, "<p>最终版</p>");
});

test("a failed save before a request cannot leave the in-memory insert stuck in sending", async () => {
  const t = new Lab();
  failSave(t, (s) => Object.values(s.entries).some((e) => e.phase === "sending"));
  await assert.rejects(t.sync(), /无法保存/);
  assert.equal(t.count, 0);
  assert.deepEqual(t.state, t.saved);
  assert.equal(totals(await t.sync()).create, 1);
  assert.equal(t.count, 1);
});

test("failed insert profile checks were never dispatched and can be retried after restart", async () => {
  for (const action of ["getActiveProfile", "getMediaDirPath"]) {
    const t = new Lab();
    t.hook = (a) => {
      if (a === action && Object.values(t.saved?.entries ?? {}).some((e) => e.phase === "sending"))
        throw new Error("temporarily unavailable");
    };
    assert.equal(totals(await t.sync()).error, 1);
    assert(!t.requests.includes("addNote"));
    t.hook = undefined;
    restart(t);
    const id = parseDocument(t.files.get(path)!).ids[0]!.id;
    assert.equal(totals(await t.sync()).create, 1);
    assert.equal(t.first.fields.FormulaID, id);
    assert.equal(t.count, 1);
  }
});

test("an edit during the last profile check is compared again, preserving safe siblings", async () => {
  const t = new Lab();
  await t.sync();
  t.edit("附注", "本地笔记");
  t.edit("变化前", "独立更新");
  let injected = false;
  t.hook = (a) => {
    if (a === "getMediaDirPath" && !injected && t.requests.at(-3) === "notesInfo") {
      injected = true;
      t.first.fields.笔记 = "<p>Anki 手改</p>";
    }
  };
  const res = await t.sync();
  assert(injected);
  assert.deepEqual(t.patches, [{ 推导: "<p>独立更新</p>" }]);
  assert.equal(totals(res).conflict, 1);
  restart(t);
  assert.equal(totals(await t.sync()).conflict, 1);
  assert.equal(t.first.fields.笔记, "<p>Anki 手改</p>");
  const update = t.requests.indexOf("updateNoteFields");
  assert.equal(t.requests[update - 1], "notesInfo");
});

test("list code, indented continuations and nested headings cannot create cards or split fields", async () => {
  const t = new Lab();
  const snippet = [
    "1. ~~~md",
    "   ### 示例",
    "   $$z$$",
    "   ~~~",
    "2. 结束",
    "   推导：这是列表正文",
    "   公式：$z$",
    "   - ### 列表标题",
    "     $$w$$",
  ].join("\n");
  t.edit("附注", snippet + "\n\n### 第二张\n$$y=2$$");
  const plan = await t.sync();
  assert.deepEqual(
    plan.rows.map((r) => r.title),
    ["折射定律", "第二张"],
  );
  assert.equal(totals(plan).error, 0);
  assert(t.files.get(path)!.includes(snippet));
  assert.match(t.first.fields.笔记, /### 示例/);
  assert.match(t.first.fields.笔记, /推导：这是列表正文/);
  assert.equal(t.first.fields.推导, "<p>变化前</p>");
  assert.equal(totals(await t.sync()).same, 2);
});

test("an unfinished fence or comment quarantines that document, without blocking other valid files", async () => {
  for (const delimiter of ["~~~text", "```ts", "%%", "<!--", "> ```js", "$$", "\\["]) {
    const t = new Lab();
    t.files.set(path, fragment + "\n### 第二张\n$$y=2$$\n**笔记**\n绝不能误传");
    await t.sync();
    const before = structuredClone(t.notes);
    t.edit("附注", delimiter + "\n内容");
    const changed = t.files.get(path)!;
    t.files.set("力学.md", fragment.replace("折射定律", "力学题"));
    const p = await t.sync();
    assert.equal(totals(p).error, 1, delimiter);
    assert.match(p.rows.find((r) => r.status === "error")!.message!, /第 \d+ 行/);
    assert.equal(totals(p).create, 1);
    assert.equal(t.files.get(path), changed);
    for (const [id, n] of before) assert.deepEqual(t.notes.get(id), n, delimiter);
  }
});

test("restoring a pre-ID backup never silently duplicates a linked note", async () => {
  const t = new Lab();
  await t.sync();
  t.files.set(path, fragment);
  const p = await t.sync();
  assert.equal(totals(p).protected, 1);
  assert.equal(t.notes.size, 1);
  assert.equal(t.files.get(path), fragment);
  assert.match(p.rows[0]!.message!, /ID/);
});

test("if the original path vanished, an unseen copy cannot change the original automatically", async () => {
  const t = new Lab();
  await t.sync();
  const original = structuredClone(t.first);
  t.files.set("归档/光学.md", t.files.get(path)!);
  t.files.delete(path);
  const copy = "公式/副本.md";
  t.files.set(copy, t.files.get("归档/光学.md")!.replace("附注", "副本改动"));
  const p = await t.sync([copy]);
  assert.equal(totals(p).protected, 1);
  assert.deepEqual(t.first, original);
});

test("a missing remote image is restored once without touching matching note fields", async () => {
  const t = new Lab();
  t.edit("附注", "![[图.png]]");
  t.mediaFiles.set("图.png", new Uint8Array([8, 9]));
  await t.sync();
  const [key] = t.remoteMedia.keys();
  const snapshot = structuredClone(t.first);
  const bytes = t.remoteMedia.get(key!)!;
  t.remoteMedia.clear();
  t.writes = [];
  const preview = await t.engine.preview([path]);
  assert.deepEqual(t.writes, []);
  assert.equal(preview.rows[0]!.status, "same");
  await t.sync();
  assert.equal(t.remoteMedia.get(key!), bytes);
  assert.deepEqual(t.writes, ["storeMediaFile"]);
  assert.deepEqual(t.first, snapshot);
  await t.sync();
  assert.deepEqual(t.writes, ["storeMediaFile"]);
});

test("40 references share one binary read per pass and preview never retains the bytes", async () => {
  const t = new Lab();
  t.files.set(
    path,
    Array.from({ length: 40 }, (_, i) =>
      fragment.replace("折射定律", "光学" + i).replace("附注", "![[图.png]]"),
    ).join("\n"),
  );
  let reads = 0,
    saves = 0;
  const save = t.save.bind(t);
  t.save = async (s) => {
    saves++;
    await save(s);
  };
  t.media = async () => {
    reads++;
    return new Uint8Array(512 * 1024);
  };
  const engine = t.engine;
  const p = await engine.preview([path]);
  assert.equal(reads, 1);
  for (const r of p.rows) assert.equal(r.local!.media.笔记![0]!.data, undefined);
  await engine.apply(p);
  assert.equal(reads, 2);
  assert.equal(t.remoteMedia.size, 1);
  assert.equal(t.notes.size, 40);
  assert(saves <= 81);
  assert.equal(t.writes.filter((a) => a === "storeMediaFile").length, 1);
  t.requests = [];
  assert.equal(totals(await t.sync()).same, 40);
  assert.equal(reads, 3);
  assert(t.requests.filter((a) => a === "retrieveMediaFile").length <= 1);
});

test("a missing ID only holds back the matching item, explicit creation leaves the old card alone", async () => {
  const t = new Lab();
  await t.sync();
  const old = structuredClone(t.first);
  const restored = fragment.replace("折射定律", "已改标题");
  t.files.set(path, restored + "\n### 新公式\n$$x=42$$\n");
  const first = await t.sync();
  assert.equal(totals(first).protected, 1);
  assert.equal(totals(first).create, 1);
  assert(t.files.get(path)!.startsWith(restored));
  assert.equal(t.notes.size, 2);
  const engine = t.engine;
  const p = await engine.preview([path]);
  const held = p.rows[0]!;
  assert.deepEqual(held.confirmation?.ids, [old.fields.FormulaID]);
  confirmSource(held, true);
  assert.equal(totals(p).create, 1);
  confirmSource(held, false);
  assert.equal(totals(p).protected, 1);
  confirmSource(held, true);
  await engine.apply(p);
  assert.deepEqual(t.first, old);
  assert.equal(t.notes.size, 3);
  assert.equal(totals(await t.sync()).same, 2);
});

test("a copy in another file cannot hide a lost ID in the original document", async () => {
  const t = new Lab();
  await t.sync();
  const old = structuredClone(t.first);
  t.files.set("归档/有 ID.md", t.files.get(path)!);
  t.files.set(path, fragment.replace("x=1", "x=2"));
  assert.equal(totals(await t.sync()).protected, 2);
  assert.equal(t.notes.size, 1);
  assert.deepEqual(t.first, old);
});

test("explicit confirmation reuses a moved original, never a duplicate or a deleted card", async () => {
  const t = new Lab();
  await t.sync();
  const original = t.first;
  const copy = "目录/新文件.md";
  t.files.set(copy, t.files.get(path)!.replace("附注", "改过的笔记"));
  const dup = await t.engine.preview([copy]);
  confirmSource(dup.rows[0]!, true);
  assert.equal(totals(dup).error, 1);
  t.files.delete(path);
  const engine = t.engine;
  const plan = await engine.preview([copy]);
  assert.equal(totals(plan).protected, 1);
  const row = plan.rows[0]!;
  confirmSource(row, true);
  assert.equal(totals(plan).update, 1);
  await engine.apply(plan);
  assert.equal(t.first.id, original.id);
  assert.equal(t.entry.path, copy);
  assert.equal(t.first.fields.笔记, "<p>改过的笔记</p>");
  assert.equal(totals(await t.sync()).same, 1);
  t.notes.clear();
  const gone = await t.engine.preview([copy]);
  confirmSource(gone.rows[0]!, true);
  assert.equal(totals(gone).protected, 1);
  assert.equal(t.notes.size, 0);
});

test("folder remaps keep exact deck overrides, selected scope and source guards together", async () => {
  const t = new Lab();
  t.state.settings.folder = "公式";
  t.state.settings.fileDecks = { [path]: "自定义", "公式外/其他.md": "其他" };
  await t.sync();
  const moved = "归档/光学.md";
  const old = structuredClone(t.first);
  t.files.set(moved, t.files.get(path)!);
  t.files.delete(path);
  assert.equal(remapPaths(t.state, "公式", "归档"), true);
  assert.equal(t.state.settings.folder, "归档");
  assert.deepEqual(t.state.settings.fileDecks, { [moved]: "自定义", "公式外/其他.md": "其他" });
  assert.equal(t.entry.path, moved);
  const copy = "新副本.md";
  t.files.set(copy, t.files.get(moved)!.replace("附注", "手误"));
  assert.equal(totals(await t.sync([copy])).error, 1);
  assert.deepEqual(t.first, old);
  assert.equal(remapPaths(t.state, "归档"), true);
  assert.equal(t.entry.path, moved);
  assert.equal(t.state.settings.folder, "");
  assert.deepEqual(t.state.settings.fileDecks, { "公式外/其他.md": "其他" });
});

test("unknown pending fields or pending insertions stop loading a damaged registry", async () => {
  const t = new Lab();
  await t.sync();
  const id = t.first.fields.FormulaID;
  for (const invalid of [
    { pending: ["FormulaID"] },
    { pending: "公式" },
    { pending: ["笔记"], phase: "sending" },
  ]) {
    const raw = structuredClone(t.state);
    Object.assign(raw.entries[id]!, invalid);
    assert.throws(() => loadState(raw), /同步记录异常/);
  }
});

test("a local read failure before sending can be retried, with no stale in-flight marker", async () => {
  for (const mode of ["create", "update"]) {
    const t = new Lab();
    if (mode === "update") await t.sync();
    t.edit("附注", "修订");
    const read = t.read.bind(t);
    t.read = async (p) => {
      if (Object.values(t.state.entries).some((e) => e.phase === "sending" || e.pending))
        throw Error("temporarily unreadable");
      return read(p);
    };
    assert.equal(totals(await t.sync()).error, 1);
    assert.equal(t.patches.length, 0);
    assert.equal(t.count, mode === "create" ? 0 : 1);
    restart(t);
    t.read = read;
    assert.equal(totals(await t.sync()).error, 0);
    assert.equal(t.first.fields.笔记, "<p>修订</p>");
    assert.equal(t.count, 1);
  }
});

test("a lost update response stays protected through restart, while independent changes proceed", async () => {
  const t = new Lab();
  await t.sync();
  const prior = t.first.fields.笔记;
  t.edit("附注", "本地编辑");
  const transport = t.call;
  t.call = async <T>(action: Parameters<typeof transport>[0], params?: object) => {
    const value = await transport<T>(action, params);
    if (action === "updateNoteFields") throw new Error("reply lost");
    return value;
  };
  assert.equal(totals(await t.sync()).error, 1);
  assert.equal(t.first.fields.笔记, "<p>本地编辑</p>");
  t.first.fields.笔记 = prior;
  t.call = transport;
  t.edit("变化前", "应当同步");
  for (let i = 0; i < 2; i++) {
    restart(t);
    assert.deepEqual(t.entry.pending, ["笔记"]);
    const p = await t.sync();
    assert.deepEqual(p.rows[0]!.merge.conflict, ["笔记"]);
    assert.equal(t.first.fields.笔记, prior);
    assert.equal(t.first.fields.推导, "<p>应当同步</p>");
  }
  assert.deepEqual(t.patches, [{ 笔记: "<p>本地编辑</p>" }, { 推导: "<p>应当同步</p>" }]);
});

test("separate document links to the same vault path share one read in each pass", async () => {
  const t = new Lab();
  t.edit("附注", "![[图.png]]");
  t.files.set("公式/波动.md", fragment.replace("附注", "![[插图/图.png]]"));
  let reads = 0;
  Object.assign(t, {
    resolveMedia: async () => ({
      key: "插图/图.png",
      load: async () => {
        reads++;
        return new Uint8Array([2]);
      },
    }),
  });
  const p = await t.sync();
  assert.equal(totals(p).create, 2);
  assert.equal(reads, 2);
  assert.equal(t.remoteMedia.size, 1);
});

test("remote-only or conflicting media references never trigger a repair of the skipped field", async () => {
  const t = new Lab();
  t.edit("附注", "![[图.png]]");
  t.mediaFiles.set("图.png", new Uint8Array([1]));
  await t.sync();
  t.first.fields.笔记 = "Anki";
  t.remoteMedia.clear();
  t.writes = [];
  assert.equal(totals(await t.sync()).keep, 1);
  t.mediaFiles.set("图.png", new Uint8Array([2]));
  assert.equal(totals(await t.sync()).conflict, 1);
  assert.deepEqual(t.writes, []);
  assert.equal(t.remoteMedia.size, 0);
});

test("older connectors can repair a missing attachment without media name enumeration", async () => {
  const t = new Lab();
  t.edit("附注", "![[图.png]]");
  t.mediaFiles.set("图.png", new Uint8Array([1]));
  await t.sync();
  t.remoteMedia.clear();
  t.writes = [];
  t.hook = (action) => {
    if (action === "getMediaFilesNames") throw new Rejected("unsupported action");
  };
  assert.equal(totals(await t.sync()).repaired, 1);
  assert.equal(totals(await t.sync()).repaired, 0);
  assert.deepEqual(t.writes, ["storeMediaFile"]);
});
