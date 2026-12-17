import { Notice, Plugin, TFile, type Editor } from "obsidian";
import { Anki, loopback } from "./anki";
import { progressNotice, Review } from "./dialog";
import { template } from "./parser";
import { FileDeckModal, FormulaSettings } from "./settings";
import { remapPaths } from "./decks";
import { Synchronizer, totals } from "./sync";
import { errorText, loadState, type Settings, type State } from "./types";
import { scopeFor, workspace } from "./vault";

export default class FormulaPlugin extends Plugin {
  state!: State;
  key = "";
  private busy = false;
  private active = false;
  private dialog?: Review;
  private saving = Promise.resolve();
  private moves: [string, string?][] = [];

  async onload() {
    try {
      this.state = loadState(await this.loadData());
    } catch (e) {
      new Notice("公式同步已暂停。" + errorText(e), 0);
      throw e;
    }
    this.active = true;
    this.addSettingTab(new FormulaSettings(this.app, this));
    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) => {
        if (!(file instanceof TFile) || file.extension !== "md") return;
        menu.addItem((item) =>
          item
            .setTitle("指定 Anki 牌组")
            .setIcon("layers")
            .onClick(() => {
              new FileDeckModal(this, file).open();
            }),
        );
      }),
    );
    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) =>
        this.remap(oldPath, file instanceof TFile && file.extension !== "md" ? undefined : file.path),
      ),
    );
    this.registerEvent(this.app.vault.on("delete", (file) => this.remap(file.path)));
    this.addCommand({
      id: "insert-formula",
      name: "插入公式块",
      editorCallback: (editor) => this.insert(editor),
    });
    for (const folder of [false, true]) {
      for (const preview of [true, false]) {
        this.addCommand({
          id: (preview ? "preview-" : "sync-") + (folder ? "folder" : "current"),
          name: (preview ? "预览" : "同步") + (folder ? "指定文件夹" : "当前文档"),
          callback: () => {
            void this.run(folder, preview);
          },
        });
      }
    }
    this.addRibbonIcon("layers", "公式同步 · 当前文档", () => {
      void this.run(false, false);
    });
  }

  onunload() {
    this.active = false;
    this.dialog?.close();
    this.key = "";
  }

  private insert(editor: Editor) {
    const selected = editor.getSelection();
    if (/[\r\n]/.test(selected)) {
      new Notice("请选择一行作为公式名称，或清除选择后插入空白模板。");
      return;
    }
    const start = editor.getCursor("from");
    const prefix =
      start.ch > 0 ? "\n\n" : start.line > 0 && editor.getLine(start.line - 1).trim() ? "\n" : "";
    const title = selected.trim() || "公式名称";
    const level = this.state.settings.heading;
    editor.replaceSelection(prefix + template(level, title));
    const line = start.line + prefix.length;
    if (selected.trim()) editor.setCursor({ line: line + 3, ch: 0 });
    else editor.setSelection({ line, ch: level + 1 }, { line, ch: level + 1 + title.length });
  }

  // Serialize vault-event writes with sync snapshots, including ID reservations.
  private persist(data: State) {
    const snapshot = structuredClone(data);
    const saved = this.saving.then(() => this.saveData(snapshot));
    this.saving = saved.catch(() => {});
    return saved;
  }

  private remap(from: string, to?: string) {
    // Never save a path change halfway through a sync checkpoint.
    this.moves.push([from, to]);
    if (!this.busy) this.flushMoves();
  }

  private flushMoves() {
    let changed = false;
    for (const [from, to] of this.moves.splice(0)) {
      if (remapPaths(this.state, from, to)) changed = true;
    }
    if (changed)
      void this.persist(this.state).catch(
        (e) => new Notice("无法保存文档关联路径，请检查磁盘并核对来源。" + errorText(e), 10000),
      );
  }

  async configureDeck(path: string, exact?: string) {
    const fileDecks = { ...this.state.settings.fileDecks };
    if (exact) fileDecks[path] = exact;
    else delete fileDecks[path];
    await this.configure({ ...this.state.settings, fileDecks }, this.key, true);
  }

  async configure(settings: Settings, key: string, changeDecks = false) {
    if (this.busy) throw new Error("正在同步或预览，请先关闭预览再保存。");
    this.busy = true;
    const previous = this.state.settings;
    if (!changeDecks) settings.fileDecks = previous.fileDecks;
    this.state.settings = settings;
    try {
      await this.persist(this.state);
      this.key = key;
    } catch (e) {
      this.state.settings = previous;
      throw e;
    } finally {
      this.busy = false;
      this.flushMoves();
    }
  }

  private ensureActive() {
    if (!this.active) throw new Error("插件已卸载，同步停止。");
  }

  private async run(folder: boolean, preview: boolean) {
    if (this.busy) {
      new Notice("已有公式同步操作在进行。");
      return;
    }
    this.busy = true;
    let progress = progressNotice();
    try {
      const { scope, guards } = scopeFor(this.app, this.state, folder);
      const { port, previewFirst } = this.state.settings;
      const io = workspace(this.app, (data) => {
        this.ensureActive();
        return this.persist(data);
      });
      const call = loopback(port, this.key);
      const client = new Anki((action, params) => {
        this.ensureActive();
        return call(action, params);
      });
      const engine = new Synchronizer(this.state, io, client);
      const plan = await engine.preview(scope, guards, progress.update);
      this.ensureActive();
      progress.hide();
      const stats = totals(plan);
      const review =
        preview ||
        previewFirst ||
        !this.state.binding ||
        !plan.binding ||
        plan.appearance === "upgrade" ||
        stats.error ||
        stats.protected ||
        stats.conflict;
      if (review) {
        this.dialog = new Review(this.app, plan, folder, !this.state.binding);
        if (!(await this.dialog.show())) return;
      }
      this.ensureActive();
      const currentScope = scopeFor(this.app, this.state, folder);
      if (JSON.stringify(currentScope) !== JSON.stringify({ scope, guards }))
        throw new Error("选中文档或文件夹清单已变化，请重新预览。");
      progress = progressNotice();
      await engine.apply(plan, progress.update);
      progress.hide();
      this.ensureActive();
      const result = totals(plan);
      if (review || result.error || result.conflict || result.protected || result.keep) {
        this.dialog = new Review(this.app, plan, folder, false);
        await this.dialog.show();
      } else {
        const repairs = result.repaired ? ` · 补齐附件 ${result.repaired}` : "";
        new Notice(
          `公式同步完成 · 新增 ${result.create} · 更新 ${result.update} · 未变 ${result.same}${repairs}`,
        );
      }
    } catch (e) {
      if (this.active) new Notice("公式同步暂停。" + errorText(e), 12000);
    } finally {
      progress.hide();
      this.dialog = undefined;
      this.busy = false;
      this.flushMoves();
    }
  }
}
