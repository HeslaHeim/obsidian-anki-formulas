import { build, context } from "esbuild";
import { copyFile, mkdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { notices } from "./notices.mjs";

const manifest = JSON.parse(await readFile("manifest.json", "utf8"));
const dir = resolve("dist", manifest.id);
await mkdir(dir, { recursive: true });
await notices(dir);
for (const file of ["styles.css", "manifest.json"]) await copyFile(file, resolve(dir, file));
const watch = process.argv.includes("--watch");
const options = {
  entryPoints: ["src/main.ts"],
  outfile: resolve(dir, "main.js"),
  bundle: true,
  platform: "node",
  format: "cjs",
  external: ["obsidian", "electron"],
  minify: !watch,
  target: "es2022",
  sourcemap: watch ? "inline" : false,
  logLevel: "info",
  legalComments: "inline",
};
if (watch) await (await context(options)).watch();
else await build(options);
