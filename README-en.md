<p align="center">
  <img src="docs/images/banner.svg" alt="Amos Extension Manager" width="100%" />
</p>

<h1 align="center">Amos Extension Manager</h1>

<p align="center">
  <a href="README.md">简体中文</a> · <strong>English</strong>
</p>

<p align="center">
  An all-in-one community plugin management and workspace enhancement suite for Obsidian Desktop, featuring offline Chinese plugin aliases and notes, on-demand plugin & theme UI translation, fingertip dictionary lookup with neural TTS, GitHub Release notes viewer, settings window size memory, and an animated ASCII aquarium background for empty tabs.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/plugin--id-amos--extension--manager-7c6af7" alt="Plugin ID" />
  <img src="https://img.shields.io/badge/version-1.0.0-38bdf8" alt="Version" />
  <img src="https://img.shields.io/badge/Obsidian-%3E%3D1.14.5-6366f1" alt="Obsidian Minimum Version" />
  <img src="https://img.shields.io/badge/platform-Desktop%20Only-475569" alt="Desktop Only" />
  <img src="https://img.shields.io/badge/license-MIT-10b981" alt="MIT License" />
</p>

---

## Features

### 1. Enhanced Community Plugin Management & Release Notes

Directly upgrades Obsidian's native **Community Plugins** list and left settings sidebar:

- **Chinese Aliases & Card Grid**: Displays Chinese aliases, concise Chinese descriptions, and row indices on installed plugins while keeping the original English description tucked inside a collapsible details block.
- **Filtering, Sorting & Custom Groups**:
  - **Status Filter**: Quickly filter plugins by *All*, *Enabled*, *Disabled*, or *Update Available*.
  - **Independent Sorting**: Sort the settings sidebar and the community plugin list independently by *Default*, *Name A → Z*, *Name Z → A*, *Updated: Newest First*, or *Updated: Oldest First*.
  - **Group Management**: Create, rename, delete, reorder, filter, and collapse custom plugin groups.
  - **Chinese Search**: Search installed plugins by Chinese alias or description in both the sidebar and the plugin list.
- **Update & History Release Notes**:
  - Click the update badge on any outdated plugin to inspect GitHub Release notes across the pending version range.
  - Click the current version number on any plugin card to browse its historical GitHub Releases in a modal.
  - Repository indexes and release notes are cached locally in `release-notes.json` to minimize repeated network requests.
- **Quick Settings Access**: Jump directly to a plugin's settings tab from its enhanced card.

### 2. Plugin Chinese Notes & Offline Built-in Directory

- **10,313 Offline Reference Entries**: Works out of the box with built-in Chinese aliases and descriptions for community plugins (see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for snapshot details and attribution).
- **Clear Display Priority**: `Personal Note > Generated Cache > Built-in Reference > Native Chinese`. Personal notes are never overwritten by batch generation tasks.
- **On-Demand Completion & Editing**: Fill missing aliases and descriptions individually or in batches from the **Plugin Notes** tab using free translation or a configured AI provider, or edit/clear personal notes anytime in a dedicated modal.

### 3. On-Demand Plugin & Theme UI Translation

