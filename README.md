# 公式同步 · Anki

在 Obsidian 写公式，保存后点左侧的图层按钮，就能在 Anki 复习。每条公式生成一条笔记、一张卡。插件只在你主动操作时连接这台电脑的 AnkiConnect。

[下载安装包](https://github.com/HeslaHeim/obsidian-anki-formulas/releases/download/v1.1.2/anki-formulas-1.1.2.zip) · [源码、示例及校验文件](https://github.com/HeslaHeim/obsidian-anki-formulas/releases/tag/v1.1.2) · [使用指南](docs/使用指南.md) · [卡片预览](docs/images/phone-pair.png)

## 从这里开始

1. 解压 `anki-formulas-1.1.2.zip`，将整个 `anki-formulas` 文件夹放到目标库的 `.obsidian/plugins/` 里。**从旧版升级时，保留原有的 `data.json`。**
2. 在 Obsidian 的第三方插件列表中启用 **公式同步 · Anki**。打开桌面 Anki，切换到你打算使用的用户配置，确认已启用 [AnkiConnect](https://ankiweb.net/shared/info/2055492159)。
3. 在[设置](docs/images/settings.png)里选择**公式文件夹**。默认父牌组为 `数理`，也可从 Anki 选择。点 **保存设置**。使用密钥或自定义端口时再展开「高级设置」。
4. 在 `光学.md` 里写下方的公式，或按 `Ctrl+P` 选择 **插入公式块**。保存后点左侧图层按钮，首次核对 Anki 用户和目标牌组，再确认同步。

```markdown
### 折射定律

$$
n_1 \sin \theta_1 = n_2 \sin \theta_2
$$

**推导**

界面两侧的切向波矢相等。

**笔记**

> [!tip]- 角度怎么量？
> 入射角和折射角都从**法线**量起。
```

推导和笔记都可以省去。公式标题支持二至五级，默认插入三级标题，二级标题可以留给章节。加粗、删除线、高亮、文字颜色、[多级列表](docs/images/list-spacing.png)、代码块、行间空白和可折叠 Callout 的写法见[波动光学示例](examples/波动光学.md)和[卡面效果](docs/images/phone-rich-open.png)。

## 牌组怎么选

- **按学科自动分类**。`光学.md` 的新卡默认进入 `数理::光学`，卡面左上角显示「光学」。
- **单独指定一个文档**。在文件列表右键点文档 → [指定 Anki 牌组](docs/images/file-deck.png)。选择或输入完整牌组名，保存后直接放进该牌组。想改回按学科分类，点「恢复默认」并保存。
- 只有新卡使用新设置。已有卡片保留原来的牌组、标签和复习进度。

## 需要知道的保护机制

- 预览不写入。首次确认同步会在新公式标题下插入一行隐藏的 `FormulaID` 注释，并把同步基准存入插件目录下的 `data.json`。请保留并备份它们。移动或改名时连同注释一起移动。
- 遇到[来源待核对](docs/images/source-check.png)时，先确认原件在哪里。恢复备份时可以找回原 ID。复制公式做新卡时，只删副本的 ID 行。
- 列表里的代码示例不会生成卡片。[代码块缺少结束符](docs/images/parse-warning.png)时，按提示行号补全后再同步，其他文档可以继续。
- 同一字段在两边都改过时，插件保留 Anki 内容并显示冲突，继续处理其他安全字段。反复执行不会清除冲突。没有自动删除、重建已删卡或远程同步命令。
- 卡片使用内置 MathJax，媒体从 Anki 媒体库加载。两端字段一致但附件丢失时，再同步一次即可从库内原件补齐。正反面右上角的放大镜都只在点按时搜索公式名。
- 从 1.0 或 1.1.0 升级时，在预览里确认[同步并更新外观](docs/images/appearance.png)，已有卡片也会使用紧凑的列表排版。自行改过的卡片模板和样式会保留。

## 文档与示例

- [使用指南](docs/使用指南.md) 说明文件夹、写法、冲突处理和恢复步骤。
- [可重复插入的模板](templates/公式块.md) 与 [完整光学示例](examples/光学.md) 可直接复制，示例图片请一起复制。
- [验收记录](docs/验收记录.md) 包含桌面联调、模拟视口结果和实机检查清单。
- [方案与取舍](docs/设计说明.md) 记录参考插件、字段归属和同步算法。
- [构建与隔离测试](docs/开发与测试.md) 面向维护者。

![窄屏深色正反面，基于桌面 Anki 生成的 HTML 模拟](docs/images/phone-pair.png)
