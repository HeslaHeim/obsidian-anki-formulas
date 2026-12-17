import { Notice, Plugin, type Editor } from "obsidian";
import { Anki, loopback } from "./anki";
import { progressNotice, Review } from "./dialog";
import { template } from "./parser";
import { FormulaSettings } from "./settings";
import { Synchronizer, totals } from "./sync";
import { errorText, loadState, type Settings, type State } from "./types";
import { scopeFor, workspace } from "./vault";

export default class FormulaPlugin extends Plugin {
  state!: State;
  key = "";
  private busy = false;
  private active = false;
  private dialog?: Review;

  async onload() {
    try {
      this.state = loadState(await this.loadData());
    } catch (e) {
      new Notice("公式同步已暂停。" + errorText(e), 0);
      throw e;
    }
    this.active = true;
    this.addSettingTab(new FormulaSettings(this.app, this));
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

  async configure(settings: Settings, key: string) {
    if (this.busy) throw new Error("正在同步或预览，请先关闭预览再保存。");
    this.busy = true;
    try {
      const state = { ...this.state, settings };
      await this.saveData(state);
      this.state = state;
      this.key = key;
    } finally {
      this.busy = false;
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
        return this.saveData(data);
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
      if (
        preview ||
        previewFirst ||
        !this.state.binding ||
        !plan.binding ||
        stats.error ||
        stats.protected ||
        stats.conflict
      ) {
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
      if (preview || previewFirst || result.error || result.conflict || result.protected || result.keep) {
        this.dialog = new Review(this.app, plan, folder, false);
        await this.dialog.show();
      } else {
        new Notice(`公式同步完成 · 新增 ${result.create} · 更新 ${result.update} · 未变 ${result.same}`);
      }
    } catch (e) {
      if (this.active) new Notice("公式同步暂停。" + errorText(e), 12000);
    } finally {
      progress.hide();
      this.dialog = undefined;
      this.busy = false;
    }
  }
}
