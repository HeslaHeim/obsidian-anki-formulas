import { Modal, Notice, setIcon, type App } from "obsidian";
import { confirmSource, totals, type Plan, type Row } from "./sync";
import { CONTENT } from "./types";
import { formats, fieldName } from "./kinds";

const labels = { create: "新增", update: "更新", same: "一致", protected: "已保护", error: "错误" };

function details(container: HTMLElement, row: Row, onChoice?: () => void) {
  const { update, keep, conflict } = row.merge;
  const kind = row.block?.kind ?? "formula";
  const name = (field: string) => fieldName(kind, field);
  const hasDiff = update.length || keep.length || conflict.length;
  const card = container.createEl("details", { cls: `af-row af-row-${row.status}` });
  const head = card.createEl("summary");
  const label = row.status === "same" && hasDiff ? "保留" : labels[row.status];
  head.createSpan({ cls: "af-operation", text: label });
  const title = head.createDiv({ cls: "af-row-title" });
  title.createEl("strong", { text: row.title });
  title.createEl("small", {
    text:
      (row.block ? formats[kind].name + " · " : "") + row.path + (row.line ? ` · 第 ${row.line} 行` : ""),
  });
  if (conflict.length) head.createSpan({ cls: "af-conflict", text: `${conflict.length} 处冲突` });
  else if (keep.length) head.createSpan({ cls: "af-kept", text: "保留手改" });
  const body = card.createDiv({ cls: "af-row-body" });
  if (row.message) body.createEl("p", { text: row.message });
  if (row.repaired) body.createEl("p", { text: `已补齐 ${row.repaired} 个缺失附件。` });
  if (row.confirmation && onChoice) {
    if (row.confirmation.ids?.length) {
      body.createEl("small", { text: "可能的原 ID。请与备份或 Anki 中的 FormulaID 核对。" });
      body.createEl("pre", {
        text: row.confirmation.ids.map((id) => `<!-- anki-formula: ${id} -->`).join("\n"),
      });
    }
    const choice = body.createEl("label", { cls: "af-approve" });
    const box = choice.createEl("input", { type: "checkbox" });
    box.checked = row.status !== "protected";
    box.dataset.sourceId = row.id;
    choice.createSpan({ text: row.confirmation.label });
    box.onchange = () => {
      confirmSource(row, box.checked);
      onChoice();
    };
  }
  if (row.status === "create" && row.local && row.block) {
    body.createEl("p", { text: `牌组 · ${row.local.deck}　标签 · ${row.local.deck.replace(/\s+/g, "_")}` });
    for (const key of CONTENT.slice(1)) {
      const content = row.block.text[key];
      if (content && row.local.values[key]) {
        body.createEl("small", { text: name(key) });
        body.createEl("pre", { text: content });
      }
    }
  }
  if (update.length && row.status !== "protected")
    body.createEl("p", { text: "安全更新 · " + update.map(name).join("、") });
  if (keep.length) body.createEl("p", { text: "保留 Anki · " + keep.map(name).join("、") });
  if (conflict.length)
    body.createEl("p", { cls: "af-conflict", text: "两端不一致，跳过 · " + conflict.map(name).join("、") });
  if (row.id && (row.block?.id || row.done)) body.createEl("small", { text: "FormulaID · " + row.id });
  for (const field of [...conflict, ...keep, ...update]) {
    const item = body.createEl("details", { cls: "af-diff" });
    item.createEl("summary", { text: name(field) + " · 查看两端内容" });
    if (row.block && field in row.block.text) {
      item.createEl("small", { text: "Obsidian 原文" });
      item.createEl("pre", { text: row.block.text[field as keyof typeof row.block.text] || "（空）" });
    }
    for (const [where, value] of [
      ["Obsidian 转换后", row.local?.values[field]],
      ["Anki", row.remote?.values[field]],
    ]) {
      item.createEl("small", { text: where });
      item.createEl("pre", { text: value || "（空）" });
    }
    if (conflict.includes(field) && row.local) {
      item.createEl("button", { text: "复制转换后的 HTML" }).onclick = async () => {
        try {
          await navigator.clipboard.writeText(row.local!.values[field]);
          new Notice("已复制。请核对后再粘贴到 Anki 的 HTML 编辑器。");
        } catch {
          new Notice("无法访问剪贴板，请手动选择上方内容。");
        }
      };
    }
  }
  if (
    row.status === "error" ||
    row.status === "protected" ||
    conflict.length ||
    (row.confirmation && onChoice)
  )
    card.open = true;
}

