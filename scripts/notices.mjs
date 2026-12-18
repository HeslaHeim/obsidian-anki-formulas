import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

export async function notices(dir) {
  const inputs = [
    "markdown-it",
    "entities",
    "linkify-it",
    "mdurl",
    "punycode.js",
    "uc.micro",
    "highlight.js",
  ];
  const sections = ["Third-party software included in anki-formulas/main.js"];
  for (const name of inputs) {
    const root = join("node_modules", name);
    const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
    const license = (await readdir(root)).find((file) => /^license(?:-mit)?(?:\.txt|\.md)?$/i.test(file));
    if (!license) throw new Error("Missing license for " + name);
    sections.push(
      `${name} ${pkg.version}\n${"=".repeat(54)}\n` + (await readFile(join(root, license), "utf8")).trim(),
    );
  }
  await writeFile(join(dir, "THIRD-PARTY-NOTICES.txt"), sections.join("\n\n") + "\n");
}
