import {
  FuzzySuggestModal,
  Modal,
  Notice,
  PluginSettingTab,
  Setting,
  type App,
  type TFile,
  type TextComponent,
  type TFolder,
} from "obsidian";
import { Anki, loopback } from "./anki";
import { searchLink } from "./render";
import { deckName, subjectFor } from "./decks";
import { errorText, type Settings } from "./types";
import { folderPath } from "./vault";
import type FormulaPlugin from "./main";

class Folders extends FuzzySuggestModal<TFolder> {
  constructor(
    app: App,
    private select: (path: string) => void,
  ) {
    super(app);
    this.setPlaceholder("搜索公式文件夹");
  }
  getItems() {
    return this.app.vault.getAllFolders(false);
  }
  getItemText(item: TFolder) {
    return item.path;
  }
  onChooseItem(item: TFolder) {
    this.select(item.path);
  }
}

class Decks extends FuzzySuggestModal<string> {
  constructor(
    app: App,
    profile: string,
    private names: string[],
    private select: (deck: string) => void,
  ) {
    super(app);
    this.setPlaceholder(`搜索「${profile}」的牌组`);
  }
  getItems() {
    return this.names;
  }
  getItemText(item: string) {
    return item;
  }
  onChooseItem(item: string) {
    this.select(item);
  }
}

// Listing decks must be deliberate. Opening settings never starts a connection.
function deckPicker(
  row: Setting,
  owner: FormulaPlugin,
  settings: Settings,
  key: () => string,
  select: (deck: string) => void,
) {
  row.addButton((b) =>
    b.setButtonText("从 Anki 选择").onClick(async () => {
      b.setDisabled(true).setButtonText("读取中…");
      try {
        const client = new Anki(loopback(settings.port, key()));
        const { profile, decks } = await client.listDecks(owner.state.binding);
        if (!row.settingEl.isConnected) return;
        if (!decks.length) throw new Error("没有可选牌组，可以直接输入新名称。");
        new Decks(owner.app, profile, decks, select).open();
      } catch (e) {
        new Notice(`${errorText(e)} 可直接输入牌组名，或在高级设置检查连接。`, 10000);
      } finally {
        b.setButtonText("从 Anki 选择").setDisabled(false);
      }
    }),
  );
}

export class FileDeckModal extends Modal {
  constructor(
    private owner: FormulaPlugin,
    private file: TFile,
  ) {
    super(owner.app);
  }
  onOpen() {
    const settings = this.owner.state.settings;
    const fallback = subjectFor(this.file.path, settings.rootDeck).deck;
    this.setTitle("指定 Anki 牌组");
    this.modalEl.addClass("af-file-deck");
    this.contentEl.createEl("p", { text: `只影响「${this.file.name}」的新卡。已有卡片保留原牌组。` });
    const row = new Setting(this.contentEl).setName("新卡放入");
    let field: TextComponent;
    const preview = () => {
      row.setDesc(
        field.getValue().trim() ? "直接使用这个牌组，不追加学科名。" : `跟随默认规则 → ${fallback}`,
      );
    };
    row.addText((t) => {
      field = t;
      t.setPlaceholder(fallback)
        .setValue(settings.fileDecks[this.file.path] ?? "")
        .onChange(preview);
    });
    const select = (deck: string) => {
      field.setValue(deck);
      preview();
    };
    preview();
    deckPicker(row, this.owner, settings, () => this.owner.key, select);
    new Setting(this.contentEl)
      .addButton((b) => b.setButtonText("恢复默认").onClick(() => select("")))
      .addButton((b) => b.setButtonText("取消").onClick(() => this.close()))
      .addButton((b) =>
        b
          .setButtonText("保存")
          .setCta()
          .onClick(async () => {
            b.setDisabled(true);
            try {
              if (this.app.vault.getFileByPath(this.file.path) !== this.file)
                throw new Error("文档已变化，请重新打开牌组设置。");
              const value = field.getValue().trim();
              const exact = value ? deckName(value) : undefined;
              await this.owner.configureDeck(this.file.path, exact);
              this.close();
              new Notice(
                `新卡牌组 · ${exact ?? subjectFor(this.file.path, this.owner.state.settings.rootDeck).deck}`,
              );
            } catch (e) {
              new Notice(errorText(e), 8000);
            } finally {
              b.setDisabled(false);
            }
          }),
      );
  }
  onClose() {
    this.contentEl.empty();
  }
}

