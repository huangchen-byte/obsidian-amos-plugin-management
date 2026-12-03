# 0.9.0

- Add on-demand UI translation for installed community plugins and active theme Style Settings (derived from `chinese-ui-translator`), storing offline dictionaries (`ui-translations.json`) and resumable progress files in the plugin directory without modifying plugin or theme source files.
- Take over settings-window size memory and layout width controls (content width presets and left navigation width slider) in a dedicated `设置窗口` settings tab.
- Show the active group name and plugin count in the installed-list stats row, and stack card update and install dates onto two lines for clearer alignment.
- Refactor the plugin from a single `src/plugin.js` file into modular TypeScript domains under `src/`, split stylesheets into `src/styles/*.css` bundled deterministically by `scripts/build.mjs`, and migrate tests to Vitest (60 tests across 11 suites).
- Fix multi-version release notes modal navigation layout (`.pzn-release-stage.has-nav` and `.pzn-actions`), modal form styling classes, duplicate `#pzn-settings-window-vars` style cleanup on popout windows and unload, card update badge DOM cleanup on unload, and sort dropdown truncation in narrow windows.

# 0.8.0

- Rename the plugin to Amos Extension Manager. The plugin ID stays `plugin-zh-notes`, so existing settings, notes, groups and API keys keep working.
- Remove the settings-page translation feature entirely: the translation icon is gone from the settings sidebar, along with the built-in and supplementary dictionaries, the DOM rewriting and the per-plugin toggles. The plugin now only translates plugin names and descriptions.
- Leave any existing `uiTranslations` data in `data.json` untouched — it is no longer read, but it is not deleted either.
- Publish `main.js`, `manifest.json` and `styles.css` as release assets so the plugin can be installed and updated by Obsidian and BRAT.

# 0.7.0

- Read pending updates inside Obsidian: click the `↑ vX` badge or the new button beside the native Update button to see that version's GitHub release notes, rendered as Markdown. Falls back to the Atom feed when the API is rate limited and caches the result locally.
- Add a toolbar to the installed list: search across original names, Chinese aliases and descriptions; a status filter with counts; a group filter; and a group manager for renaming, reordering and deleting groups.
- Fix filtering so plugins outside the selected group are hidden, instead of only reordering the current group.
- Number plugins in the settings sidebar and installed list according to the current sort, and show the original name above the Chinese alias.
- Show install and update times on each card. Update time now uses the newer modification time of `manifest.json` and `main.js` rather than the plugin folder timestamp.
- Replace the two folder-creation-time sort options with plugin update time, newest and oldest first, so plugins that have not been updated for a long time are easy to spot.
- Keep cards in the same row the same height and stop card controls from wrapping into extra rows in narrow windows.
- Rewrite the README for the current feature set and replace the outdated screenshots.

# 0.6.7

- Keep the settings translation popover inside the active Settings modal so it shares the modal stacking context, with a body fallback outside modal pages.
- Retain the existing optional free translation service, offline references, AI translation, and personal notes. Service-side free quota limits still apply.

# 0.6.6

- Let free translation fill missing Chinese plugin names as well as descriptions, while keeping original names visible.
- Include plugins with an existing Chinese description but no Chinese name in the completion list; reuse existing descriptions to save translation quota.
- Preserve personal notes and existing Chinese aliases. Keep completed descriptions when name translation fails, and explain untranslated brand names or abbreviations in the editor.
- Update completion labels and help text. Continue using the existing translation service with no additional providers or dependencies.
- Translate supported third-party plugin settings labels in place. Include offline labels for Calendar, Dataview, Templater, Advanced Tables, and Outliner, with per-plugin original/Chinese switching and optional completion for newly visible labels.
- Expand offline Chinese plugin references to 10,314 entries using the 2026-11-13 official catalog and download-statistics snapshot. This covers all 10,253 listed plugins with more than 10 downloads and retains 61 earlier references outside that selection.
- Preserve personal aliases and descriptions ahead of offline references. The 560 newly added references were drafted with machine translation and checked for common terminology errors; they have not all received individual semantic review.
- Number plugins in the settings sidebar and installed list according to the current sort order; update list numbers after filtering and grouping. Add an option to hide disabled plugins from the installed list.

# 0.6.5

- Update 8,833 offline Chinese plugin aliases and descriptions from the supplied revised translation list, while retaining previously reviewed overrides and personal notes.
- Remove the repeated Obsidian review-status sentence from remaining offline descriptions.
- Correct additional product names, technical terms, and unclear aliases, including Granola, Kindle, MathVoice, and video aspect ratios.
- Retain the plugin-list sorting and viewport fixes published in 0.6.4.

# 0.6.4

- Keep the installed-plugin list at the same position after confirming uninstall from a native icon button.
- Continue viewport restoration briefly after Obsidian removes the plugin row.

# 0.6.3

- Keep the installed-plugin list in place when uninstalling a plugin, including after the confirmation dialog closes.
- Preserve the sidebar scroll position during the resulting list update.

# 0.6.2

- Expand offline Chinese references from 6,329 to 9,754 entries, covering all 9,741 plugins with more than 10 cumulative downloads in the 2026-11-02 official-directory snapshot and retaining 13 earlier references outside that selection.
- Add 3,425 descriptions and aliases written from official plugin introductions, with consistent Obsidian terms and preserved service requirements; keep personal notes and generated caches as higher-priority data.
- Remove repeated original names from displayed aliases, retain inline accented aliases in the installed list, and simplify the sidebar sorting label.
- Hide generated-source status rows in the installed list and omit recognized repetitive description tails; original saved data and editor provenance remain available.
- Retry untranslated multiword names by translating their parts, normalize Vault terminology, preserve an existing alias when translation fails, and report partial completion explicitly.
- Add coverage and translation regression checks. No new runtime dependencies; desktop Obsidian 1.14.5 or newer remains required.

# 0.6.1

- Rename the plugin to Extension Index (插件索引) while keeping the existing plugin ID and user data.

# 0.6.0

- Show each installed plugin's original name and Chinese alias on separate lines in the settings sidebar.
- Add independent name and plugin-folder creation-time sorting for the sidebar and installed list.
- Add manual groups, group assignment, collapse, and alias-aware search to the installed list.
- Keep the current plugin row in place when an enable/disable action redraws the native settings list.
- Preserve existing notes and settings. Folder creation time is not an installation timestamp and may change after copying or restoring a vault.

# 0.5.2

- Fix clean-environment build verification: keep the authoritative source in `src/plugin.js` and generate `main.js` deterministically with no added dependencies.
- Add a regression test that rebuilds with no existing runtime asset.
- Preserve plugin behavior, offline reference data, personal notes, and API settings.

# 0.5.1

Initial community-directory submission. Community installation becomes available after directory approval.

- Add Chinese aliases, explanations, and editable personal notes to the native installed-plugin list.
- Include 6,329 offline reference entries, optional anonymous translation, and configurable AI analysis.
- Preserve personal notes and existing generated caches during upgrades.
- Embed the full upstream MIT notice in the standard `main.js` installation asset.
- Add the project MIT license, network and cost disclosures, consistent release metadata, and reproducible syntax/test checks.
- Use the native Obsidian settings-heading component while retaining the existing layout.

The plugin itself is free. Optional AI providers may require payment. This release has not been tested on mobile.
