import { chromium } from "playwright-core";
import { cp, mkdir } from "node:fs/promises";
import { join } from "node:path";

export const edge =
  process.env.AF_BROWSER || join(process.env["ProgramFiles(x86)"], "Microsoft/Edge/Application/msedge.exe");
const browser = await chromium.launch({
  executablePath: edge,
  headless: true,
  args: ["--disable-background-networking"],
});
try {
  const page = await browser.newPage({ viewport: { width: 460, height: 230 }, deviceScaleFactor: 2 });
  await page.setContent(`<!doctype html><meta charset="utf-8"><style>
    body{margin:0;background:#14202b}text{font:14px 'Segoe UI'; fill:#c3d1de}
    .angle{font-style:italic;font-size:17px;fill:#b1e4dd}.ray{stroke:#86e1d4;stroke-width:2.4;fill:none;stroke-linecap:round}
  </style><svg width="460" height="230" viewBox="0 0 460 230">
    <rect x="0" y="115" width="460" height="115" fill="#21394c"/>
    <path d="M0 115H460" stroke="#7c9cb2"/><path d="M230 14V216" stroke="#8b9fb1" stroke-width="1.4" stroke-dasharray="5,5"/>
    <text x="26" y="34">n₁</text><text x="26" y="205">n₂ &gt; n₁</text>
    <path class="ray" d="M104 18L230 115L286 212"/>
    <path fill="#86e1d4" d="M174 72l-6 -11l-7 9z M264 174l-1 -13l-10 6z"/>
    <path fill="none" stroke="#b1e4dd" d="M197 89A42 42 0 0 1 230 73M252 153A44 44 0 0 1 230 159"/>
    <text class="angle" x="193" y="67">θ₁</text><text class="angle" x="240" y="178">θ₂</text>
    <circle cx="230" cy="115" r="3.6" fill="#f3fdff"/>
  </svg>`);
  await page.screenshot({ path: "examples/折射示意.png" });
} finally {
  await browser.close();
}
await mkdir("test-vault/公式", { recursive: true });
for (const name of ["折射示意.png", "光学.md"]) await cp("examples/" + name, "test-vault/公式/" + name);
await mkdir("test-vault/模板", { recursive: true });
await cp("templates/公式块.md", "test-vault/模板/公式块.md");
