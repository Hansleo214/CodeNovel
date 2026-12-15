# CodeNovel

> 将本地 TXT / Markdown 小说自然融入真实 Python 代码结构的 Visual Studio Code 混合式阅读插件。

**CodeNovel** 是一款运行在原生 VS Code 编辑器中的本地小说阅读插件。与传统独立小说阅读器或侧边栏 WebView 阅读插件不同，CodeNovel 通过 VS Code 只读虚拟文档（`codenovel://`）与专属语言模式（`codenovel-python`），将小说章节渲染为结构完整的 Python 代码文件，把正文内容按可配置比例自然穿插为 `# ` 注释与合法 Docstring。

它主要解决以下问题：
- **原生编辑器体验**：100% 复用当前 VS Code 主题、Python 语法高亮、代码折叠与编辑器交互，无需切换到风格割裂的 WebView 窗口。
- **零诊断干扰**：使用专属语言 ID `codenovel-python`（委托内置 `source.python` TextMate 语法），避免 Pylance、Flake8 等 Python 语言服务对小说内容产生语法错误波浪线。
- **工作区零污染**：所有导入的小说分章、缓存与阅读进度均保存在 VS Code 扩展独立存储目录（`globalStorageUri`），绝不写入当前代码工作区，也不修改原始小说文件，纯本地运行、无外部网络请求。

---

## 核心功能

- **小说导入与解析**：支持本地 `.txt`、`.md`、`.markdown` 文件导入；自动处理混合换行符（CRLF / CR / LF），支持 Markdown 标题分章与围栏代码块保护；对无明确章节标题的长文本自动切分虚拟章节，并通过原文全覆盖校验保证内容无遗漏。
- **多编码自动检测**：支持 UTF-8、UTF-8 BOM、UTF-16LE（含/无 BOM）、UTF-16BE（含/无 BOM）、GBK 与 GB18030；遇到中/低置信度编码时提供前 200 字符预览并支持手动指定编码；自动拦截空文件与二进制文件。
- **Python 代码与中文小说混排**：内置 10 套工程领域 Python 模块模板，基于确定性 PRNG（FNV-1a + Mulberry32）与 Shuffle Bag 调度生成，保证同章节类名唯一、相邻方法骨架不重复；支持配置代码行占比（`0.20`～`0.90`，默认 `0.65`），相同配置下生成结果 100% 可复现；支持一键重新生成当前章节随机布局。
- **中文智能排版优化**：支持全角/半角/Emoji（含 ZWJ、区域指示旗帜、组合附加符）字素切分与视觉宽度计算；支持中文标点避头尾禁则、英文单词边界保护与防孤字短行，内置 `compact`、`standard`、`comfort` 三种预设；支持通过显式授权命令向 `[codenovel-python]` 写入或清除独立字体/字号/行高/字距设置，不修改全局 `editor.*`、`[python]` 或工作区 `.vscode/settings.json`。
- **阅读进度保存与恢复**：基于原文游标坐标记录阅读位置，滚动与光标移动防抖保存，支持原子写入与 Last-Write-Wins 冲突保护；切换布局预设、行宽、代码比例或重启 VS Code 后，通过坐标映射精准恢复定位。
- **老板键与本地存储缓存**：支持老板键（`Escape` 一键刷盘保存进度、关闭所有 CodeNovel 虚拟标签页并切回真实代码文件；`Escape Escape` 快速恢复上次阅读）；支持启动自动续读（`codenovel.autoOpenLastRead`）、损坏 JSON 自动隔离至 `corrupted/` 目录，以及 5 条目内存 LRU 章节缓存与下一章空闲预取。

---

## 实际运行效果

### 1. 核心阅读界面（Python 代码与中文小说混排）

在 VS Code 原生编辑器中以 `codenovel-python` 模式打开章节虚拟文档，与真实 `.py` 文件标签页并排展示，保留原生深色主题、行号与 Python 语法高亮：

![CodeNovel 核心阅读界面](./docs/images/codenovel-main-interface.jpg)

### 2. 小说与章节管理界面（Bookshelf 侧边栏）

在左侧活动栏点击 **CodeNovel** 图标打开书架视图，查看已导入书籍、总章节数、各章节标题与字数，点击顶部 `+` 即可导入本地小说：

![CodeNovel 书架与章节管理界面](./docs/images/codenovel-novel-management.png)

### 3. 命令面板与功能入口

在 VS Code 命令面板（`Ctrl+Shift+P` / `Cmd+Shift+P`）输入 `CodeNovel` 即可查看全部已注册命令与快捷键：

![CodeNovel 命令面板](./docs/images/codenovel-command-palette.png)

### 4. 插件配置界面

在 VS Code 设置中搜索 `CodeNovel`，可直观调整启动续读、代码占比、排版预设、每行汉字数及独立排版参数：

![CodeNovel 设置界面](./docs/images/codenovel-settings.png)

---

## 小说与章节管理