export class FormulaSettings extends PluginSettingTab {
  constructor(
    app: App,
    private owner: FormulaPlugin,
  ) {
    super(app, owner);
  }
  display() {
    const el = this.containerEl;
    el.empty();
    el.addClass("af-settings");
    const draft = { ...this.owner.state.settings };
    let key = this.owner.key;
    const binding = this.owner.state.binding;
    new Setting(el).setName("公式同步").setHeading();
    let folder: TextComponent;
    new Setting(el)
      .setName("公式文件夹")
      .setDesc("用于「同步指定文件夹」，包含子文件夹。留空也能同步当前文档和所在文件夹。")
      .addText((t) => {
        folder = t;
        t.setPlaceholder("选择库内文件夹")
          .setValue(draft.folder)
          .onChange((v) => {
            draft.folder = v;
          });
      })
      .addButton((b) =>
        b.setButtonText("选择").onClick(() => {
          new Folders(this.app, (path) => {
            folder.setValue(path);
            draft.folder = path;
          }).open();
        }),
      );
    const parent = new Setting(el).setName("默认父牌组");
    let root: TextComponent;
    const preview = (v: string) => {
      draft.rootDeck = v;
      try {
        parent.setDesc(`光学.md → ${subjectFor("光学.md", v).deck}。仅影响新卡。`);
      } catch {
        parent.setDesc("输入名称或从 Anki 选择，例如 数理。");
      }
    };
    parent.addText((t) => {
      root = t;
      t.setPlaceholder("数理").setValue(draft.rootDeck).onChange(preview);
    });
    preview(draft.rootDeck);
    deckPicker(
      parent,
      this.owner,
      draft,
      () => key,
      (v) => {
        root.setValue(v);
        preview(v);
      },
    );

    const advanced = el.createEl("details", { cls: "af-advanced" });
    advanced.createEl("summary", { text: "高级设置" });
    new Setting(advanced)
      .setName("插入时的标题层级")
      .setDesc("适用于新插入的公式、知识点和代码。同步时识别二至五级标题。")
      .addDropdown((d) =>
        d
          .addOptions({ "2": "二级 ##", "3": "三级 ###", "4": "四级 ####", "5": "五级 #####" })
          .setValue(String(draft.heading))
          .onChange((v) => {
            draft.heading = Number(v);
          }),
      );
    new Setting(advanced)
      .setName("搜索网址")
      .setDesc("使用 HTTPS，保留一个 {query}。只有点击卡片上的放大镜时才会访问。")
      .addText((t) =>
        t.setValue(draft.search).onChange((v) => {
          draft.search = v;
        }),
      );
    new Setting(advanced)
      .setName("同步前预览")
      .setDesc(
        "首次同步、出现冲突或错误、有受保护条目时始终预览。同步库根目录或指定范围外的文件夹也会先预览。",
      )
      .addToggle((t) =>
        t.setValue(draft.previewFirst).onChange((v) => {
          draft.previewFirst = v;
        }),
      );

    new Setting(advanced).setName("本机 AnkiConnect").setHeading();
    new Setting(advanced)
      .setName("端口")
      .setDesc("固定为 127.0.0.1。请沿用已有配置，无需更改安全设置。")
      .addText((t) =>
        t.setValue(String(draft.port)).onChange((v) => {
          draft.port = Number(v);
        }),
      );
    new Setting(advanced)
      .setName("API 密钥（可选）")
      .setDesc("仅在 AnkiConnect 已启用密钥时填写。只保留到插件卸载或重启。")
      .addText((t) => {
        t.inputEl.type = "password";
        t.inputEl.autocomplete = "off";
        t.setValue(key).onChange((v) => {
          key = v;
        });
      });
    const result = advanced.createDiv({
      cls: "af-connection",
      text: binding ? `已绑定 · ${binding.profile}` : "尚未绑定。首次同步时确认 Anki 用户。",
    });
    new Setting(advanced).addButton((b) =>
      b.setButtonText("只读检查连接").onClick(async () => {
        b.setDisabled(true);
        try {
          const target = await new Anki(loopback(draft.port, key)).inspect(binding);
          result.setText(`连接成功 · ${target.profile}（未写入）`);
        } catch (e) {
          result.setText(errorText(e));
        } finally {
          b.setDisabled(false);
        }
      }),
    );
    new Setting(el)
      .setDesc(binding ? `已绑定 · ${binding.profile}` : "首次同步将请你确认 Anki 用户和目标牌组。")
      .addButton((b) =>
        b
          .setButtonText("保存设置")
          .setCta()
          .onClick(async () => {
            try {
              draft.folder = folderPath(this.app, draft.folder);
              draft.rootDeck = deckName(draft.rootDeck);
              draft.search = draft.search.trim();
              searchLink(draft.search, "光学");
              loopback(draft.port, key);
              await this.owner.configure({ ...draft }, key);
              folder.setValue(draft.folder);
              root.setValue(draft.rootDeck);
              new Notice("公式同步设置已保存。");
            } catch (e) {
              new Notice(errorText(e), 9000);
            }
          }),
      );
  }
}
