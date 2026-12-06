import { Setting } from "obsidian";
import {
  DAILY_BUDGET,
  analyzePluginNote,
  type NoteStatusKind,
  type PluginNoteAnalysis,
} from "../notes/model";
import { providerFor } from "../services";
import { element } from "../shared/dom";
import type { InstalledManifestInfo } from "../shared/types";
import type { SettingsPanelContext, SettingsTabHost } from "./types";

export type NotesFilterMode = "auto" | "missing" | "covered" | "all";
export type ResolvedNotesFilter = "missing" | "covered" | "all";

export interface NotesPanelState {
  query: string;
  filter: NotesFilterMode;
  message: string;
}

export interface NotesPanelCallbacks {
  onRunBatch: (mode: "translation" | "ai") => void;
  onRunOne: (id: string, name: string, mode: "translation" | "ai") => void;
  onFilterOrQueryChange: () => void;
}

export interface NotesPanelRefs {
  freeButton: HTMLButtonElement;
  aiButton: HTMLButtonElement;
  batchStatus: HTMLElement;
  notesProgress: HTMLElement;
  notesProgressText: HTMLElement;
  quotaText: HTMLElement;
  quotaMeter: HTMLProgressElement;
  filterButtons: Record<ResolvedNotesFilter, HTMLButtonElement>;
  searchInput: HTMLInputElement;
  listSummary: HTMLElement;
  listGrid: HTMLElement;
}

interface AnalyzedItem {
  manifest: InstalledManifestInfo;
  analysis: PluginNoteAnalysis;
}

const SOURCE_ORDER: Array<[Exclude<NoteStatusKind, "missing">, string]> = [
  ["custom", "个人备注"],
  ["ai", "AI 生成"],
  ["translation", "免费翻译"],
  ["builtin", "内置资料"],
  ["native", "原生中文"],
];

function effectiveFilter(filter: NotesFilterMode, missingCount: number): ResolvedNotesFilter {
  if (filter !== "auto") return filter;
  return missingCount > 0 ? "missing" : "all";
}

