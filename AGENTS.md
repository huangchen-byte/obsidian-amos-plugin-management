# AGENTS.md — 架构说明与维护规范

本文档定义 **Amos Extension Manager** (`amos-extension-manager`) 的模块分层架构、依赖边界红线与开发验证流程。所有后续维护、重构与新功能开发均须遵守。

---

## 1. 模块分层架构（L0 → L4）

源码位于 `src/`，采用严格单向分层设计，文件级运行时零循环依赖：

* **L0 基础与离线资料**：`src/shared/`（零业务依赖基础设施，仅允许依赖 `obsidian` 与内置 Web API）、`src/builtins.ts` 与 `src/builtins-data.json`（内置离线中文插件别名与说明映射表）。
* **L1 服务层**：`src/services/`（服务商注册表、端点与密钥校验、传输层与机器翻译连通性检测）。
* **L2 功能域层**：`src/release-notes/`（更新日志抓取与弹窗）、`src/window-chrome/`（设置窗口尺寸与布局）、`src/aquarium/`（空白页背景鲨鱼与鱼群动画）、`src/ui-translator/`（插件与主题界面按需汉化）、`src/fingertip/`（划词查译与朗读）、`src/notes/`（插件中文译注）、`src/management/`（第三方插件列表增强）。
* **L3 数据聚合层**：`src/data/`（`PluginData` 聚合类型、`parseData` 迁移容错与串行写入队列 `DataStore`）。
* **L4 界面与入口层**：`src/settings/`（设置页外壳、公共 UI 原语与各页签面板）、`src/main.ts`（插件入口、模块装配、命令注册与释放）。

各模块允许的运行时依赖与 `import type` 依赖集合，统一以 `scripts/check-boundaries.mjs` 中的 `MODULE_RULES` 为唯一准绳。

---

## 2. 维护红线（架构约束）

1. **模块依赖边界（由 `npm run lint` 调用 `scripts/check-boundaries.mjs` 自动校验）**：跨模块引用必须走目标模块的 `index.ts` 桶入口（禁止深层导入内部子文件）；`src/shared/` 禁止反向依赖业务模块；功能域引用 `PluginData` 等上层聚合类型必须使用 `import type` 以保持文件级运行时零循环依赖；新增 `src/` 顶层模块目录必须提供 `index.ts` 并在 `MODULE_RULES` 中登记允许依赖集合。
2. **统一宿主内部 API 访问与 Hook**：
   * 访问 `app.setting`、`app.plugins`、`app.customCss`、`workspace.floatingSplit` 时，使用 `src/shared/obsidian-internals.ts` 的类型化访问器，避免散落 `as unknown as` 断言。
   * 拦截 Obsidian 内部方法（如 `app.setting.open` / `close`）必须使用 `hookMethod`，保证多控制器挂载与卸载互不覆盖。
3. **统一 HTTP 请求封装**：需要超时控制或 `AbortSignal` 取消的请求优先复用 `src/shared/http.ts` 的 `requestWithAbort` 与 `safeReadJson`。
4. **保持设置页 UI 复用**：卡片、折叠区、冲突横幅、筛选胶囊工具栏、任务进度条与插件磁贴优先复用 `src/settings/components.ts`。
5. **数据持久化向前兼容**：修改 `PluginData` 或模块配置结构时，确保旧版 `data.json` 能经由 `parseData` 安全加载，绝不静默丢弃用户的个人备注、分组或密钥引用。

---

## 3. 常用命令与交付检查

* **提交前完整验证**：运行 `npm run verify`（依次执行 `tsc --noEmit`、`scripts/check-boundaries.mjs`、`scripts/build.mjs` 与 Vitest 测试套件；单项脚本见 `package.json` 的 `scripts` 字段）。
* **构建产物与样式维护**：禁止直接手工编辑根目录 `main.js` 或 `styles.css`。样式源文件位于 `src/styles/*.css`，新增样式文件须同步登记到 `scripts/build.mjs` 的 `STYLE_FILES` 数组；修改 `src/` 或 `src/styles/` 后必须运行 `npm run build` 并一并提交更新后的 `main.js` 与 `styles.css`（`tests/build-integrity.test.ts` 与 CI 会验证构建产物与源码严格一致）。
* 新功能或缺陷修复应同步补充或更新 `tests/` 下的对应单元测试。
* **打包后同步部署至本机 Obsidian**：执行 `npm run build` 后，若目标目录 `D:\Sync\AmosNote\.obsidian\plugins\amos-extension-manager\` 存在，直接将根目录生成的 `main.js`、`manifest.json`、`styles.css` 复制更新到该目录（禁止覆盖或删除其中的 `data.json`、`ui-translations.json`、`ui-progress-*.json` 等本机用户数据文件）。