- **书架视图**：左侧活动栏 `CodeNovel: Bookshelf` 以树形结构展示每本小说及其全部章节，悬停/右键书籍条目支持 **重新导入（Reimport）** 与 **删除书籍（Delete）**；底部状态栏实时显示当前书名、章节进度与排版预设，点击状态栏可快速跳转章节。
- **无损重新导入与进度迁移**：重新导入已存在的书籍时，若内容未变则保留原有分章与进度；若内容发生变动，则执行 3 级阅读进度迁移（章节标题匹配 → 段落前缀匹配与代理项对齐 → 安全回退章首）。
- **本地存储与数据隔离**：
  - 导入后的分章数据与进度存储在 VS Code 扩展专属 `globalStorageUri`（Windows 通常为 `%APPDATA%\Code\User\globalStorage\codenovel.codenovel\`）。
  - 删除书架书籍或卸载插件均**不会**删除原始 TXT / Markdown 文件；如需彻底清理本地缓存副本，可手动删除上述扩展存储目录。

---

## 安装方法

### 插件使用环境要求

- **VS Code**：`^1.85.0`
- 普通用户直接安装 `.vsix` 插件包即可使用，**无需在电脑上安装 Node.js**。

### 方式一：安装 `.vsix` 安装包（推荐终端用户）

若已获取或本地构建了 `.vsix` 文件，可通过以下任一方式安装：
- **命令行安装**：
  ```bash
  code --install-extension codenovel-1.0.0.vsix
  ```
- **VS Code 界面安装**：打开扩展面板（`Ctrl+Shift+X`），点击右上角 `...` → **从 VSIX 安装（Install from VSIX...）**，选择 `.vsix` 文件。

### 方式二：从源码本地运行调试（开发者）

参见下方 [开发环境与本地构建](#开发环境与本地构建) 章节。

---

## 快速开始

1. 安装并启用 **CodeNovel** 扩展后，点击 VS Code 左侧活动栏的 **CodeNovel** 书架图标。
2. 点击书架标题栏的 **`+`** 按钮（或命令面板执行 `CodeNovel: Import Novel (TXT / Markdown)`），选择本地 `.txt` 或 `.md` 小说文件。
3. 若文件编码置信度较低，在弹出窗口中预览文本并确认编码，导入完成后将自动打开章节虚拟文档开始阅读。
4. 使用 `Ctrl+Right` / `Ctrl+Left` 切换下一章 / 上一章；按 `Escape` 一键触发老板键隐藏并切回真实代码文件，连按两次 `Escape` 恢复阅读。

---

## 命令与快捷键

| 命令 | 默认快捷键 | 说明 |
|---|---|---|
| `CodeNovel: Import Novel (TXT / Markdown)` | — | 导入本地 TXT / Markdown 小说 |
| `CodeNovel: Continue Reading` | `Escape Escape`（仅老板键隐藏后生效） | 继续上次阅读 |
| `CodeNovel: Open Chapter` | — | 打开指定章节 |
| `CodeNovel: Next Chapter` | `Ctrl+Right`（在 CodeNovel 文档中） | 切换到下一章 |
| `CodeNovel: Previous Chapter` | `Ctrl+Left`（在 CodeNovel 文档中） | 切换到上一章 |
| `CodeNovel: Jump to Chapter` | — | 快速搜索并跳转到指定章节 |
| `CodeNovel: Switch Layout Preset` | — | 切换 `compact` / `standard` / `comfort` 排版预设 |
| `CodeNovel: Regenerate Current Chapter` | — | 更换种子重新生成当前章节混排结果 |
| `CodeNovel: Apply Independent Typography` | — | 显式授权将独立排版配置写入 `[codenovel-python]` |
| `CodeNovel: Clear Independent Typography` | — | 清除由插件托管的 `[codenovel-python]` 排版配置 |
| `CodeNovel: Reimport Novel` | — | 重新导入小说并尝试迁移阅读进度 |
| `CodeNovel: Delete Novel` | — | 从书架移除书籍（不会删除原始本地文件） |
| `CodeNovel: Boss Key (Hide & Switch to Real Code)` | `Escape`（在 CodeNovel 文档中） | 保存进度、关闭虚拟标签并切回真实代码文件 |

---

## 配置说明

可在 VS Code 设置中搜索 `codenovel` 进行配置：

| 配置项 | 默认值 | 说明 |
|---|---|---|
| `codenovel.autoOpenLastRead` | `true` | 启动 VS Code 时自动打开上次阅读位置 |
| `codenovel.language` | `"python"` | 混排目标编程语言（当前支持 `python`） |
| `codenovel.layoutPreset` | `"standard"` | 排版预设：`compact`（紧凑）/ `standard`（标准）/ `comfort`（舒适） |
| `codenovel.codeRatio` | `0.65` | 代码行占非空总行数的目标比例（范围 `0.20`～`0.90`） |
| `codenovel.minCharsPerLine` | `14` | 单行小说注释目标最小汉字数（范围 `8`～`40`） |
| `codenovel.maxCharsPerLine` | `20` | 单行小说注释目标最大汉字数（范围 `10`～`50`） |
| `codenovel.typography.fontFamily` | `""` | `[codenovel-python]` 独立字体（留空继承全局） |
| `codenovel.typography.fontSize` | `0` | `[codenovel-python]` 独立字号（`0` 继承全局，范围 `0`～`48`） |
| `codenovel.typography.fontWeight` | `""` | `[codenovel-python]` 独立字重（留空继承全局） |
| `codenovel.typography.lineHeight` | `0` | `[codenovel-python]` 独立行高（`0` 继承全局，范围 `0`～`100`） |
| `codenovel.typography.letterSpacing` | `0` | `[codenovel-python]` 独立字距（范围 `-5`～`20`） |
| `codenovel.typography.wordWrap` | `"bounded"` | 折行模式：`bounded` / `on` / `off` |
| `codenovel.typography.maxTextWidth` | `72` | 折行最大视觉列宽，含缩进（范围 `40`～`160`） |

> 注：修改 `codenovel.typography.*` 后，需执行 `CodeNovel: Apply Independent Typography` 并显式确认，插件才会将其写入用户设置中的 `[codenovel-python]` 作用域，绝不改动全局 `editor.*`、`[python]` 或工作区设置。

---

## 项目架构

项目采用纯 TypeScript 实现，核心领域层（解析、排版、生成、存储）与 VS Code API 通过 `src/ports/` 接口完全解耦：

| 模块目录 | 职责说明 |
|---|---|
| `src/core/` | 编码检测（`encodingDetector.ts`）、TXT/Markdown 解析与覆盖校验（`novelParser.ts`）、小说/章节管理（`novelManager.ts`、`chapterManager.ts`）、坐标映射与跨布局进度恢复（`coordinateMapper.ts`、`readingProgress.ts`）、Python 词法校验器（`pythonLexicalVerifier.ts`） |
| `src/formatter/` | 字素切分（`Intl.Segmenter` + 降级状态机）、全角/半角/Emoji 视觉宽度计算、中文禁则标点与智能折行引擎（`textWrapper.ts`、`layoutEngine.ts`） |
| `src/generator/` | 确定性种子与缓存键计算（`seedManager.ts`）、10 套 Python 模板与 Shuffle Bag 调度（`templateManager.ts`、`templates/pythonTemplates.ts`）、混排引擎与代码生成器（`mixingEngine.ts`、`codeGenerator.ts`） |
| `src/storage/` | 原子 JSON 写入与损坏文件隔离（`atomicFile.ts`）、`novelId` 白名单与路径边界校验（`pathSafety.ts`）、分章持久化（`novelStorage.ts`）、LWW 进度持久化（`progressStorage.ts`）、内存 LRU 缓存（`cacheStorage.ts`） |
| `src/providers/` | 章节 URI 安全解析（`chapterUri.ts`）、`TextDocumentContentProvider` 虚拟文档提供器（`novelDocumentProvider.ts`）与下一章空闲预取 |
| `src/config/` | VS Code 配置读取（`configManager.ts`）与 `[codenovel-python]` 独立排版安全助手（`typographyHelper.ts`） |
| `src/commands/` & `src/ui/` | 13 个插件命令注册（`registerCommands.ts`）、书架 TreeView（`novelTreeProvider.ts`）与状态栏组件（`statusBar.ts`） |

---

## 开发环境与本地构建

### 开发环境要求

- **Node.js**：推荐 **Node.js 24**（项目开发、本地构建与 GitHub Actions CI 均基于 Node.js 24）
- **VS Code**：`^1.85.0`

### 常用开发命令

在项目根目录下执行（命令均与 `package.json` 中 `scripts` 一致）：

```bash
# 安装依赖
npm install

