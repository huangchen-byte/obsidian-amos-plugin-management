<p align="center">
  <img src="docs/images/banner.svg" alt="Amos Extension Manager" width="100%" />
</p>

<h1 align="center">Amos Extension Manager</h1>

<p align="center">
  <strong>简体中文</strong> · <a href="README-en.md">English</a>
</p>

<p align="center">
  面向 Obsidian 桌面端的第三方插件管理增强工具，集成离线中文译注、插件与主题界面按需汉化、划词查译与语音朗读、GitHub Release 更新说明查看、设置窗口尺寸记忆与空白页 ASCII 背景鲨鱼。
</p>

<p align="center">
  <img src="https://img.shields.io/badge/plugin--id-amos--extension--manager-7c6af7" alt="Plugin ID" />
  <img src="https://img.shields.io/badge/version-1.0.0-38bdf8" alt="Version" />
  <img src="https://img.shields.io/badge/Obsidian-%3E%3D1.14.5-6366f1" alt="Obsidian Minimum Version" />
  <img src="https://img.shields.io/badge/platform-Desktop%20Only-475569" alt="Desktop Only" />
  <img src="https://img.shields.io/badge/license-MIT-10b981" alt="MIT License" />
</p>

---

## 核心功能

### 1. 第三方插件管理增强与更新日志查看

在 Obsidian 原生「第三方插件」列表与左侧设置导航栏上直接增强展示与整理能力：

- **中文别名与卡片视图**：为已安装插件补充中文别名、中文用途说明与列表序号，同时保留可折叠的「原文说明」，方便核对官方描述。
- **筛选、排序与自定义分组**：
  - 状态筛选：支持按「全部」「已启用」「已禁用」「待更新」快速过滤。
  - 独立排序：左侧设置导航与插件列表可分别按「默认顺序」「原名 A → Z」「原名 Z → A」「插件更新时间：最新优先 / 最早优先」排序。
  - 分组管理：支持新建、重命名、删除、上下移动分组顺序，以及按分组筛选与折叠。
  - 中文检索：在侧边栏与列表搜索框中均支持使用中文别名与中文说明查找插件。
- **更新说明与历史版本查看**：
  - 插件存在新版本时，可点击更新标识查看对应版本区间内的 GitHub Release 说明。
  - 点击插件卡片上的当前版本号，可直接弹窗查看该插件的历史 Release 更新记录。
  - 仓库索引与更新说明会缓存在本地 `release-notes.json` 中以减少重复网络请求。
- **直达插件设置**：支持从增强卡片直接打开目标插件的设置页。

### 2. 插件中文译注与离线内置资料

- **10,313 条离线中文参考资料**：安装即生效，覆盖主流社区插件的中文别名与用途说明（数据来源与快照信息见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)）。
- **清晰的显示优先级**：`个人备注 > 生成缓存 > 内置资料 > 原生中文`，用户手写的个人备注不会被批量任务自动覆盖。
- **按需补全与手动编辑**：在「插件译注」设置页签中可针对缺失译注的插件执行单个或批量补全（支持免费翻译与已配置的 AI 服务），也可随时弹窗编辑或清空个人备注。

### 3. 插件与主题界面按需汉化

