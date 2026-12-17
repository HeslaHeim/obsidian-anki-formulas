# 公式同步 · Anki

作者 **Red（OpenAI Codex）**

在 Obsidian 按学科写公式，在桌面 Anki 里复习。插件只在你下达命令时连接这台电脑的 AnkiConnect。每条公式对应一条笔记、一张卡。

[下载安装包](https://github.com/HeslaHeim/obsidian-anki-formulas/releases/download/v1.0.1/anki-formulas-1.0.1.zip) · [完整示例、源码与校验文件](https://github.com/HeslaHeim/obsidian-anki-formulas/releases/tag/v1.0.1) · [卡片预览](docs/images/phone-pair.png)

## 从这里开始

1. 解压 `anki-formulas-1.0.1.zip`，把整个 `anki-formulas` 文件夹复制到目标库的 `.obsidian/plugins/` 下。目录里应直接看见 `main.js`、`manifest.json`、`styles.css`。完整版的 `release/` 目录也包含此安装包。
2. 在 Obsidian 的第三方插件列表中启用 **公式同步 · Anki**。打开桌面 Anki，切换到你打算使用的用户配置，确认已启用 [AnkiConnect](https://ankiweb.net/shared/info/2055492159)。
3. 打开插件设置，点 **选择**，选定公式文件夹。点 **只读检查连接**，确认显示的配置名，然后点 **保存设置**。保留现有端口、密钥及安全设置。
4. 在 `光学.md` 的空白行按 `Ctrl+P`，执行 **插入公式块**。填入名称和公式，保存。首次建议执行 **预览当前文档**，核对目标和变更后点击 **同步安全字段**。

```markdown
### 折射定律

$$
n_1 \sin \theta_1 = n_2 \sin \theta_2
$$

**推导**

界面两侧的切向波矢相等。

**笔记**

角度从法线量起。
```

推导、笔记连同标签行都可以省去。二至五级标题均可用。默认插入三级标题，这样二级标题可以留给章节。标题下直接写数学式或嵌入图片即可。文件名决定新卡的学科，例如 `光学.md` 会得到牌组与标签 `数理::光学`。

## 需要知道的保护机制

- 预览不写入。首次确认同步会在新公式标题下插入一行隐藏的 `FormulaID` 注释，并把同步基准存入插件目录下的 `data.json`。请保留并备份它们。移动或改名时连同注释一起移动。
- 同一字段在两边都改过时，插件保留 Anki 内容并显示冲突，继续处理其他安全字段。反复执行不会清除冲突。没有自动删除、重建已删卡或远程同步命令。
- 卡片使用内置 MathJax，媒体从 Anki 媒体库加载。右上放大镜只有在点按时才访问你设置的 HTTPS 搜索引擎。

## 文档与示例

- [使用指南](docs/使用指南.md) 说明文件夹、写法、冲突处理和恢复步骤。
- [可重复插入的模板](templates/公式块.md) 与 [完整光学示例](examples/光学.md) 可直接复制，示例图片请一起复制。
- [验收记录](docs/验收记录.md) 包含桌面联调、模拟视口结果和实机检查清单。
- [方案与取舍](docs/设计说明.md) 记录参考插件、字段归属和同步算法。
- [构建与隔离测试](docs/开发与测试.md) 面向维护者。

![窄屏深色正反面，基于桌面 Anki 生成的 HTML 模拟](docs/images/phone-pair.png)
