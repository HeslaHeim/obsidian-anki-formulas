import test from "node:test";
import assert from "node:assert/strict";
import { parentFolder, selectScope } from "../src/scope";
import { totals } from "../src/sync";
import { Lab, path, fragment } from "./fakes";

const doc = "公式/光学/折射.md";
const files = [
  "力学.md",
  doc,
  "公式/光学/进阶/色散.md",
  "公式/光学/图.png",
  "公式/光学2/偏振.md",
  path,
  "公式2/其他.md",
  "首页.md",
];

test("a containing folder selects its Markdown subtree, with sibling guards but no prefix matches", () => {
  const selected = selectScope("containing", doc, "公式", files);
  assert.deepEqual(selected.scope, [doc, "公式/光学/进阶/色散.md"]);
  assert.deepEqual(selected.guards, [path, "公式/光学2/偏振.md"].sort());
  assert.equal(selected.confirm, false);
  assert.match(selected.folderLabel!, /公式\/光学（含子文件夹）/);
  assert.deepEqual(selectScope("containing", doc, "公式", [...files].reverse()), selected);
  assert.deepEqual(selectScope("containing", doc, "公式/光学", files).guards, []);
});

test("the root only selects direct notes and forces a preview even with a configured subfolder", () => {
  assert.equal(parentFolder("首页.md"), "/");
  const selected = selectScope("containing", "首页.md", "公式", files);
  assert.deepEqual(selected.scope, ["力学.md", "首页.md"]);
  assert.equal(selected.confirm, true);
  assert.match(selected.folderLabel!, /仅本层/);
  assert.deepEqual(selected.guards, selectScope("folder", undefined, "公式", files).scope);
});

test("the current and configured commands retain distinct scopes, including without an open file", () => {
  const current = selectScope("current", doc, "公式", files);
  assert.deepEqual(current.scope, [doc]);
  assert(!current.guards.includes(doc));
  assert.deepEqual([...current.guards, doc].sort(), selectScope("folder", undefined, "公式", files).scope);
  assert.deepEqual(selectScope("current", doc, "", []).scope, [doc]);
  assert.equal(current.folderLabel, undefined);
  assert.equal(current.confirm, false);
});

test("an unconfigured or broader folder requires review and a missing note cannot fall back to the vault", () => {
  for (const folder of ["", "公式/光学/进阶", "公式/光学2", "公式2"])
    assert.equal(selectScope("containing", doc, folder, files).confirm, true);
  for (const target of ["current", "containing"] as const) {
    for (const active of [undefined, "图.png"])
      assert.throws(() => selectScope(target, active, "公式", files), /打开/);
  }
  assert.throws(() => selectScope("containing", "不存在.md", "公式", files), /重新打开/);
  assert.throws(() => selectScope("folder", doc, "", files), /选择/);
  assert.throws(() => selectScope("folder", doc, "/", files), /选择/);
  assert.throws(() => selectScope("folder", doc, "不存在", files), /不存在/);
});

test("a containing sync never writes guards or siblings and still rejects duplicate IDs", async () => {
  const lab = new Lab();
  lab.files.set(doc, fragment.replace("折射定律", "全反射"));
  lab.files.set("公式/光学/进阶/色散.md", fragment.replace("折射定律", "色散"));
  const { scope, guards } = selectScope("containing", doc, "公式", [...lab.files.keys()]);
  assert.equal(totals(await lab.sync(scope, guards)).create, 2);
  assert.equal(lab.files.get(path), fragment);
  assert.equal(totals(await lab.sync(scope, guards)).same, 2);
  lab.files.set(path, lab.files.get(doc)!);
  const duplicate = await lab.sync(scope, guards);
  assert.equal(totals(duplicate).error, 1);
  assert.match(duplicate.rows.find((row) => row.path === doc)!.message!, /重复 ID/);
  assert.equal(lab.files.get(path), lab.files.get(doc));
  assert.equal(lab.patches.length, 0);
});
