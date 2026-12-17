import {
  FuzzySuggestModal,
  Notice,
  PluginSettingTab,
  Setting,
  type App,
  type TextComponent,
  type TFolder,
} from "obsidian";
import { Anki, loopback } from "./anki";
import { searchLink, subjectFor } from "./render";
import { errorText } from "./types";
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
    new Setting(el).setName("公式与学科").setHeading();
    let folder: TextComponent;
    new Setting(el)
      .setName("公式文件夹")
      .setDesc("含子文件夹。留空时仅可同步当前文档。")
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
    new Setting(el)
      .setName("父牌组")
      .setDesc("新卡将按文件名归入学科牌组，例如 数理::光学。已有卡片不移牌组。")
      .addText((t) =>
        t.setValue(draft.rootDeck).onChange((v) => {
          draft.rootDeck = v;
        }),
      );
    new Setting(el)
      .setName("插入时的标题层级")
      .setDesc("只影响新插入的公式块。同步时识别二至五级公式标题。")
      .addDropdown((d) =>
        d
          .addOptions({ "2": "二级 ##", "3": "三级 ###", "4": "四级 ####", "5": "五级 #####" })
          .setValue(String(draft.heading))
          .onChange((v) => {
            draft.heading = Number(v);
          }),
      );
    new Setting(el)
      .setName("搜索网址")
      .setDesc("使用 HTTPS，保留一个 {query}。只有点击卡片上的放大镜时才会访问。")
      .addText((t) =>
        t.setValue(draft.search).onChange((v) => {
          draft.search = v;
        }),
      );
    new Setting(el)
      .setName("同步前预览")
      .setDesc("关闭后，“同步”命令可直接写入安全字段。首次绑定和单独预览命令仍会弹窗。")
      .addToggle((t) =>
        t.setValue(draft.previewFirst).onChange((v) => {
          draft.previewFirst = v;
        }),
      );

    new Setting(el).setName("本机 AnkiConnect").setHeading();
    new Setting(el)
      .setName("端口")
      .setDesc("固定为 127.0.0.1。请沿用已有配置，无需更改安全设置。")
      .addText((t) =>
        t.setValue(String(draft.port)).onChange((v) => {
          draft.port = Number(v);
        }),
      );
    new Setting(el)
      .setName("API 密钥（可选）")
      .setDesc("仅在 AnkiConnect 已启用密钥时填写。只保留到插件卸载或重启。")
      .addText((t) => {
        t.inputEl.type = "password";
        t.inputEl.autocomplete = "off";
        t.setValue(key).onChange((v) => {
          key = v;
        });
      });
    const result = el.createDiv({
      cls: "af-connection",
      text: binding ? `已绑定 · ${binding.profile}` : "尚未绑定。首次同步时确认 Anki 用户。",
    });
    new Setting(el)
      .setName("使用以上设置")
      .addButton((b) =>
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
      )
      .addButton((b) =>
        b
          .setButtonText("保存设置")
          .setCta()
          .onClick(async () => {
            try {
              draft.folder = folderPath(this.app, draft.folder);
              draft.rootDeck = draft.rootDeck.trim();
              draft.search = draft.search.trim();
              searchLink(draft.search, "光学");
              subjectFor("光学.md", draft.rootDeck);
              loopback(draft.port, key);
              await this.owner.configure({ ...draft }, key);
              folder.setValue(draft.folder);
              new Notice("公式同步设置已保存。");
            } catch (e) {
              new Notice(errorText(e), 9000);
            }
          }),
      );
  }
}
