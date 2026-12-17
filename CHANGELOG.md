# 1.0.1

修复 Obsidian 官方插件审核自动检查中发现的全部阻断项与规范警告：

- **设置页与样式规范**：移除设置页重复插件名顶栏与已弃用的 `display()`；背景鲨鱼主题取色改用 `setCssStyles`；移除 CSS 中全部 `!important`、`:has()` 与 `clip-path`。
- **DOM 与多窗口安全**：全仓改用 Obsidian `createEl` / `createSvg` 辅助函数，移除 `globalThis`、补齐 `window.setInterval` / `clearInterval` 与强类型无原型字典工具。
- **文件系统访问清理**：移除旧版库外桌面词典 `node:fs` 只读迁移逻辑，完全仅通过 Obsidian `DataAdapter` 访问库内文件。
- **文档与发布溯源**：根目录 `README.md` 切换为英文主文档（中文移至 `README-zh.md`），并在 GitHub Actions 发布工作流中启用 Artifact Attestations 构建溯源签名。

# 1.0.0

Amos Extension Manager（`amos-extension-manager`）首个正式版本发布，面向 Obsidian 桌面端（最低版本 `1.14.5`）提供一站式第三方插件管理与工作区增强能力。

## 核心特性

- **第三方插件管理增强**：卡片网格视图、中文别名与用途说明、可折叠原文说明、状态筛选（全部 / 已启用 / 已禁用 / 待更新）、侧边栏与列表独立排序、自定义分组管理及中文检索。
- **更新说明与历史版本查看**：支持点击待更新标识查看版本区间内的 GitHub Release 说明，点击插件卡片版本号直接查看历史 Release 日志，并自动缓存至本地 `release-notes.json`。
- **插件中文译注与离线内置资料**：内置 10,313 条社区插件中文参考资料，支持 `个人备注 > 生成缓存 > 内置资料 > 原生中文` 优先级，提供单个/批量补全与个人备注弹窗编辑。
- **插件与主题界面按需汉化**：基于 Acorn 本地 AST 安全扫描词条，支持已安装插件与当前主题 Style Settings 汉化，词典离线保存在 `ui-translations.json`，支持断点续译、增量补翻、单插件切换与全局暂停/恢复。
- **划词查译与语音朗读**：支持 `Ctrl + 划选` 与直接划选，单词短语查有道词典（含音标与考试标签），长句段落自动切换多源整句翻译；支持有道单词音频、微软在线神经语音（含中英文音色试听与五档语速）及本机离线 TTS。
- **统一 AI 与机器翻译引擎配置**：预置 DeepSeek、通义千问、智谱 GLM、硅基流动、Kimi、OpenAI、OpenRouter、Ollama、自定义兼容接口以及 DeepL / DeepLX，密钥经由 Obsidian 原生 `SecretStorage` 管理。
- **设置窗口尺寸记忆与宽屏布局**：自动记住设置独立窗口的宽高与位置，提供内容区宽度三档切换与左侧导航栏宽度三档切换。
- **空白标签页背景鲨鱼**：在空白标签页背景渲染自适应亮暗主题的 ASCII 鲨鱼与鱼群，支持滑块即时预览各项参数。