export function renderNotesPanel(
  panel: HTMLElement,
  ctx: SettingsPanelContext,
  state: NotesPanelState,
  callbacks: NotesPanelCallbacks,
): NotesPanelRefs {
  const doc = panel.ownerDocument;
  const owner = ctx.owner;
  const button = (parent: HTMLElement, text: string, callback: () => void, className = "") => {
    const el = element(doc, "button", className, text);
    el.type = "button";
    el.addEventListener("click", callback);
    parent.append(el);
    return el;
  };

  const batchCard = ctx.card(
    panel,
    "批量补全缺失译注",
    "仅补全缺少中文译注的插件，保留个人备注、已有缓存、内置资料与插件原生中文。",
  );
  batchCard.card.classList.add("pzn-notes-batch-card");
  let aiButton!: HTMLButtonElement;
  let freeButton!: HTMLButtonElement;
  const batchSetting = new Setting(batchCard.body)
    .setName("缺失项检测")
    .addButton((b) => {
      b.setButtonText("AI 补全缺失")
        .setCta()
        .onClick(() => callbacks.onRunBatch("ai"));
      aiButton = b.buttonEl;
    })
    .addButton((b) => {
      b.setButtonText("免费补全缺失").onClick(() => callbacks.onRunBatch("translation"));
      freeButton = b.buttonEl;
    });
  batchSetting.descEl.setAttribute("role", "status");
  const batchStatus = batchSetting.descEl;

  const notesProgress = element(doc, "div", "pzn-task");
  const notesProgressText = element(doc, "span");
  notesProgressText.setAttribute("role", "status");
  notesProgress.append(notesProgressText);
  button(notesProgress, "停止", () => owner.cancelTask(), "pzn-text-button");

  const quota = element(doc, "div", "pzn-quota");
  const quotaHeader = element(doc, "div", "pzn-quota-header");
  const quotaText = element(doc, "span");
  quotaHeader.append(element(doc, "span", "", "今日免费额度"), quotaText);
  const quotaMeter = element(doc, "progress", "pzn-quota-meter");
  quotaMeter.max = DAILY_BUDGET;
  quotaMeter.setAttribute("aria-label", "今日免费翻译额度使用量");
  quota.append(
    quotaHeader,
    quotaMeter,
    element(doc, "small", "pzn-muted", "名称与说明共用每日 4,500 字符限额（按 UTC 自然日重置），已有译文不消耗额度。"),
  );
  batchCard.body.append(notesProgress, quota);

  const listCard = ctx.collapsibleCard(
    panel,
    "notes-list",
    "插件译注清单",
    "按来源查看各插件的中文译注状态，支持按需对单个插件生成、优化或编辑备注。",
    true,
  );
  listCard.card.classList.add("pzn-notes-list-card");

  const toolbar = element(doc, "div", "pzn-notes-toolbar");
  const filterGroup = element(doc, "div", "pzn-filter-pills");
  filterGroup.setAttribute("role", "group");
  filterGroup.setAttribute("aria-label", "按译注状态筛选");

  const makeFilterBtn = (mode: ResolvedNotesFilter, label: string) => {
    const btn = button(
      filterGroup,
      label,
      () => {
        state.filter = mode;
        callbacks.onFilterOrQueryChange();
      },
      "pzn-filter-pill",
    );
    btn.dataset.filter = mode;
    btn.setAttribute("aria-pressed", "false");
    return btn;
  };
  const filterButtons: Record<ResolvedNotesFilter, HTMLButtonElement> = {
    missing: makeFilterBtn("missing", "待补全"),
    covered: makeFilterBtn("covered", "已有译注"),
    all: makeFilterBtn("all", "全部"),
  };

  const searchInput = element(doc, "input", "pzn-notes-search");
  searchInput.type = "search";
  searchInput.placeholder = "搜索插件名称、中文别名或 ID";
  searchInput.setAttribute("aria-label", "搜索插件译注");
  searchInput.value = state.query;
  searchInput.addEventListener("input", () => {
    state.query = searchInput.value;
    callbacks.onFilterOrQueryChange();
  });
  toolbar.append(filterGroup, searchInput);

  const listSummary = element(doc, "p", "pzn-notes-summary", "正在读取已安装插件的译注状态…");
  listSummary.setAttribute("aria-live", "polite");
  const listGrid = element(doc, "div", "pzn-notes-grid");
  listCard.body.append(toolbar, listSummary, listGrid);

  const help = ctx.section(panel, "notes-help", "使用说明", "了解译注优先级、免费额度与隐私边界。", false);
  help.body.append(
    element(
      doc,
      "p",
      "",
      "显示优先级为「个人备注 > 生成缓存 > 内置资料 > 插件原生中文」。个人备注始终优先，不会被批量生成自动覆盖。",
    ),
    element(
      doc,
      "p",
      "",
      "免费补全由 MyMemory 提供，本插件按每库每日 4,500 字符保护（按 UTC 自然日重置），额度用完时保留已有结果；名称采用机器直译，品牌名可能保留原文。",
    ),
    element(
      doc,
      "p",
      "",
      "AI 生成依据插件介绍与公开 README 节选，不发送笔记内容。AI 服务可用于「插件界面汉化」「插件译注」与「划词查译」整句翻译；DeepL / DeepLX 不支持生成插件译注。",
    ),
  );

  return {
    freeButton,
    aiButton,
    batchStatus,
    notesProgress,
    notesProgressText,
    quotaText,
    quotaMeter,
    filterButtons,
    searchInput,
    listSummary,
    listGrid,
  };
}

