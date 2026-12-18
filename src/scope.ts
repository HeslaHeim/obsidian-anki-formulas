export const targetNames = {
  current: "当前文档",
  containing: "所在文件夹",
  folder: "指定文件夹",
} as const;
export type SyncTarget = keyof typeof targetNames;

export function parentFolder(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash < 0 ? "/" : path.slice(0, slash);
}

// Paths from the vault API are relative, with "/" as the directory separator.
export function selectScope(
  target: SyncTarget,
  active: string | undefined,
  configured: string,
  files: readonly string[],
) {
  if (target !== "folder" && (!active || !/\.md$/i.test(active)))
    throw new Error("请先打开要同步的 Markdown 文档。");
  if (target === "folder" && (!configured || configured === "/"))
    throw new Error("请先在插件设置中选择公式文件夹。");

  const directory = target === "containing" ? parentFolder(active!) : configured;
  const root = directory === "/";
  const markdown = files.filter((path) => /\.md$/i.test(path));
  // A note at the vault root must never implicitly select the entire vault.
  const scope =
    target === "current"
      ? [active!]
      : markdown.filter((path) => (root ? !path.includes("/") : path.startsWith(directory + "/"))).sort();
  if (target === "containing" && !scope.includes(active!))
    throw new Error("当前文档已移动或删除，请重新打开后再试。");
  if (!scope.length) throw new Error("指定文件夹不存在或没有 Markdown 文件，请检查设置。");

  const selected = new Set(scope);
  // Keep checking for duplicate IDs in the configured folder, read-only.
  const guards =
    configured && target !== "folder"
      ? markdown.filter((path) => !selected.has(path) && path.startsWith(configured + "/")).sort()
      : [];
  const folderLabel =
    target === "current"
      ? undefined
      : root
        ? "库根目录（仅本层）"
        : `${targetNames[target]} · ${directory}（含子文件夹）`;
  const confirm =
    target === "containing" &&
    (root || !configured || (directory !== configured && !directory.startsWith(configured + "/")));
  return { scope, guards, folderLabel, confirm };
}
