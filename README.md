# CodeNovel

> 将本地 TXT / Markdown 小说自然融入真实 Python 代码结构的 Visual Studio Code 混合式阅读插件。

## 项目介绍

**CodeNovel** 是一款运行在原生 VS Code 编辑器中的本地小说阅读插件。与传统独立小说阅读器或侧边栏 WebView 阅读插件不同，CodeNovel 通过 VS Code 虚拟文档（`codenovel://`）与自定义语言模式（`codenovel-python`），将小说章节渲染为结构完整的 Python 代码文件，把正文内容按可配置比例穿插为 `# ` 注释与合法 Docstring。

它主要解决以下问题：
- **原生编辑器体验**：100% 复用当前 VS Code 主题、语法高亮、代码折叠与编辑器交互，无需切换到风格割裂的 WebView 窗口。
- **零诊断干扰**：使用专属语言 ID `codenovel-python`（委托内置 `source.python` TextMate 语法），避免 Pylance、Flake8 等 Python 语言服务对小说内容产生语法错误波浪线。
- **工作区零污染**：所有导入的小说分章、缓存与阅读进度均保存在 VS Code 扩展独立存储目录（`globalStorageUri`），绝不写入当前代码工作区，也不修改原始小说文件，纯本地运行、无外部网络请求。

---

## 核心功能

- **小说导入与解析**
  - 支持本地 `.txt`、`.md`、`.markdown` 文件导入。
  - 自动处理混合换行符（CRLF / CR / LF），支持 Markdown 标题分章与围栏代码块保护；对无明确章节标题的长文本自动切分虚拟章节，并通过原文全覆盖校验保证内容无遗漏。
- **多编码自动检测**
  - 支持 UTF-8、UTF-8 BOM、UTF-16LE（含/无 BOM）、UTF-16BE（含/无 BOM）、GBK 与 GB18030。
  - 遇到中/低置信度编码时提供前 200 字符预览并支持手动指定编码；自动拦截空文件与二进制文件。
- **Python 代码与中文小说混排**
  - 内置 10 套工程领域 Python 模块模板，基于确定性 PRNG（FNV-1a + Mulberry32）与 Shuffle Bag 调度生成，保证同章节类名唯一、相邻方法骨架不重复。
  - 支持配置代码行占比（`0.20`～`0.90`，默认 `0.65`），相同配置下生成结果 100% 可复现；支持一键重新生成当前章节随机布局。
- **中文智能排版优化**
  - 支持全角/半角/Emoji（含 ZWJ、区域指示旗帜、组合附加符）字素切分与视觉宽度计算。
  - 支持中文标点避头尾禁则、英文单词边界保护与防孤字短行，内置 `compact`、`standard`、`comfort` 三种预设。
  - 支持通过显式授权命令向 `[codenovel-python]` 写入或清除独立字体/字号/行高/字距设置，不修改全局 `editor.*`、`[python]` 或工作区 `.vscode/settings.json`。
- **书架与章节管理**
  - 活动栏独立 **CodeNovel Bookshelf** 视图展示书籍、章节列表与当前阅读进度，状态栏实时显示书名、章节与预设。
  - 支持上一章、下一章、快速跳转章节、删除书架记录（不删源文件）以及重新导入小说（内容变化时执行 3 级阅读进度迁移）。
- **阅读进度保存与恢复**
  - 基于原文游标坐标记录阅读位置，滚动与光标移动防抖保存，支持原子写入与 Last-Write-Wins 冲突保护。
  - 切换布局预设、行宽、代码比例或重启 VS Code 后，通过坐标映射精准恢复定位。
- **老板键与本地存储缓存**
  - 支持老板键（`Escape` 一键刷盘保存进度、关闭所有 CodeNovel 虚拟标签页并切回真实代码文件；`Escape Escape` 快速恢复上次阅读）。
  - 支持启动自动恢复上次阅读（`codenovel.autoOpenLastRead`）、损坏 JSON 自动隔离至 `corrupted/` 目录，以及 5 条目内存 LRU 章节缓存与下一章空闲预取。

---

## 界面展示

> 当前仓库尚未附带真实运行截图（待补充）。

建议在桌面 VS Code 按 `F5` 启动后补充以下截图：
1. **代码与小说混排效果**：在原生编辑器中打开 `codenovel://` 虚拟文档，展示 Python 语法高亮与 `# ` 注释/Docstring 混排。
2. **中文排版效果**：展示 `compact` / `standard` / `comfort` 预设或独立排版样式下的折行与标点对齐效果。
3. **书架与章节管理界面**：展示左侧活动栏 `CodeNovel` 书架树视图与底部状态栏章节信息。
4. **阅读进度恢复 / 老板键效果**：展示切换布局预设后的精准定位恢复，或老板键切回真实代码文件的效果。