export function refreshNotesPanel(
  refs: NotesPanelRefs,
  owner: SettingsTabHost,
  manifests: InstalledManifestInfo[] | null,
  state: NotesPanelState,
  busy: boolean,
  callbacks: Pick<NotesPanelCallbacks, "onRunOne">,
): void {
  const run = owner.activeRun;
  const activeServiceDef = providerFor(owner.data.settings.provider || "deepseek");
  const machineOnly = activeServiceDef.kind === "machine";
  const aiReady = !machineOnly && owner.isAIReady();

  const analyzed: AnalyzedItem[] = manifests
    ? manifests.map((manifest) => ({ manifest, analysis: analyzePluginNote(owner.data, manifest) }))
    : [];

  const counts: Record<NoteStatusKind, number> = {
    custom: 0,
    ai: 0,
    translation: 0,
    builtin: 0,
    native: 0,
    missing: 0,
  };
  for (const item of analyzed) counts[item.analysis.status]++;

  const totalCount = manifests ? analyzed.length : null;
  const missingCount = manifests ? counts.missing : null;
  const coveredCount = manifests && missingCount !== null ? analyzed.length - missingCount : null;

  refs.aiButton.textContent =
    missingCount === null || missingCount === 0 ? "AI 补全缺失" : `AI 补全缺失（${missingCount} 个）`;
  refs.aiButton.disabled = busy || !aiReady || missingCount === null || missingCount === 0;

  refs.freeButton.textContent =
    missingCount === null || missingCount === 0 ? "免费补全缺失" : `免费补全缺失（${missingCount} 个）`;
  refs.freeButton.hidden = missingCount === null || missingCount === 0;
  refs.freeButton.disabled = busy;

  const notesRunning = Boolean(
    run && (run.kind === "notes-ai" || run.kind === "notes-free" || (run.kind === "settings-ui" && (run.mode === "ai" || run.mode === "translation"))),
  );

  if (notesRunning) {
    refs.batchStatus.textContent = "";
  } else if (state.message) {
    refs.batchStatus.textContent = state.message;
  } else if (missingCount === null || totalCount === null) {
    refs.batchStatus.textContent = "正在读取插件清单…";
  } else if (missingCount === 0) {
    refs.batchStatus.textContent =
      totalCount === 0
        ? "未检测到已安装的第三方插件。"
        : `全部 ${totalCount} 个插件均已有中文译注，无需批量补全。`;
  } else if (machineOnly) {
    refs.batchStatus.textContent = `有 ${missingCount} 个插件缺少中文译注。当前服务为「${activeServiceDef.name}」，支持插件界面汉化与划词整句翻译；生成插件译注请到「AI引擎配置」切换为 AI 服务。`;
  } else if (!aiReady) {
    refs.batchStatus.textContent = `有 ${missingCount} 个插件缺少中文译注。AI 服务尚未配置或验证，请先到「AI引擎配置」保存并测试，或点击右侧“免费补全缺失”。`;
  } else {
    refs.batchStatus.textContent = `待补全 ${missingCount} 个插件的中文资料，下方可按插件查看来源或单独生成。`;
  }

  refs.notesProgress.hidden = !notesRunning;
  refs.notesProgressText.textContent = notesRunning
    ? run?.cancelled
      ? run.mode === "ai"
        ? "正在停止 AI 生成…"
        : "正在停止免费补全…"
      : run?.taskName || (run?.mode === "ai" ? "正在使用 AI 生成译注…" : "正在使用免费服务补全译注…")
    : "";

  const used = owner.data.usage.date === new Date().toISOString().slice(0, 10) ? owner.data.usage.chars : 0;
  refs.quotaText.textContent = `${used.toLocaleString()} / ${DAILY_BUDGET.toLocaleString()} 字符`;
  refs.quotaMeter.value = Math.min(used, DAILY_BUDGET);

  if (refs.searchInput.value !== state.query) refs.searchInput.value = state.query;

  const resolvedFilter = effectiveFilter(state.filter, missingCount ?? 0);
  refs.filterButtons.missing.textContent = missingCount === null ? "待补全" : `待补全 (${missingCount})`;
  refs.filterButtons.covered.textContent = coveredCount === null ? "已有译注" : `已有译注 (${coveredCount})`;
  refs.filterButtons.all.textContent = totalCount === null ? "全部" : `全部 (${totalCount})`;
  for (const mode of ["missing", "covered", "all"] as const) {
    refs.filterButtons[mode].setAttribute("aria-pressed", String(resolvedFilter === mode));
  }

  const doc = refs.listGrid.ownerDocument;
  refs.listGrid.replaceChildren();

  if (!manifests) {
    refs.listSummary.textContent = "正在读取已安装插件的译注状态…";
    return;
  }

  const coveredParts = SOURCE_ORDER.filter(([kind]) => counts[kind] > 0).map(
    ([kind, label]) => `${label} ${counts[kind]}`,
  );
  const coveredDetail = coveredParts.length ? `（${coveredParts.join(" · ")}）` : "";
  refs.listSummary.textContent = `待补全 ${counts.missing} 个；已有译注 ${coveredCount ?? 0} 个${coveredDetail}。`;

  const query = state.query.trim().toLowerCase();
  const filtered = analyzed
    .filter(({ analysis }) => {
      if (resolvedFilter === "missing") return analysis.needsNote;
      if (resolvedFilter === "covered") return !analysis.needsNote;
      return true;
    })
    .filter(({ manifest, analysis }) => {
      if (!query) return true;
      const haystack = `${manifest.name}\n${manifest.id}\n${analysis.alias}\n${analysis.description}`.toLowerCase();
      return haystack.includes(query);
    })
    .sort((a, b) => {
      if (a.analysis.needsNote !== b.analysis.needsNote) return a.analysis.needsNote ? -1 : 1;
      return a.manifest.name.localeCompare(b.manifest.name);
    });

  if (!filtered.length) {
    const emptyText =
      analyzed.length === 0
        ? "未检测到已安装的第三方插件。"
        : query
          ? "没有匹配的插件，试试其他名称或 ID。"
          : resolvedFilter === "missing"
            ? "所有已安装插件均已有中文译注，无需补全。"
            : "当前筛选下没有可显示的插件。";
    refs.listGrid.append(element(doc, "p", "ba-empty", emptyText));
    return;
  }

  for (const { manifest, analysis } of filtered) {
    const tile = element(doc, "article", "pzn-note-tile");
    tile.dataset.status = analysis.status;
    tile.dataset.pluginId = manifest.id;

    const head = element(doc, "div", "pzn-note-tile-head");
    const nameEl = element(doc, "div", "pzn-note-tile-name", manifest.name || manifest.id);
    nameEl.title = `${manifest.name} (${manifest.id})`;
    const badge = element(doc, "span", `pzn-note-badge is-${analysis.status}`, analysis.sourceLabel);
    head.append(nameEl, badge);

    const body = element(doc, "div", "pzn-note-tile-body");
    if (analysis.alias) {
      const aliasEl = element(doc, "div", "pzn-note-tile-alias", analysis.alias);
      aliasEl.title = analysis.alias;
      body.append(aliasEl);
    }
    if (analysis.needsNote) {
      const rawDesc = manifest.description.trim();
      const descText = rawDesc ? `暂无中文译注 · ${rawDesc}` : "暂无中文名称与说明";
      const descEl = element(doc, "p", "pzn-note-tile-desc is-missing", descText);
      descEl.title = descText;
      body.append(descEl);
    } else {
      const descEl = element(doc, "p", "pzn-note-tile-desc", analysis.description);
      descEl.title = analysis.description;
      body.append(descEl);
      if (analysis.staleCache) {
        body.append(element(doc, "span", "pzn-note-tile-hint", "插件已更新，可按需重生成"));
      }
    }

    const actions = element(doc, "div", "pzn-note-tile-actions");
    const editBtn = element(doc, "button", "", "编辑");
    editBtn.type = "button";
    editBtn.addEventListener("click", () => owner.openNoteEditor(manifest.id, manifest.name));
    actions.append(editBtn);

    const isThisAiRunning = Boolean(run && run.currentId === manifest.id && run.mode === "ai");
    const aiBtn = element(
      doc,
      "button",
      "",
      isThisAiRunning ? "生成中…" : analysis.needsNote ? "AI 生成" : "AI 优化",
    );
    aiBtn.type = "button";
    aiBtn.disabled = busy || !aiReady;
    if (machineOnly) aiBtn.title = `当前服务「${activeServiceDef.name}」不支持生成插件译注`;
    else if (!aiReady) aiBtn.title = "请先在「AI引擎配置」保存并测试 AI 服务";
    aiBtn.addEventListener("click", () => callbacks.onRunOne(manifest.id, manifest.name, "ai"));
    actions.append(aiBtn);

    if (analysis.needsNote) {
      const isThisFreeRunning = Boolean(run && run.currentId === manifest.id && run.mode === "translation");
      const freeBtn = element(doc, "button", "", isThisFreeRunning ? "补全中…" : "免费补全");
      freeBtn.type = "button";
      freeBtn.disabled = busy;
      freeBtn.addEventListener("click", () => callbacks.onRunOne(manifest.id, manifest.name, "translation"));
      actions.append(freeBtn);
    }

    tile.append(head, body, actions);
    refs.listGrid.append(tile);
  }
}
