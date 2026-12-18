import { MarkdownView, Menu, Notice, Plugin, TFile, type Editor } from "obsidian";
import { Anki, loopback } from "./anki";
import { progressNotice, Review } from "./dialog";
import { insertionEnd, insertionProblem, template } from "./parser";
import { languageForFile } from "./code";
import { formats, kinds, type CardKind } from "./kinds";
import { FileDeckModal, FormulaSettings } from "./settings";
import { remapPaths } from "./decks";
import { parentFolder, targetNames, type SyncTarget } from "./scope";
import { Synchronizer, totals } from "./sync";
import { errorText, loadState, type Settings, type State } from "./types";
import { scopeFor, workspace } from "./vault";

export default class FormulaPlugin extends Plugin {
  state!: State;
  key = "";
  private busy = false;
  private active = false;
  private dialog?: Review;
  private ribbonMenu?: Menu;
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
    for (const kind of kinds) {
      this.addCommand({
        id: "insert-" + kind,
        name: "插入" + formats[kind].name + "块",
        editorCallback: (editor, view) => this.insert(editor, kind, view.file?.path),
      });
    }
    for (const target of ["current", "containing", "folder"] as const) {
      for (const preview of [true, false]) {
        this.addCommand({
          id: (preview ? "preview-" : "sync-") + target,
          name: (preview ? "预览" : "同步") + targetNames[target],
          callback: () => {
            void this.run(target, preview);
          },
        });
      }
    }
    const icon = this.addRibbonIcon("sigma", "公式同步 · 左键选择模板，右键检查或同步", (event) => {
      if (event.button !== 0) return;
      const view = this.app.workspace.getActiveViewOfType(MarkdownView);
      if (!view?.file || view.getMode() !== "source") {
        new Notice("请先打开 Markdown 文档并切换到编辑模式。");
        return;
      }
      this.showTemplates(view, event);
    });
    icon.addClass("af-ribbon");
    icon.setAttribute("aria-haspopup", "menu");
    this.registerDomEvent(icon, "mousedown", (event) => {
      if (event.button === 0) event.preventDefault();
    });
    this.registerDomEvent(
      icon,
      "contextmenu",
      (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.showActions(event);
      },
      { capture: true },
    );
  }

  onunload() {
    this.active = false;
    this.ribbonMenu?.hide();
    this.dialog?.close();
    this.key = "";
  }

  private newMenu() {
    this.ribbonMenu?.hide();
    const menu = new Menu().setUseNativeMenu(false);
    this.ribbonMenu = menu;
    menu.onHide(() => {
      if (this.ribbonMenu === menu) this.ribbonMenu = undefined;
    });
    return menu;
  }

  private showTemplates(view: MarkdownView, event: MouseEvent) {
    const editor = view.editor;
    if (!this.canInsert(editor)) return;
    const file = view.file;
    const snapshot = editor.getValue();
    const start = editor.getCursor("from");
    const end = editor.getCursor("to");
    const menu = this.newMenu();
    menu.addItem((item) => item.setTitle("选择模板").setIsLabel(true));
    for (const kind of kinds) {
      const format = formats[kind];
      menu.addItem((item) =>
        item
          .setTitle(format.name)
          .setIcon(format.icon)
          .onClick(() => {
            if (
              !this.active ||
              this.app.workspace.getActiveViewOfType(MarkdownView) !== view ||
              view.file !== file ||
              view.getMode() !== "source" ||
              editor.getValue() !== snapshot
            ) {
              new Notice("文档已变化，请重新选择插入位置。");
              return;
            }
            editor.setSelection(start, end);
            this.insert(editor, kind, file?.path);
          }),
      );
    }
    menu.showAtMouseEvent(event);
  }

  private showActions(event: MouseEvent) {
    const menu = this.newMenu();
    const file = this.app.workspace.getActiveViewOfType(MarkdownView)?.file;
    const path = file?.path;
    const parent = path ? parentFolder(path) : undefined;
    const configured = this.state.settings.folder;
    const label = (text: string) => menu.addItem((item) => item.setTitle(text).setIsLabel(true));
    const actions = (target: SyncTarget) => {
      for (const preview of [true, false]) {
        menu.addItem((item) =>
          item
            .setTitle(preview ? `检查${targetNames[target]}差异` : `同步${targetNames[target]}`)
            .setIcon(preview ? "file-diff" : target === "current" ? "refresh-cw" : "folder-sync")
            .setDisabled(this.busy || (target !== "folder" && !file))
            .onClick(() => {
              if (
                target !== "folder" &&
                path !== this.app.workspace.getActiveViewOfType(MarkdownView)?.file?.path
              ) {
                new Notice("当前文档已切换，请重新打开菜单。");
                return;
              }
              void this.run(target, preview);
            }),
        );
      }
    };
    label(file?.name ?? "请先打开 Markdown 文档");
    actions("current");
    menu.addItem((item) =>
      item
        .setTitle("指定 Anki 牌组")
        .setIcon("layers")
        .setDisabled(this.busy || !file)
        .onClick(() => {
          if (file) new FileDeckModal(this, file).open();
        }),
    );
    if (parent) {
      menu.addSeparator();
      label(parent === "/" ? "库根目录（仅本层）" : parent + "（含子文件夹）");
      actions("containing");
    }
    if (configured && configured !== parent) {
      menu.addSeparator();
      label(configured + "（含子文件夹）");
      actions("folder");
    }
    menu.showAtMouseEvent(event);
  }

  private canInsert(editor: Editor) {
    if (this.busy) {
      new Notice("请在同步或预览结束后插入模板。");
      return false;
    }
    if (editor.listSelections().length !== 1 || /[\r\n]/.test(editor.getSelection())) {
      new Notice("请选择一行作为标题，或清除选择后插入空白模板。");
      return false;
    }
    return true;
  }

  private insert(editor: Editor, kind: CardKind, path?: string) {
    if (!this.canInsert(editor)) return;
    const start = editor.getCursor("from");
    const prefix =
      start.ch > 0 ? "\n\n" : start.line > 0 && editor.getLine(start.line - 1).trim() ? "\n" : "";
    const title = editor.getSelection().trim() || formats[kind].title;
    const level = this.state.settings.heading;
    const source = editor.getValue();
    const from = editor.posToOffset(start),
      to = editor.posToOffset(editor.getCursor("to"));
    const language = kind === "code" ? languageForFile(path ?? "") : "";
    const insertion =
      prefix + template(level, title, kind, language) + insertionEnd(source.slice(to), level, kind);
    const problem = insertionProblem(source, from, to, insertion);
    if (problem) {
      new Notice(problem);
      editor.focus();
      return;
    }
    editor.replaceSelection(insertion);
    const line = start.line + prefix.length;
    editor.focus();
    editor.setSelection({ line, ch: level + 1 }, { line, ch: level + 1 + title.length });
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

  private async run(target: SyncTarget, preview: boolean) {
    if (this.busy) {
      new Notice("已有公式同步操作在进行。");
      return;
    }
    this.busy = true;
    let progress = progressNotice();
    try {
      const selection = scopeFor(this.app, this.state, target);
      const { scope, guards, folderLabel } = selection;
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
        selection.confirm ||
        previewFirst ||
        !this.state.binding ||
        !plan.binding ||
        !!plan.newKinds?.length ||
        plan.appearance === "upgrade" ||
        stats.error ||
        stats.protected ||
        stats.conflict;
      if (review) {
        this.dialog = new Review(this.app, plan, folderLabel, !this.state.binding);
        if (!(await this.dialog.show())) return;
      }
      this.ensureActive();
      const currentScope = scopeFor(this.app, this.state, target);
      if (JSON.stringify(currentScope) !== JSON.stringify(selection))
        throw new Error("选中文档或文件夹清单已变化，请重新预览。");
      progress = progressNotice();
      await engine.apply(plan, progress.update);
      progress.hide();
      this.ensureActive();
      const result = totals(plan);
      if (review || result.error || result.conflict || result.protected || result.keep) {
        this.dialog = new Review(this.app, plan, folderLabel, false);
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