---

## 技术实现

项目采用纯 TypeScript 实现，核心领域层（解析、排版、生成、存储）与 VS Code API 解耦（通过 `src/ports/` 接口隔离）：

| 模块目录 | 职责说明 |
|---|---|
| `src/core/` | 编码检测（`encodingDetector.ts`）、TXT/Markdown 解析与覆盖校验（`novelParser.ts`）、小说/章节管理（`novelManager.ts`、`chapterManager.ts`）、坐标映射与跨布局进度恢复（`coordinateMapper.ts`、`readingProgress.ts`）、Python 词法校验器（`pythonLexicalVerifier.ts`） |
| `src/formatter/` | 字素切分（`Intl.Segmenter` + 降级状态机）、全角/半角/Emoji 宽度计算、中文禁则标点与智能折行引擎（`textWrapper.ts`、`layoutEngine.ts`） |
| `src/generator/` | 确定性种子与缓存键计算（`seedManager.ts`）、10 套 Python 模板与 Shuffle Bag 调度（`templateManager.ts`、`templates/pythonTemplates.ts`）、混排引擎与代码生成器（`mixingEngine.ts`、`codeGenerator.ts`） |
| `src/storage/` | 原子 JSON 写入与损坏文件隔离（`atomicFile.ts`）、分章持久化（`novelStorage.ts`）、LWW 进度持久化（`progressStorage.ts`）、内存 LRU 缓存（`cacheStorage.ts`） |
| `src/providers/` | `TextDocumentContentProvider` 虚拟文档提供器（`codenovel://book/<novelId>/chapter-XXXX.py`）与空闲预取 |
| `src/config/` | VS Code 配置读取与 `[codenovel-python]` 独立排版安全助手（`configManager.ts`、`typographyHelper.ts`） |
| `src/commands/` & `src/ui/` | 13 个插件命令注册、书架 TreeView 与状态栏组件 |

---

## 安装与使用

### 环境要求

- **VS Code**：`^1.85.0`
- **Node.js**：推荐 `20.x` 或更高版本（开发与测试环境）

### 本地开发与测试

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

### 调试运行

1. 在 VS Code 中打开本项目根目录。
2. 按 **`F5`** 启动 Extension Development Host（会自动执行 `npm: build` 任务）。
3. 在左侧活动栏点击 **CodeNovel** 书架图标，点击顶部 `+` 按钮导入本地 `.txt` 或 `.md` 小说。

### 安装 VSIX 包

若本地已构建或获取到 `.vsix` 安装包，可通过以下任一方式安装：
- 命令行安装：
  ```bash
  code --install-extension codenovel-1.0.0.vsix
  ```
- 界面安装：在 VS Code 扩展面板点击右上角 `...` → **从 VSIX 安装（Install from VSIX...）**，选择 `.vsix` 文件。

### 命令与快捷键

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

### 主要配置项

可在 VS Code 设置中搜索 `codenovel` 进行配置：
- `codenovel.autoOpenLastRead`（默认 `true`）：启动 VS Code 时自动打开上次阅读位置
- `codenovel.layoutPreset`（默认 `standard`）：排版预设（`compact` / `standard` / `comfort`）
- `codenovel.codeRatio`（默认 `0.65`，范围 `0.20`～`0.90`）：代码行占非空总行数的目标比例
- `codenovel.minCharsPerLine` / `codenovel.maxCharsPerLine`（默认 `14` / `20`）：单行小说注释目标汉字数范围
- `codenovel.typography.*`：独立字体、字号、字重、行高、字距、折行模式与最大列宽（需运行 `Apply Independent Typography` 后生效于 `[codenovel-python]`）

### 本地数据存储与清理

- 导入后的分章数据与进度存储在 VS Code 扩展专属 `globalStorageUri`（Windows 通常为 `%APPDATA%\Code\User\globalStorage\codenovel.codenovel\`）。
- 删除书架书籍或卸载插件均**不会**删除原始 TXT / Markdown 文件；如需彻底清理本地副本，可手动删除上述扩展存储目录。

---

## 项目说明

CodeNovel is a personal project developed with AI-assisted coding tools. The project has been tested and used in its development environment.

## 许可证

本项目基于 [MIT License](./LICENSE) 开源，Copyright (c) 2026 Hansleo214。
