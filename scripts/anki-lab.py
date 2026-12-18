"""Start installed Anki Desktop code against a *new* collection owned by this test."""
import hashlib
import json
import os
from pathlib import Path
import site
import sys
import zipfile

project = Path(__file__).resolve().parents[1]
lab = (project / ".lab").resolve()
run = Path.cwd().resolve()
if run.parent != lab or not run.name.startswith("run-"):
    raise RuntimeError("Expected a new directory under .lab")
for env in ("APPDATA", "LOCALAPPDATA", "USERPROFILE", "HOME", "TMP", "TEMP"):
    if not Path(os.environ[env]).resolve().is_relative_to(run):
        raise RuntimeError(f"Non-isolated {env}")
port = int(os.environ["FORMULA_PORT"])
key = os.environ.pop("FORMULA_API_KEY")
if port < 10000 or not key or not os.environ.get("ANKI_SINGLE_INSTANCE_KEY"):
    raise RuntimeError("Refusing default connection")
base = run / "anki"
base.mkdir(exist_ok=False)
profile = "Formulas-" + run.name[4:]
addon = base / "addons21" / "2055492159"
addon.mkdir(parents=True)
archive = lab / "downloads" / "AnkiConnect.ankiaddon"
if hashlib.sha256(archive.read_bytes()).hexdigest() != "ec3a17fe23d802b6fc37e04ab263fb79a5c0b82990fcd340e9ea1a27ec7bb975":
    raise RuntimeError("Review the changed AnkiConnect build before running")
with zipfile.ZipFile(archive) as z:
    for file in z.namelist():
        if Path(file).name != file:
            raise RuntimeError("Unexpected path in test fixture")
    z.extractall(addon)
config = dict(webBindAddress="127.0.0.1", webBindPort=port, apiKey=key)
(addon / "meta.json").write_text(json.dumps(dict(name="AnkiConnect", config=config)))
site.addsitedir(os.environ["FORMULA_ANKI_PACKAGES"])
import aqt
from aqt.profiles import ProfileManager
from aqt.qt import QTimer
pm = ProfileManager(base)
if not pm.setupMeta().firstTime:
    raise RuntimeError("Only a fresh Anki configuration is allowed")
pm.setLang("en_US")
pm.meta.update(updates=False, check_for_addon_updates=False, check_for_updates=False)
pm.create(profile)
pm.load(profile)
pm.profile.update(autoSync=False, autoSyncMediaMinutes=0)
pm.save()
pm.db.close()
del pm

app = aqt._run(argv=["anki", "-b", str(base), "-p", profile], exec=False)
if not app:
    raise RuntimeError("Anki did not start")
def verify():
    mw = aqt.mw
    if not mw or not mw.col:
        QTimer.singleShot(200, verify)
        return
    path = Path(mw.col.path).resolve()
    media = Path(mw.col.media.dir()).resolve()
    cfg = mw.addonManager.getConfig("2055492159")
    if (path.parent != base / profile or media.parent != base / profile or
            mw.pm.name != profile or mw.pm.profile.get("syncKey") or
            mw.pm.profile.get("autoSync") or not cfg or
            any(cfg.get(k) != v for k, v in config.items())):
        print("ABORT: Isolation check failed", flush=True)
        app.quit()
        return
    proof = dict(pid=os.getpid(), profile=profile, port=port, media=str(media), version=aqt.appVersion)
    (run / "isolated.json").write_text(json.dumps(proof))
    print("Isolated collection is ready", flush=True)
    mw.hide()
    check_review()

def check_review():
    # A fixed read-only probe in the test process. It only records a rendered
    # fixture, never accepts code or paths from the window or over HTTP.
    for face in ("front", "back", "rich", "code"):
        dest = run / ("review-" + face + ".json")
        if (run / ("inspect-" + face)).is_file() and not dest.exists():
            def record(info, dest=dest):
                if info and not dest.exists():
                    dest.write_text(json.dumps(info))
            selector = ".af-back .af-callout" if face == "rich" else ".af-" + face
            aqt.mw.web.evalWithCallback("""(() => {
                const el = document.querySelector('%s')?.closest('.af');
                if (!el || el.querySelector('.af-equation') && !el.querySelector('mjx-container')) return null;
                const heading = el.querySelector('h3');
                const color = heading && getComputedStyle(heading).color.match(/[0-9]+/g).map(Number);
                const size = node => node && parseFloat(getComputedStyle(node).fontSize);
                return {title: el.querySelector('h1,h2')?.textContent, topic: el.querySelector('.af-topic')?.textContent,
                    titleSize: size(el.querySelector('h1,h2')), bodySize: size(el), sectionSize: size(heading),
                    blue: color && color[2] > color[1] && color[1] > color[0],
                    accent: !!el.querySelector('h1') && getComputedStyle(el.querySelector('h1'),'::after').width==='32px',
                    callouts: el.querySelectorAll('.af-callout').length, folds: Array.from(el.querySelectorAll('details.af-callout'), e => e.open),
                    code: !!el.querySelector('pre code'), mark: !!el.querySelector('mark'), strike: !!el.querySelector('s'),
                    ...(el.classList.contains('af-code') ? {
                        literal: el.querySelector('pre code')?.textContent,
                        syntax: Array.from(el.querySelectorAll('pre code span[class^="hljs-"]'), token => ({
                            label: token.className, color: getComputedStyle(token).color
                        })),
                        playback: !!el.querySelector('.replay-button, audio, video')
                    } : {}),
                    lists: Array.from(el.querySelectorAll('.af-note .af-text > :is(ol,ul)'), list => {
                        const before = list.previousElementSibling;
                        const next = list.nextElementSibling;
                        const after = next?.matches('.af-blank') ? next.nextElementSibling : next;
                        const box = list.getBoundingClientRect();
                        return {kind: list.localName, indent: list.firstElementChild.getBoundingClientRect().left - box.left,
                            before: box.top - before?.getBoundingClientRect().bottom,
                            after: after?.getBoundingClientRect().top - box.bottom};
                    }),
                    nested: Array.from(el.querySelectorAll('.af-note li > :is(ol,ul)'), list => ({
                        kind: list.localName, marker: getComputedStyle(list.firstElementChild).listStyleType,
                        indent: list.firstElementChild.getBoundingClientRect().left - list.parentElement.getBoundingClientRect().left
                    })),
                    equations: el.querySelectorAll('mjx-container').length,
                    error: !!el.querySelector('mjx-merror,[data-mjx-error]'),
                    images: Array.from(el.querySelectorAll('img'), im => im.naturalWidth),
                    search: el.querySelector('a.af-search')?.getAttribute('href'), sections: el.querySelectorAll('section').length};
            })()""" % selector, record)
    QTimer.singleShot(250, check_review)

QTimer.singleShot(300, verify)
QTimer.singleShot(300000, app.quit)
app.exec()
