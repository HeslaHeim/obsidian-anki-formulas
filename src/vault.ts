import { FileSystemAdapter, MarkdownView, TFile, TFolder, normalizePath, type App } from "obsidian";
import { realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import type { State } from "./types";
import type { Workspace } from "./sync";

function inside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel);
}

export function folderPath(app: App, value: string): string {
  let path = value.trim();
  if (!path) return "";
  const adapter = app.vault.adapter;
  if (isAbsolute(path) && adapter instanceof FileSystemAdapter) {
    const root = adapter.getBasePath();
    if (!inside(root, path)) throw new Error("请指定当前 Obsidian 库内的文件夹。");
    path = relative(root, path);
  }
  if (!path || path.split(/[\\/]/).includes("..")) throw new Error("请选择具体的子文件夹。");
  const folder = app.vault.getAbstractFileByPath(normalizePath(path));
  if (!(folder instanceof TFolder) || folder.isRoot())
    throw new Error("找不到文件夹，请用“选择”指定库内子文件夹。");
  return folder.path;
}

export function scopeFor(app: App, state: State, folder: boolean) {
  const directory = state.settings.folder;
  const paths = directory
    ? app.vault
        .getMarkdownFiles()
        .map((f) => f.path)
        .filter((path) => path.startsWith(directory + "/"))
        .sort()
    : [];
  if (folder) {
    if (!directory) throw new Error("请先在插件设置中选择公式文件夹。");
    if (!paths.length) throw new Error("指定文件夹不存在或没有 Markdown 文件，请检查设置。");
    return { scope: paths, guards: [] };
  }
  const active = app.workspace.getActiveFile();
  if (!active || active.extension !== "md") throw new Error("请先打开要同步的 Markdown 文档。");
  return { scope: [active.path], guards: paths.filter((p) => p !== active.path) };
}

export function workspace(app: App, save: (state: State) => Promise<void>): Workspace {
  const { vault, metadataCache } = app;
  if (!(vault.adapter instanceof FileSystemAdapter)) throw new Error("请使用桌面版的本地库。");
  const adapter = vault.adapter;
  const root = realpath(adapter.getBasePath());

  async function fileAt(path: string): Promise<TFile> {
    const file = vault.getFileByPath(path);
    if (!file) throw new Error(`文件已移动或不存在：${path}`);
    if (!inside(await root, await realpath(adapter.getFullPath(path))))
      throw new Error("已拒绝通过链接访问库外文件。");
    return file;
  }

  function checkEditor(path: string, current: string) {
    for (const leaf of app.workspace.getLeavesOfType("markdown")) {
      const view = leaf.view;
      if (
        view instanceof MarkdownView &&
        view.file?.path === path &&
        view.getMode() === "source" &&
        view.editor.getValue().replace(/\r\n/g, "\n") !== current.replace(/\r\n/g, "\n")
      ) {
        throw new Error(`“${path}”尚有未落盘的修改，请保存后重试。`);
      }
    }
  }

  async function resolveMedia(link: string, source: string) {
    const rootPath = adapter.getBasePath();
    const absolute = resolve(rootPath, source, "..", link);
    if (!inside(rootPath, absolute)) throw new Error(`附件不在当前库中：${link}`);
    let file = vault.getFileByPath(normalizePath(relative(rootPath, absolute)));
    if (!file) {
      file = metadataCache.getFirstLinkpathDest(link, source);
      if (file && !link.includes("/") && vault.getFiles().filter((f) => f.name === file!.name).length > 1)
        throw new Error(`存在同名附件，请写明路径：${link}`);
    }
    if (!file) throw new Error(`找不到附件：${link}`);
    if (file.stat.size > 20 * 1024 * 1024) throw new Error(`附件超过 20 MiB：${link}`);
    const key = file.path;
    return { key, load: async () => new Uint8Array(await vault.readBinary(await fileAt(key))) };
  }

  return {
    save,
    exists(path) {
      return vault.getFileByPath(path) !== null;
    },
    async read(path) {
      const text = await vault.read(await fileAt(path));
      checkEditor(path, text);
      return text;
    },
    async replace(path, expected, next) {
      const file = await fileAt(path);
      await vault.process(file, (current) => {
        checkEditor(path, current);
        if (current !== expected) throw new Error("文档已变化，未插入 ID，请重新预览。");
        return next;
      });
    },
    resolveMedia,
    async media(link, source) {
      return (await resolveMedia(link, source)).load();
    },
  };
}
