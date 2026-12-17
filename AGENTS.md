# AGENTS.md — 架构说明与维护规范

本文档定义 **Amos Extension Manager** (`amos-extension-manager`) 的模块分层架构、依赖边界红线与开发验证流程。所有后续维护、重构与新功能开发均须遵守。

---

## 1. 模块分层架构（L0 → L4）

源码位于 `src/`，采用严格单向分层设计，文件级运行时零循环依赖：

| 层级 | 模块目录 / 文件 | 核心职责 | 允许依赖的模块 |
| :--- | :--- | :--- | :--- |
| **L0 基础层** | `src/shared/` | **零业务依赖**基础设施：`guards.ts`（`isRecord`）、`clock.ts`（`Clock`/`defaultClock`/`yieldToUi`）、`http.ts`（`requestWithAbort`/`abortError`/`safeReadJson`）、`dom.ts`（`element`/`createButton`/`setSelectOptions`/`formatDate`）、`obsidian-internals.ts`（宿主内部访问器与可组合 `hookMethod`）、`types.ts`（基础共享接口） | 无（仅允许 `obsidian` 与内置 Web API） |
| **L0 离线资料** | `src/builtins.ts`、`src/builtins-data.json` | 内置离线中文插件别名与说明映射表 | 无 |
| **L1 服务层** | `src/services/` | 服务商注册表（`registry.ts`）、端点/密钥校验与错误脱敏（`validation.ts`）、传输层/模型拉取/机器翻译连通性检测（`transport.ts`） | `shared` |
| **L2 功能域层** | `src/release-notes/` | GitHub Release 抓取、缓存（`store.ts`）、版本范围解析/HTML 清洗（`parser.ts`）与弹窗（`modal.ts`） | `shared` |
| | `src/window-chrome/` | 设置独立窗口尺寸记忆、body 宽度样式类与 CSS 变量注入（`config.ts`、`controller.ts`） | `shared` |
| | `src/ui-translator/` | 插件与主题 Style Settings 按需汉化：词典目录、AST 扫描、进度断点、DOM 局部应用与控制器 | `shared`、`services` |
| | `src/fingertip/` | 划词查译与朗读：`classifier.ts`、`engine-http.ts`、`bing-session.ts`、`youdao.ts`、`sentence-engines.ts`、`router.ts`、`tts-chunker.ts`、`tts.ts`、`popover-highlighter.ts`、`popover.ts`、`controller.ts`、`types.ts` | `shared`、`services` |
| | `src/notes/` | 插件中文译注模型（`model.ts`）、已安装清单扫描（`manifests.ts`）、AI/免费翻译生成器（`generator.ts`）与备注编辑弹窗（`note-editor-modal.ts`） | 运行时：`shared`、`services`、`builtins`<br>仅类型：`data` |
| | `src/management/` | 第三方插件列表增强：`model.ts`、`controls.ts`、`card-view.ts`、`sidebar-enhancer.ts`、`list-toolbar.ts`、`viewport-lock.ts`、`group-manager-modal.ts`、`list-enhancer.ts` | 运行时：`shared`、`notes`、`release-notes`<br>仅类型：`data` |
| **L3 数据聚合层** | `src/data/` | `PluginData` 聚合类型、`parseData`（含 Schema v1→v2 迁移与容错）与串行写入队列 `DataStore`（`store.ts`） | `shared`、`services`、`fingertip`、`management`、`notes`、`window-chrome` |
| **L4 界面与入口层** | `src/settings/` | 设置页外壳（`tab.ts`）、公共 UI 原语（`components.ts`）、纯类型声明（`types.ts`）与 5 个页签面板（`service-panel.ts`、`ui-panel.ts`、`notes-panel.ts`、`fingertip-panel.ts`、`window-panel.ts`） | 运行时：`shared`、`services`、`notes`、`ui-translator`、`window-chrome`、`fingertip`<br>仅类型：`data` |
| | `src/main.ts` | 插件入口类，负责模块装配、命令注册、多窗口文档同步与统一释放 | 全部模块 |

### 样式组织

* 样式源文件统一放在 `src/styles/*.css`，由 `scripts/build.mjs` 按固定顺序拼接生成根目录 `styles.css`。
* **禁止直接手工编辑根目录 `styles.css` 或 `main.js`**；修改源码或样式后必须执行 `npm run build` 重新生成。

---

## 2. 维护红线（架构约束）

以下规则由 `scripts/check-boundaries.mjs` 自动校验（已接入 `npm run lint` 与 `npm run check`）：

1. **禁止跨模块深层导入**：模块间引用必须通过目标模块的桶入口（例如 `from "../notes"`、`from "../services"`、`from "../shared"`），不得直接导入兄弟模块的内部子文件（如 `../notes/model`）。
2. **禁止 `shared/` 反向依赖业务层**：任何跨功能域共享的类型守卫、时钟、HTTP 封装、DOM 工具与宿主适配代码都应下沉至 `src/shared/`。
3. **禁止文件级运行时循环依赖**：功能域模块需要引用 `PluginData` 等上层聚合类型时，必须使用 `import type`。
4. **新增模块必须同步登记分层规则**：在 `src/` 下新增顶层模块目录时，必须提供 `index.ts` 桶导出，并在 `scripts/check-boundaries.mjs` 的 `MODULE_RULES` 中声明允许的依赖集合。
5. **统一宿主内部 API 访问与 Hook**：
   * 访问 `app.setting`、`app.plugins`、`app.customCss`、`workspace.floatingSplit` 时，使用 `src/shared/obsidian-internals.ts` 的类型化访问器，避免散落 `as unknown as` 断言。
   * 拦截 Obsidian 内部方法（如 `app.setting.open` / `close`）必须使用 `hookMethod`，保证多控制器挂载与卸载互不覆盖。
6. **统一 HTTP 请求封装**：需要超时控制或 `AbortSignal` 取消的请求优先复用 `src/shared/http.ts` 的 `requestWithAbort` 与 `safeReadJson`。
7. **保持设置页 UI 复用**：卡片、折叠区、冲突横幅、筛选胶囊工具栏、任务进度条与插件磁贴优先复用 `src/settings/components.ts`。
8. **数据持久化向前兼容**：修改 `PluginData` 或模块配置结构时，确保旧版 `data.json` 能经由 `parseData` 安全加载，绝不静默丢弃用户的个人备注、分组或密钥引用。

---

## 3. 常用命令与交付检查

每次改动提交前，须确保以下校验全部通过：

```bash
npm run lint       # 静态依赖边界校验（循环依赖、跨模块深层导入、分层规则）
npm run typecheck  # TypeScript 严格类型检查（tsc --noEmit）
npm run check      # typecheck + lint
npm run build      # 打包 main.js 与拼接 styles.css
npm run test       # 运行 Vitest 单元测试套件（含构建产物可复现性校验）
npm run verify     # 完整验证：check + build + test
```

* 修改 `src/` 或 `src/styles/` 后必须运行 `npm run build` 并一并提交更新后的 `main.js` / `styles.css`（`tests/build-integrity.test.ts` 与 CI 会验证构建产物与源码严格一致）。
* 新功能或缺陷修复应同步补充或更新 `tests/` 下的对应单元测试。
* **打包后同步部署至本机 Obsidian**：执行 `npm run build` 后，若目标目录 `D:\Sync\AmosNote\.obsidian\plugins\amos-extension-manager\` 存在，直接将根目录生成的 `main.js`、`manifest.json`、`styles.css` 复制更新到该目录（禁止覆盖或删除其中的 `data.json`、`ui-translations.json`、`ui-progress-*.json` 等本机用户数据文件）。
