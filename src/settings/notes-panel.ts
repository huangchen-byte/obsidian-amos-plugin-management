import { Setting } from "obsidian";
import { DAILY_BUDGET, needsAIAnalysis, needsTranslation } from "../notes/model";
import { providerFor } from "../services";
import { element } from "../shared/dom";
import type { InstalledManifestInfo } from "../shared/types";
import type { SettingsPanelContext, SettingsTabHost } from "./types";

export interface NotesPanelRefs {
  freeButton: HTMLButtonElement;
  freeStatus: HTMLElement;
  aiButton: HTMLButtonElement;
  aiStatus: HTMLElement;
  notesProgress: HTMLElement;
  notesProgressText: HTMLElement;
  freeProgress: HTMLElement;
  freeProgressText: HTMLElement;
  quotaText: HTMLElement;
  quotaMeter: HTMLProgressElement;
}

export function renderNotesPanel(
  panel: HTMLElement,
  ctx: SettingsPanelContext,
  onRunBatch: (mode: "translation" | "ai") => void,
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

  const aiCard = ctx.card(
    panel,
    "AI 生成名称与说明",
    "依据插件介绍与公开 README 生成，复用「AI引擎配置」中的 AI 模型，不覆盖个人备注。",
  );
  aiCard.card.classList.add("pzn-notes-ai-card");
  let aiButton!: HTMLButtonElement;
  const aiSetting = new Setting(aiCard.body)
    .setName("批量生成状态")
    .addButton((b) => {
      b.setButtonText("AI 生成名称与说明")
        .setCta()
        .onClick(() => onRunBatch("ai"));
      aiButton = b.buttonEl;
    });
  aiSetting.descEl.setAttribute("role", "status");
  const aiStatus = aiSetting.descEl;

  const notesProgress = element(doc, "div", "pzn-task");
  const notesProgressText = element(doc, "span");
  notesProgressText.setAttribute("role", "status");
  notesProgress.append(notesProgressText);
  button(notesProgress, "停止", () => owner.cancelTask(), "pzn-text-button");
  aiCard.body.append(notesProgress);

  const freeCard = ctx.card(
    panel,
    "免费补全名称与说明",
    "无需密钥，通过 MyMemory 免费接口按需补齐缺失的中文别名与说明，保留已有中文与个人备注。",
  );
  freeCard.card.classList.add("pzn-notes-free-card");
  let freeButton!: HTMLButtonElement;
  const freeSetting = new Setting(freeCard.body)
    .setName("缺失项检测")
    .addButton((b) => {
      b.setButtonText("免费补全名称与说明").onClick(() => onRunBatch("translation"));
      freeButton = b.buttonEl;
    });
  freeSetting.descEl.setAttribute("role", "status");
  const freeStatus = freeSetting.descEl;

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

  const freeProgress = element(doc, "div", "pzn-task");
  const freeProgressText = element(doc, "span");
  freeProgressText.setAttribute("role", "status");
  freeProgress.append(freeProgressText);
  button(freeProgress, "停止", () => owner.cancelTask(), "pzn-text-button");

  freeCard.body.append(quota, freeProgress);

  return {
    freeButton,
    freeStatus,
    aiButton,
    aiStatus,
    notesProgress,
    notesProgressText,
    freeProgress,
    freeProgressText,
    quotaText,
    quotaMeter,
  };
}

export function refreshNotesPanel(
  refs: NotesPanelRefs,
  owner: SettingsTabHost,
  manifests: InstalledManifestInfo[] | null,
  messages: { translation: string; ai: string },
  busy: boolean,
): void {
  const run = owner.activeRun;
  let missing: number | null = null;
  let aiMissing: number | null = null;
  if (manifests) {
    missing = manifests.filter((m) => needsTranslation(owner.data, m)).length;
    aiMissing = manifests.filter((m) => needsAIAnalysis(owner.data, m)).length;
  }

  const activeServiceDef = providerFor(owner.data.settings.provider || "deepseek");
  const machineOnly = activeServiceDef.kind === "machine";

  refs.freeButton.hidden = missing === 0 || missing === null;
  refs.freeButton.disabled = busy;
  const notesRunning = run && ["notes-ai", "notes-free"].includes(run.kind || "");
  refs.freeStatus.textContent =
    notesRunning && run?.kind === "notes-free"
      ? ""
      : messages.translation ||
        (missing === null
          ? "正在读取插件清单…"
          : missing === 0
            ? "中文名称与说明已齐全，无需免费翻译。"
            : `有 ${missing} 个插件缺少中文名称或说明。`);

  refs.aiButton.textContent = aiMissing === null ? "AI 生成名称与说明" : `AI 生成名称与说明（${aiMissing} 个）`;
  refs.aiButton.disabled = busy || machineOnly || !owner.isAIReady() || aiMissing === null || aiMissing === 0;
  refs.aiStatus.textContent =
    notesRunning && run?.kind === "notes-ai"
      ? ""
      : messages.ai ||
        (machineOnly
          ? `当前服务为「${activeServiceDef.name}」，支持插件界面汉化与划词整句翻译；生成插件译注请到「AI引擎配置」切换为 AI 服务。`
          : !owner.isAIReady()
            ? "尚未配置或验证 AI 服务，请先到「AI引擎配置」保存并测试。"
            : aiMissing === null
              ? "正在读取插件清单…"
              : aiMissing === 0
                ? "当前无需更新。"
                : `待生成 ${aiMissing} 个插件的中文资料`);

  const aiRunning = Boolean(run && (run.kind === "notes-ai" || (run.kind === "settings-ui" && run.mode === "ai")));
  const freeRunning = Boolean(
    run && (run.kind === "notes-free" || (run.kind === "settings-ui" && run.mode === "translation")),
  );
  refs.notesProgress.hidden = !aiRunning;
  refs.notesProgressText.textContent = aiRunning
    ? run?.cancelled
      ? "正在停止 AI 翻译…"
      : run?.taskName || "正在使用 AI 翻译…"
    : "";
  refs.freeProgress.hidden = !freeRunning;
  refs.freeProgressText.textContent = freeRunning
    ? run?.cancelled
      ? "正在停止免费翻译…"
      : run?.taskName || "正在使用免费服务翻译…"
    : "";

  const used = owner.data.usage.date === new Date().toISOString().slice(0, 10) ? owner.data.usage.chars : 0;
  refs.quotaText.textContent = `${used.toLocaleString()} / ${DAILY_BUDGET.toLocaleString()} 字符`;
  refs.quotaMeter.value = Math.min(used, DAILY_BUDGET);
}
