import { execFileSync, spawn } from "node:child_process";
import { randomBytes, randomInt } from "node:crypto";
import { closeSync, openSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { basename, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { unzipSync } from "fflate";

const root = fileURLToPath(new URL("../", import.meta.url));
const lab = join(root, ".lab");
const text = (p) => readFile(p, "utf8");
export const json = (p, o) => writeFile(p, JSON.stringify(o, null, 2));
export async function until(fn, fail = "Timed out", max = 40000) {
  const end = Date.now() + max;
  let last;
  while (Date.now() < end) {
    try {
      const ok = await fn();
      if (ok) return ok;
    } catch (e) {
      last = e;
    }
    await delay(200);
  }
  throw new Error(fail, { cause: last });
}
export async function createLab() {
  await mkdir(lab, { recursive: true });
  const dir = await mkdtemp(join(lab, "run-"));
  const env = { ...process.env };
  for (const field of [
    "HOME",
    "USERPROFILE",
    "APPDATA",
    "LOCALAPPDATA",
    "TMP",
    "TEMP",
    "XDG_CONFIG_HOME",
    "XDG_CACHE_HOME",
    "XDG_DATA_HOME",
  ]) {
    env[field] = join(dir, field);
    await mkdir(env[field]);
  }
  for (const k of Object.keys(env)) if (/proxy|anki|obsidian|electron_run_as_node/i.test(k)) delete env[k];
  env.NO_PROXY = "127.0.0.1,localhost";
  env.USERNAME = "formula-test-" + basename(dir);
  const children = [];
  console.log("Temporary environment", dir);
  function run(name, exe, args, more = {}) {
    const log = openSync(join(dir, name + ".log"), "w");
    const child = spawn(exe, args, {
      windowsHide: true,
      env: { ...env, ...more },
      cwd: dir,
      stdio: ["ignore", log, log],
    });
    closeSync(log);
    children.push(child);
    return child;
  }
  return {
    dir,
    env,
    run,
    close: () => {
      for (const c of children) if (c.exitCode == null) c.kill();
    },
  };
}

async function availablePort() {
  const server = createServer();
  await new Promise((resolve, reject) =>
    server.on("error", reject).listen(randomInt(31000, 58000), "127.0.0.1", resolve),
  );
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  assert(port >= 10000 && port <= 65535);
  return port;
}

function checkOwner(port, child) {
  assert(port > 9999 && child.pid && child.exitCode === null);
  const result = execFileSync("netstat.exe", ["-ano", "-p", "TCP"], {
    encoding: "utf8",
    windowsHide: true,
  });
  const listeners = result
    .split(/\r?\n/)
    .map((line) => line.trim().split(/\s+/))
    .filter((cols) => cols[1]?.endsWith(":" + port) && cols[2] === "0.0.0.0:0");
  assert.equal(listeners.length, 1);
  assert.equal(listeners[0][1], "127.0.0.1:" + port);
  assert.equal(Number(listeners[0].at(-1)), child.pid);
}

export async function launchAnki({ dir, run }) {
  const port = await availablePort();
  const key = randomBytes(24).toString("hex");
  const child = run(
    "anki",
    join(lab, "py", "python.exe"),
    ["-B", "-u", "-X", "utf8", join(root, "scripts", "anki-lab.py")],
    {
      FORMULA_API_KEY: key,
      FORMULA_PORT: String(port),
      ANKI_SINGLE_INSTANCE_KEY: "af-" + randomBytes(16).toString("hex"),
      FORMULA_ANKI_PACKAGES:
        process.env.AF_ANKI_PACKAGES || join(process.env.LOCALAPPDATA, "Programs/Anki/app_packages"),
      QT_QPA_PLATFORM: "offscreen",
      QTWEBENGINE_CHROMIUM_FLAGS: "--disable-gpu --disable-background-networking",
      ANKI_SOFTWAREOPENGL: "1",
    },
  );
  await until(
    () => child.exitCode != null || text(join(dir, "isolated.json")),
    "Missing proof of isolation",
  );
  if (child.exitCode != null) throw new Error(await text(join(dir, "anki.log")));
  const proof = JSON.parse(await text(join(dir, "isolated.json")));
  assert.equal(proof.pid, child.pid);
  assert.equal(proof.port, port);
  assert.equal(proof.profile, "Formulas-" + basename(dir).slice(4));
  assert.equal(proof.media, join(dir, "anki", proof.profile, "collection.media"));
  checkOwner(port, child);

  async function call(action, params = {}) {
    assert(child.exitCode === null && port >= 10000);
    const response = await fetch(`http://127.0.0.1:${port}/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ version: 6, action, params, key }),
      redirect: "error",
      signal: AbortSignal.timeout(20000),
    });
    const { error, result } = await response.json();
    if (error) throw new Error(`${action}: ${error}`);
    return result;
  }
  assert.equal(await call("getActiveProfile"), proof.profile);
  assert.equal(resolve(await call("getMediaDirPath")), proof.media);
  assert.deepEqual(await call("findNotes", { query: "" }), []);
  console.log("Confirmed isolated Anki", proof.version, "PID", proof.pid, "port", port, proof.profile);
  return { port, key, proof, call, child };
}

export async function launchObsidian({ dir, run, env }, settings) {
  const vault = join(dir, "vault");
  await cp(join(root, "test-vault"), vault, {
    recursive: true,
    filter: (p) => ![".obsidian", ".trash"].includes(basename(p)),
  });
  const config = join(vault, ".obsidian");
  const plugin = join(config, "plugins", "anki-formulas");
  const names = ["main.js", "manifest.json", "styles.css", "THIRD-PARTY-NOTICES.txt"];
  await mkdir(plugin, { recursive: true });
  const manifest = JSON.parse(await text(join(root, "manifest.json")));
  const zipped =
    process.argv.includes("--zip") &&
    unzipSync(await readFile(join(root, "release", "anki-formulas-" + manifest.version + ".zip")));
  if (zipped) assert.deepEqual(Object.keys(zipped).sort(), names.map((n) => "anki-formulas/" + n).sort());
  for (const name of names) {
    const original = await readFile(join(root, "dist", "anki-formulas", name));
    const bytes = zipped ? Buffer.from(zipped["anki-formulas/" + name]) : original;
    assert.deepEqual(bytes, original);
    await writeFile(join(plugin, name), bytes);
  }
  console.log(zipped ? "Installed verified plugin ZIP" : "Installed build artifacts");
  await json(join(config, "community-plugins.json"), ["anki-formulas"]);
  await json(join(config, "app.json"), { alwaysUpdateLinks: true, showInlineTitle: true });
  await json(join(config, "appearance.json"), { theme: "obsidian" });
  if (settings) await json(join(plugin, "data.json"), settings);
  const id = randomBytes(8).toString("hex");
  const data = join(env.APPDATA, "obsidian");
  await mkdir(data, { recursive: true });
  await json(join(data, "obsidian.json"), {
    vaults: { [id]: { path: vault, ts: Date.now(), open: true } },
    updateDisabled: true,
    cli: false,
  });
  const exe = process.env.AF_OBSIDIAN || join(process.env.ProgramFiles, "Obsidian/Obsidian.exe");
  const dbg = await availablePort();
  const child = run("obsidian", exe, [
    `--user-data-dir=${data}`,
    `--remote-debugging-port=${dbg}`,
    "--disable-gpu",
    "--disable-background-networking",
    "--disable-component-update",
    "--no-first-run",
    "--lang=en-US",
    "--window-position=-3000,-3000",
    "--window-size=1160,860",
  ]);
  const port = dbg;
  await until(
    () => {
      checkOwner(port, child);
      return true;
    },
    "No isolated Electron port",
    15000,
  );
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const page = await until(
    async () => {
      for (const context of browser.contexts())
        for (const p of context.pages()) {
          const active = await p.evaluate(() => window.app?.vault?.adapter?.getBasePath?.());
          if (active && resolve(active) === vault) return p;
        }
    },
    "Test vault not loaded",
    25000,
  );
  console.log("Confirmed isolated Obsidian vault", vault);
  return { browser, page, child, vault, plugin, data };
}