# TypeScript 类型检查
npm run typecheck

# 运行 Vitest 单元测试
npm test

# 编译输出到 dist/
npm run build
```

其他开发脚本：
- `npm run watch`：监听 TypeScript 源码并增量编译
- `npm run test:watch`：监听模式运行 Vitest 测试

### 本地调试运行

1. 在 VS Code 中打开本项目根目录。
2. 按 **`F5`** 启动 Extension Development Host（自动执行 `npm: build` 任务）。
3. 在新打开的窗口中点击左侧活动栏 **CodeNovel** 图标导入并体验插件。

---

## 测试与 CI

- **单元测试**：项目基于 Vitest 编写了 12 个单元测试文件（共 60 个测试用例），覆盖编码检测、TXT/Markdown 解析、字素切分与中文排版、确定性 Python 混排与词法校验、坐标映射与跨布局进度恢复、原子存储与缓存、独立排版隔离以及 `novelId` / 存储路径安全边界。
- **持续集成**：仓库配置了 [GitHub Actions CI](./.github/workflows/ci.yml)，在 `push` 与 `pull_request` 时自动在 **Ubuntu（`ubuntu-latest`）** 和 **Windows（`windows-latest`）** 双平台的 **Node.js 24** 环境下执行 `npm ci`、`npm run typecheck`、`npm test` 与 `npm run build`。

---

## 项目说明与 License

CodeNovel is a personal project developed with AI-assisted coding tools. The project has been tested and used in its development environment.

本项目基于 [MIT License](./LICENSE) 开源，Copyright (c) 2026 Hansleo214。