export class Review extends Modal {
  private release?: (yes: boolean) => void;
  constructor(
    app: App,
    private plan: Plan,
    private folderLabel: string | undefined,
    private first: boolean,
  ) {
    super(app);
  }
  show(): Promise<boolean> {
    return new Promise((resolve) => {
      this.release = resolve;
      this.open();
    });
  }
  onOpen() {
    this.modalEl.addClass("af-review");
    const { contentEl: el, plan } = this;
    el.empty();
    const counts = totals(plan);
    const done = plan.completed;
    const checksMedia = plan.rows.some(
      (row) =>
        row.status !== "protected" &&
        row.status !== "error" &&
        CONTENT.some((k) => row.merge.equal.includes(k) && row.local?.media[k]?.length),
    );
    const decks = new Set(
      plan.rows.filter((row) => row.status === "create" && row.local).map((row) => row.local!.deck),
    );
    this.setTitle(done ? "同步结果" : "同步预览");
    el.createDiv({
      cls: "af-target",
      text: [
        this.folderLabel ? `${this.folderLabel} · ${counts.files} 个文档` : plan.scope[0],
        plan.binding ? `本机 Anki · ${plan.binding.profile}` : "",
        decks.size === 1 ? `新卡 → ${[...decks][0]}` : decks.size ? `新卡 → ${decks.size} 个牌组` : "",
      ]
        .filter(Boolean)
        .join("　/　"),
    });
    if (this.folderLabel) {
      const files = el.createEl("details", { cls: "af-file-list" });
      files.createEl("summary", { text: "查看文档清单" });
      const paths = files.createDiv();
      for (const path of plan.scope) paths.createDiv({ text: path });
    }
    const stats = el.createDiv({ cls: "af-stats" });
    for (const [name, value] of [
      ["新增", counts.create],
      ["更新", counts.update],
      ["未改卡片", counts.same],
      ["保留字段", counts.keep],
      ["冲突字段", counts.conflict],
      ["受保护", counts.protected],
      ["错误", counts.error],
    ] as const) {
      const stat = stats.createDiv();
      if (value && (name === "冲突字段" || name === "错误")) stat.addClass("af-conflict");
      stat.createEl("strong", { text: String(value) });
      stat.createEl("small", { text: name });
    }
    if (!plan.rows.length) {
      el.createEl("p", { text: "未识别到卡片。左键点 Σ 选择公式、知识点或代码模板，填写后保存。" });
    }
    if (!done && plan.binding) {
      const lines = ["预览尚未写入。"];
      if (this.first) lines.push("首次同步会绑定上方 Anki 配置，请确认目标。");
      if (counts.create) lines.push("新卡标题下会写入隐藏 ID，必要时创建笔记类型和学科牌组。");
      lines.push("只更新安全字段，不删除卡片。");
      if (checksMedia) lines.push("确认后也会补齐两端相同字段中缺失的图片和音频。");
      el.createEl("p", { cls: "af-help", text: lines.join("") });
    }
    if (!done && plan.newKinds?.length)
      el.createEl("p", {
        cls: "af-style-info",
        text: `首次创建${plan.newKinds.map((kind) => "「" + formats[kind].name + "」").join("、")}笔记类型。请核对下方识别到的卡片。`,
      });
    if (plan.appearance === "upgrade") {
      el.createEl("p", {
        cls: "af-style-info",
        text: done
          ? "已更新默认卡片外观。"
          : "确认后将为原版公式卡加入代码高亮配色。旧版有序列表和无序列表会沿用紧凑排版，1.0 版还会补上背面搜索按钮和蓝色分区标题。",
      });
    } else if (plan.appearance === "custom") {
      el.createEl("p", { cls: "af-help", text: "检测到自定义模板或样式。保留现有卡片外观，仅同步内容。" });
    }
    if (counts.conflict)
      el.createEl("p", {
        cls: "af-help",
        text: "冲突字段已跳过。展开查看两端内容，手动合并成一致后再次同步。其他安全字段可以照常写入。",
      });
    if (counts.repaired)
      el.createEl("p", { cls: "af-help", text: `已从本地补齐 ${counts.repaired} 个缺失附件。` });
    if (!done && plan.rows.some((row) => row.confirmation))
      el.createEl("p", {
        cls: "af-style-info",
        text: "请核对来源。未勾选的可疑条目会跳过，其他卡片可照常同步。",
      });
    const rows = el.createDiv({ cls: "af-rows" });
    const refresh = () => {
      const top = rows.scrollTop;
      const sourceId = rows.querySelector<HTMLInputElement>(".af-approve input:focus")?.dataset.sourceId;
      this.onOpen();
      const updated = el.querySelector<HTMLElement>(".af-rows");
      if (updated) updated.scrollTop = top;
      if (sourceId)
        updated
          ?.querySelector<HTMLInputElement>(`input[data-source-id="${sourceId}"]`)
          ?.focus({ preventScroll: true });
    };
    for (const row of plan.rows) details(rows, row, done ? undefined : refresh);
    const actions = el.createDiv({ cls: "af-actions" });
    const allow = !done && plan.binding && counts.create + counts.update + counts.same > 0;
    actions.createEl("button", { text: done || !allow ? "关闭" : "取消" }).onclick = () => this.close();
    if (allow) {
      const button = actions.createEl("button", {
        cls: "mod-cta af-apply",
        text:
          plan.appearance === "upgrade"
            ? "同步并更新外观"
            : counts.create + counts.update
              ? "同步安全字段"
              : checksMedia
                ? "核对记录和附件"
                : "核对同步记录",
      });
      button.onclick = () => {
        this.release?.(true);
        this.release = undefined;
        this.close();
      };
    }
  }
  onClose() {
    this.release?.(false);
    this.release = undefined;
    this.contentEl.empty();
  }
}

export function progressNotice() {
  const text = document.createDocumentFragment();
  setIcon(text.createSpan(), "refresh-cw");
  const status = text.createSpan({ text: " 正在读取卡片…" });
  const notice = new Notice(text, 0);
  return {
    update: (message: string) => {
      status.textContent = " " + message;
    },
    hide: () => notice.hide(),
  };
}