- **Safe Local AST Scanning**: Powered by bundled [Acorn](https://github.com/acornjs/acorn) to extract UI strings lexically and via AST without executing third-party plugin code.
- **Theme Style Settings Support**: Translate Style Settings options for the currently active Obsidian theme in addition to installed community plugins.
- **Offline Dictionary & Instant Toggle**: Dictionaries are saved locally in `ui-translations.json` for offline reuse. Supports resumable translation, incremental translation for newly added strings after plugin updates, per-plugin Chinese/English toggling, and a global pause/resume switch.
- **Read-Only Legacy Migration**: On first load with no local dictionary present, automatically imports existing `ObsidianBilingualAssistant` desktop dictionaries in read-only mode without modifying original files.

### 4. Fingertip Dictionary Lookup & Neural TTS

- **Two Trigger Modes**: Choose between **Ctrl + Select (Recommended)** and **Direct Select**.
- **Smart Word/Sentence Routing**:
  - English words and short phrases (up to 48 characters and 3 words) query Youdao Dictionary, displaying US/UK phonetics (single or dual) and exam tags (CET4, CET6, TOEFL, Postgraduate, etc.).
  - Unmatched lookups and longer sentences or paragraphs (up to 2,000 characters) automatically fall back to sentence translation.
- **Multiple Sentence Engines**: Supports *Auto* (Youdao first with automatic Microsoft/Tencent fallback for long or non-English text), *Youdao*, *Microsoft (Bing)*, *Tencent TranSmart*, *Google Translate*, or reusing the active provider from **AI Engine Settings**.
- **Flexible TTS & Voice Preview**:
  - Three playback modes: *Smart* (Youdao audio for English words + Microsoft online neural voices for sentences/Chinese, falling back to system TTS offline), *Microsoft Neural Voice (Unified)*, and *System TTS (Offline)*.
  - Configurable US/UK accent, auto-play for words, 5 playback speeds (`0.8x` to `1.2x`), and built-in voice previews for English and Chinese neural voices.
- **Conflict Guard & Legacy Import**: Automatically pauses and warns if the legacy `fingertip-translation` plugin is also enabled, and imports legacy preferences on first enable.

### 5. Unified AI & Machine Translation Engine Settings

Manage all translation backends in one tab with isolated per-provider drafts:

| Category | Supported Providers | Supported Features |
| :--- | :--- | :--- |
| **AI Services** | DeepSeek, Qwen (Beijing), Zhipu GLM, SiliconFlow, Kimi (China), OpenAI, OpenRouter, Ollama (Local), Custom OpenAI-Compatible | UI Translation, Plugin Notes Generation, Fingertip Sentence Translation |
| **Machine Translation** | DeepL, DeepLX | UI Translation, Fingertip Sentence Translation |

- **Secure Secret Storage**: API keys are managed through Obsidian's native `SecretStorage`. Only the Secret ID is stored in `data.json`, never plaintext keys.
- **Model Discovery & Connection Testing**: Fetch available models from compatible providers and verify connectivity via **Save & Test**.

### 6. Settings Window Size Memory & Widescreen Layout

- **Automatic Size & Position Memory**: Remembers the pop-out settings window dimensions and position automatically (default `1200 × 850 px`, customizable width `400–7680 px` and height `300–4320 px`) with one-click reset.
- **Content Width Presets (Instant)**: *Full Width 100% (Default)*, *Follow Window 90%*, or *Official Default 700px Centered*.
- **Sidebar Navigation Width (Instant)**: *Custom Width* (`210–420 px` live slider), *Follow Window 25%*, or *Official Default (capped at 250px)*.

### 7. Empty-Tab ASCII Shark Background

- Renders animated ASCII sharks and schooling fish behind empty workspace tabs (when no note is open), adapting automatically to light and dark themes.
- Real-time preview controls in the **Background Sharks** settings tab: master toggle, interface veil, button-area veil, shark count (`0–12`), shark scale (`0.40×–2.00×`), fish density, speed (`0.20×–3.00×`), grid intensity, static frame mode, and one-click reset to defaults.

---

## Commands

Available from Obsidian's Command Palette (`Ctrl/Cmd + P`):

| Command Name | Command ID | Description |
| :--- | :--- | :--- |
| `重置设置窗口尺寸记忆` | `reset-settings-window-size` | Reset remembered settings window dimensions to configured defaults |
| `管理插件汉化` | `manage-translations` | Open plugin settings directly on the **UI Translation** tab |
| `暂停／恢复已保存汉化` | `toggle-ui` | Globally pause or resume saved plugin and theme UI translations |
| `开启／关闭划词查译` | `toggle-fingertip-translation` | Quickly toggle fingertip dictionary lookup and translation |

---

## Installation

> **Obsidian Desktop Only** · Requires **Obsidian 1.14.5** or later.

### Option 1: Manual Installation via GitHub Releases

1. Download `main.js`, `manifest.json`, and `styles.css` from the latest [GitHub Release](https://github.com/huangchen-byte/obsidian-amos-plugin-management/releases).
2. Create the plugin folder inside your vault:
   ```text
   <your-vault>/.obsidian/plugins/amos-extension-manager/
   ```
3. Copy `main.js`, `manifest.json`, and `styles.css` into that folder.
4. Reload Obsidian, then enable **Amos Extension Manager** under **Settings → Community plugins**.

### Option 2: Install via BRAT

1. Install and enable the **BRAT** community plugin in Obsidian.
2. Open BRAT settings, click **Add Beta plugin**, and enter:
   ```text
   huangchen-byte/obsidian-amos-plugin-management
   ```
3. Enable **Amos Extension Manager** in **Settings → Community plugins**.

### Option 3: Build from Source

Requires **Node.js >= 22**:

```bash
git clone https://github.com/huangchen-byte/obsidian-amos-plugin-management.git
cd obsidian-amos-plugin-management
npm install
npm run build
```

Copy the generated `main.js`, `manifest.json`, and `styles.css` from the repository root into `<your-vault>/.obsidian/plugins/amos-extension-manager/`.

---

## Local Data Files

All local plugin data is stored under `<your-vault>/.obsidian/plugins/amos-extension-manager/`:

| File | Purpose |
| :--- | :--- |
| `data.json` | Engine profiles (Secret IDs only, no plaintext API keys), personal notes, generated cache, groups/sorting state, fingertip, window chrome, and aquarium settings |
| `ui-translations.json` | Cached UI translation dictionaries for installed plugins and active themes |
| `release-notes.json` | Cached GitHub Release notes and community plugin repository index |

---

## Architecture & Development

Source code under `src/` follows a strict unidirectional layered architecture (`L0 → L4`) with zero runtime circular dependencies. See [AGENTS.md](AGENTS.md) for full architectural rules.

```text
src/
├── shared/          # L0 infrastructure: type guards, clock, HTTP/Abort helpers, DOM utils, Obsidian internals
├── builtins.ts      # L0 offline built-in Chinese directory loader (data in builtins-data.json)
├── services/        # L1 provider registry, endpoint/key validation, unified transport
├── management/      # L2 plugin card view, sidebar enhancer, sorting/filtering, group management
├── notes/           # L2 Chinese note model, manifest scanner, AI/translation generator, note editor modal
├── release-notes/   # L2 GitHub Release fetcher, version range parser, release notes modal
├── ui-translator/   # L2 Acorn AST scanner, resumable job runner, Style Settings & DOM localization
├── fingertip/       # L2 selection classifier, Youdao dictionary, sentence engines, TTS & popover
├── window-chrome/   # L2 settings window size memory, content width & sidebar width styles
├── aquarium/        # L2 empty-tab ASCII shark physics simulation and canvas renderer
├── data/            # L3 PluginData aggregation, schema migration & serialized write queue
├── settings/        # L4 settings shell and 6 feature panels
├── styles/          # Modular CSS sources bundled into root styles.css by scripts/build.mjs
└── main.ts          # Plugin entry point and lifecycle orchestration
```

### Development Scripts

```bash
npm run typecheck  # Strict TypeScript type check
npm run lint       # Static dependency boundary & cycle check (scripts/check-boundaries.mjs)
npm run check      # typecheck + lint
npm run build      # Bundle main.js with esbuild and concatenate styles.css
npm run test       # Run Vitest suite (including reproducible build integrity checks)
npm run verify     # Full verification: check + build + test
```

> Root `main.js` and `styles.css` are generated artifacts—do not edit them manually.

---

## Acknowledgments & Third-Party Notices

Parts of the offline Chinese reference dataset, UI translation engine, and AST scanning rely on the following open-source projects (see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for full attribution, commit hashes, and license texts):

- **Built-in Chinese Plugin Directory**: Partially derived from [miaoziguan/obsidian-chinese-plugin-market](https://github.com/miaoziguan/obsidian-chinese-plugin-market) (MIT License).
- **UI Translation & Service Configuration Framework**: Adapted from [Tangerine-Cat888/chinese-ui-translator](https://github.com/Tangerine-Cat888/chinese-ui-translator) (MIT License).
- **AST String Extraction**: Powered by [acorn](https://github.com/acornjs/acorn) (MIT License).

## License

Licensed under the [MIT License](LICENSE).