- **本地 AST 安全扫描**：使用内置 [Acorn](https://github.com/acornjs/acorn) 解析第三方插件代码中的界面词条，不执行第三方插件源码。
- **支持主题 Style Settings**：除已安装社区插件外，也可对当前启用主题的 Style Settings 配置项进行汉化。
- **离线词典与无损切换**：汉化词典保存在插件目录的 `ui-translations.json` 中离线复用；支持断点续译、插件更新后「补翻新增」、单插件「启用中文 / 恢复英文」切换以及全局一键暂停或恢复。
- **旧版词典只读迁移**：首次加载且当前目录尚无词典时，自动只读导入旧版 `ObsidianBilingualAssistant` 桌面词典，不改动原文件。

### 4. 划词查译与语音朗读

- **双触发模式**：支持「Ctrl + 划选（推荐）」与「直接划选」。
- **词典与整句智能路由**：
  - 48 字符以内且不超过 3 个词的英文单词或短语自动查询有道词典，支持显示美式 / 英式音标（单音标或双音标）以及 CET4、CET6、TOEFL、考研等考试标签。
  - 查无词典结果或划选长句、段落（2000 字符以内）时，自动切换为整句翻译。
- **多整句翻译源**：支持「自动（有道优先、超长或外语自动回退微软 / 腾讯）」「有道翻译」「微软翻译（Bing）」「腾讯交互翻译」「Google 翻译」以及复用本插件「AI 引擎配置」中的当前服务。
- **多音源朗读与试听**：
  - 支持「智能（单词有道音频 + 句子与中文微软在线神经语音，离线兜底本机 TTS）」「微软在线神经语音（词句统一）」「本机系统 TTS（离线）」三种发音模式。
  - 支持美式 / 英式口音、自动发音、`0.8x` 至 `1.2x` 五档语速，以及多款中英文微软神经音色在线试听。
- **冲突保护与旧配置导入**：检测到旧版 `fingertip-translation` 插件同时启用时自动暂停并提示，避免重复弹窗；首次启用时自动导入旧版偏好设置。

### 5. 统一 AI 与机器翻译引擎配置

在「AI 引擎配置」页签中统一管理翻译后端，各服务商草稿相互隔离：

| 类别 | 支持的服务商 | 适用场景 |
| :--- | :--- | :--- |
| **AI 服务** | DeepSeek、通义千问（北京）、智谱 GLM、硅基流动、Kimi（中国）、OpenAI、OpenRouter、本地模型 Ollama、自定义 OpenAI 兼容接口 | 插件界面汉化、插件译注生成、划词整句翻译 |
| **机器翻译** | DeepL、DeepLX | 插件界面汉化、划词整句翻译 |

- **安全密钥存储**：API Key 通过 Obsidian 原生 `SecretStorage` 管理，插件 `data.json` 中仅保存 Secret ID，不落盘明文密钥。
- **模型拉取与连通性测试**：支持一键获取服务商模型列表，并提供「保存并测试」校验配置是否可用。

### 6. 设置窗口尺寸记忆与宽屏布局

- **窗口尺寸与位置记忆**：拖动独立设置窗口后自动记忆宽高与位置，默认初始尺寸 `1200 × 850 px`（可自定义范围为宽 `400–7680 px`、高 `300–4320 px`），支持一键重置记忆。
- **内容区宽度三档即时切换**：「全宽 100%（默认）」「跟随窗口 90%」「官方默认 700px 居中」。
- **左侧导航宽度三档即时切换**：「自定义宽度（210–420 px 滑块即时预览）」「跟随窗口 25%」「官方默认（封顶 250 px）」。

### 7. 空白标签页背景鲨鱼

- 在没有打开笔记的空白标签页背景中渲染游动的 ASCII 鲨鱼与鱼群，并自动适配当前主题的亮暗配色。
- 在「背景鲨鱼」页签中提供滑块即时预览，可独立调节：启用开关、界面遮罩、按钮区遮罩、鲨鱼数量（`0–12`）、鲨鱼体型（`0.40×–2.00×`）、鱼群密度、游速（`0.20×–3.00×`）、网格浓度、静止画面模式以及一键恢复默认。

---

## 内置命令

可在 Obsidian 命令面板（`Ctrl/Cmd + P`）中直接调用以下命令：

| 命令名称 | 命令 ID | 说明 |
| :--- | :--- | :--- |
| `重置设置窗口尺寸记忆` | `reset-settings-window-size` | 将设置窗口记忆恢复为配置的默认宽高 |
| `管理插件汉化` | `manage-translations` | 打开本插件设置并直接切换到「插件界面汉化」页签 |
| `暂停／恢复已保存汉化` | `toggle-ui` | 全局暂停或恢复已保存的插件与主题界面汉化 |
| `开启／关闭划词查译` | `toggle-fingertip-translation` | 快速开启或关闭划词查译功能 |

---

## 安装方式

> 本插件仅支持 **Obsidian 桌面端**，最低要求版本 **Obsidian 1.14.5**。

### 方式一：通过 GitHub Releases 手动安装

1. 前往本仓库的 [Releases 页面](https://github.com/huangchen-byte/obsidian-amos-plugin-management/releases)，下载最新版本的三个产物文件：`main.js`、`manifest.json`、`styles.css`。
2. 在你的笔记库中创建目录：
   ```text
   <你的笔记库>/.obsidian/plugins/amos-extension-manager/
   ```
3. 将 `main.js`、`manifest.json`、`styles.css` 放入该目录。
4. 重载 Obsidian，进入「设置 → 第三方插件」，启用 **Amos Extension Manager**。

### 方式二：通过 BRAT 安装

1. 在 Obsidian 中安装并启用社区插件 **BRAT**。
2. 打开 BRAT 设置，选择 **Add Beta plugin**，填入仓库地址：
   ```text
   huangchen-byte/obsidian-amos-plugin-management
   ```
3. 安装完成后在「第三方插件」中启用 **Amos Extension Manager**。

### 方式三：从源码本地构建

需要 **Node.js >= 22**：

```bash
git clone https://github.com/huangchen-byte/obsidian-amos-plugin-management.git
cd obsidian-amos-plugin-management
npm install
npm run build
```

构建完成后，将仓库根目录生成的 `main.js`、`manifest.json`、`styles.css` 复制到 `<你的笔记库>/.obsidian/plugins/amos-extension-manager/` 即可。

---

## 本地数据文件说明

所有本机数据均保存在 `<你的笔记库>/.obsidian/plugins/amos-extension-manager/` 目录中：

| 文件名 | 用途 |
| :--- | :--- |
| `data.json` | 引擎配置（仅存 Secret ID，不含明文 API Key）、个人备注、生成缓存、分组与排序偏好、划词查译、设置窗口与背景鲨鱼配置 |
| `ui-translations.json` | 插件与主题的界面汉化词典缓存 |
| `release-notes.json` | GitHub Release 更新说明与社区插件仓库索引缓存 |

---

## 项目架构与开发指南

源码位于 `src/`，采用单向分层架构（L0 → L4），文件级运行时零循环依赖，完整规范见 [AGENTS.md](AGENTS.md)。

```text
src/
├── shared/          # L0 基础设施：类型守卫、时钟、HTTP/Abort 封装、DOM 工具、Obsidian 内部访问器
├── builtins.ts      # L0 离线内置中文资料加载器（数据见 builtins-data.json）
├── services/        # L1 服务商注册表、端点与密钥校验、统一传输层
├── management/      # L2 第三方插件卡片视图、侧边栏增强、排序筛选与分组管理
├── notes/           # L2 插件中文译注模型、清单扫描、AI/翻译生成器与备注弹窗
├── release-notes/   # L2 GitHub Release 抓取、版本区间解析与历史日志弹窗
├── ui-translator/   # L2 Acorn AST 词条扫描、断点续译、主题 Style Settings 与 DOM 局部汉化
├── fingertip/       # L2 划词分类、有道词典、多源整句翻译、TTS 语音朗读与悬浮窗
├── window-chrome/   # L2 设置窗口尺寸记忆、内容与导航宽度样式控制
├── aquarium/        # L2 空白标签页 ASCII 鲨鱼物理模拟与画布渲染
├── data/            # L3 PluginData 聚合解析（含旧版兼容迁移）与串行写入队列
├── settings/        # L4 设置页外壳与 6 个功能页签面板
├── styles/          # 分模块 CSS 源码（由 scripts/build.mjs 拼接为根目录 styles.css）
└── main.ts          # 插件入口装配与生命周期管理
```

### 常用开发命令

```bash
npm run typecheck  # TypeScript 严格类型检查
npm run lint       # 静态依赖边界与循环依赖检查（scripts/check-boundaries.mjs）
npm run check      # typecheck + lint
npm run build      # 使用 esbuild 打包 main.js 并拼接 styles.css
npm run test       # 运行 Vitest 单元测试套件（含构建产物可复现性校验）
npm run verify     # 完整验证：check + build + test
```

> 根目录的 `main.js` 与 `styles.css` 由 `npm run build` 自动生成，请勿手工编辑。

---

## 致谢与第三方许可

本项目的离线中文参考资料、界面汉化模块与运行时 AST 扫描能力整合自以下开源项目，详细来源、提交哈希与完整许可证文本见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)：

- **内置社区插件中文资料**：部分源自 [miaoziguan/obsidian-chinese-plugin-market](https://github.com/miaoziguan/obsidian-chinese-plugin-market)（MIT License）。
- **界面汉化与统一服务配置框架**：迁自 [Tangerine-Cat888/chinese-ui-translator](https://github.com/Tangerine-Cat888/chinese-ui-translator)（MIT License）。
- **AST 词条扫描**：使用 [acorn](https://github.com/acornjs/acorn)（MIT License）。

## 许可证

本项目基于 [MIT License](LICENSE) 开源。
