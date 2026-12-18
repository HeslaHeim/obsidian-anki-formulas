import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { zipSync, unzipSync } from "fflate";

const manifest = JSON.parse(await readFile("manifest.json", "utf8"));
const version = JSON.parse(await readFile("package.json", "utf8")).version;
assert.equal(manifest.version, version);
assert.equal(manifest.id, "anki-formulas");
const dir = manifest.id;
const name = dir + "-" + version;
const sums = [];
const sha = (buf) => createHash("sha256").update(buf).digest("hex");
await mkdir("release", { recursive: true });
async function saveZip(file, entries) {
  const blob = zipSync(entries, { level: 9, mtime: new Date(2026, 11, 17, 0, 0, 0) });
  await writeFile("release/" + file, blob);
  const saved = await readFile("release/" + file);
  const files = unzipSync(saved);
  assert.deepEqual(Object.keys(files).sort(), Object.keys(entries).sort());
  for (const [path, data] of Object.entries(entries)) {
    assert(
      !path.startsWith("/") &&
        !/(^|\/)(?:\.\.|\.lab|\.obsidian|node_modules|data\.json)(?:\/|$)/.test(path),
    );
    assert.deepEqual(Buffer.from(files[path]), Buffer.from(data));
  }
  sums.push(sha(saved) + "  " + file);
  console.log("Verified", file, Object.keys(entries).length, "entries", saved.length, "bytes");
  return saved;
}

const plugin = {};
for (const file of ["main.js", "manifest.json", "styles.css", "THIRD-PARTY-NOTICES.txt"]) {
  plugin[dir + "/" + file] = await readFile("dist/" + dir + "/" + file);
}
assert.deepEqual(JSON.parse(plugin[dir + "/manifest.json"].toString()), manifest);
const zip = await saveZip(name + ".zip", plugin);
const full = { [name + "/release/" + name + ".zip"]: zip };
const paths = [
  "README.md",
  "manifest.json",
  "package.json",
  "package-lock.json",
  "tsconfig.json",
  "styles.css",
  ".gitignore",
  ".gitattributes",
  "templates/公式块.md",
  "templates/知识点块.md",
  "templates/代码块.md",
  "examples/python.md",
  "examples/MATLAB.md",
  "examples/光学.md",
  "examples/波动光学.md",
  "examples/折射示意.png",
  "test-vault/开始.md",
  "test-vault/公式/光学.md",
  "test-vault/公式/折射示意.png",
  "test-vault/模板/公式块.md",
  "test-vault/模板/知识点块.md",
  "test-vault/模板/代码块.md",
];
for (const folder of ["src", "scripts", "tests", "docs", "docs/images", "docs/results"]) {
  const entries = await readdir(folder, { withFileTypes: true });
  for (const entry of entries)
    if (entry.isFile() && /\.(?:mjs|ts|md|py|ps1|png|json|txt)$/.test(entry.name))
      paths.push(folder + "/" + entry.name);
}
for (const path of paths.sort()) full[name + "/" + path] = await readFile(path);
for (const file of paths.filter((path) => /^(examples|templates|test-vault)\/.*\.md$/.test(path))) {
  assert(
    !full[name + "/" + file].toString().includes("<!-- anki-formula:"),
    "Remove test IDs before packaging",
  );
}
await saveZip(name + "-full.zip", full);
await writeFile("release/SHA256SUMS.txt", sums.join("\n") + "\n");
console.log(sums.join("\n"));
