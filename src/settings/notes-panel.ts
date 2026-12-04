import { Setting } from "obsidian";
import { DAILY_BUDGET, needsAIAnalysis, needsTranslation } from "../notes/model";
import { providerFor } from "../services";
import { element } from "../shared/dom";
import type { InstalledManifestInfo } from "../shared/types";
import type { SettingsTabHost } from "./types";

export interface NotesPanelRefs {
  freeButton: HTMLButtonElement;
  freeStatus: HTMLElement;
  aiButton: HTMLButtonElement;
  aiStatus: HTMLElement;
  notesProgress: HTMLElement;
  notesProgressText: HTMLElement;
  uiProgress: HTMLElement;
  uiProgressText: HTMLElement;
  quotaText: HTMLElement;
  quotaMeter: HTMLProgressElement;
}

export function renderNotesPanel(
  panel: HTMLElement,
  owner: SettingsTabHost,
  onRunBatch: (mode: "translation" | "ai") => void,
): NotesPanelRefs {
  const doc = panel.ownerDocument;
  const button = (parent: HTMLElement, text: string, callback: () => void, className = "") => {
    const el = element(doc, "button", className, text);
    el.type = "button";
    el.addEventListener("click", callback);
    parent.append(el);
    return el;
  };

  panel.append(element(doc, "p", "pzn-mode-caption", "为已安装插件补充中文别名与用途说明，个人备注始终优先。"));
  const aiSection = element(doc, "div", "pzn-card pzn-ai-step");
  new Setting(aiSection).setName("AI 翻译名称与使用说明").setHeading();
  aiSection.append(
    element(doc, "p", "pzn-muted", "依据插件介绍与作者公开资料生成，复用「AI引擎配置」中的 AI 模型配置，不覆盖个人备注。"),
  );
  const aiStatus = element(doc, "p", "pzn-result-status");
  aiStatus.setAttribute("role", "status");
  const aiButton = element(doc, "button", "pzn-primary", "AI 翻译名称与使用说明");
  aiButton.type = "button";
  aiButton.addEventListener("click", () => onRunBatch("ai"));
  const aiActions = element(doc, "div", "pzn-card-actions");
  aiActions.append(aiStatus, aiButton);
  aiSection.append(aiActions);

  const notesProgress = element(doc, "div", "pzn-task");
  const notesProgressText = element(doc, "span");
  notesProgressText.setAttribute("role", "status");
  notesProgress.append(notesProgressText);
  button(notesProgress, "停止", () => owner.cancelTask(), "pzn-text-button");

  const freeSection = element(doc, "div", "pzn-card pzn-free-card");
  new Setting(freeSection).setName("免费翻译服务").setHeading();
  freeSection.append(element(doc, "p", "pzn-muted", "无需密钥，按需补齐插件列表中缺少的中文资料，保留已有中文与个人备注。"));
  const freeStatus = element(doc, "p", "pzn-result-status");
  freeStatus.setAttribute("role", "status");
  const freeButton = element(doc, "button", "pzn-primary", "免费补全名称与使用说明");
  freeButton.type = "button";
  freeButton.addEventListener("click", () => onRunBatch("translation"));
  const freeActions = element(doc, "div", "pzn-card-actions");
  freeActions.append(freeStatus, freeButton);
  freeSection.append(freeActions);

  const uiProgress = element(doc, "div", "pzn-task");
  const uiProgressText = element(doc, "span");
  uiProgressText.setAttribute("role", "status");
  uiProgress.append(uiProgressText);
  button(uiProgress, "停止", () => owner.cancelTask(), "pzn-text-button");

  const quota = element(doc, "div", "pzn-quota");
  const quotaHeader = element(doc, "div", "pzn-quota-header");
  const quotaText = element(doc, "span");
  quotaHeader.append(element(doc, "span", "", "今日免费额度"), quotaText);
  const quotaMeter = element(doc, "progress", "pzn-quota-meter");
  quotaMeter.max = DAILY_BUDGET;
  quotaMeter.setAttribute("aria-label", "今日免费翻译额度使用量");
  quota.append(quotaHeader, quotaMeter, element(doc, "small", "pzn-muted", "名称与说明的翻译共用额度，已有译文不消耗额度。"));

  panel.append(aiSection, notesProgress, quota, freeSection, uiProgress);

  return {
    freeButton,
    freeStatus,
    aiButton,
    aiStatus,
    notesProgress,
    notesProgressText,
    uiProgress,
    uiProgressText,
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

  refs.aiButton.textContent = aiMissing === null ? "AI 翻译名称与使用说明" : `AI 翻译名称与使用说明（${aiMissing} 个）`;
  refs.aiButton.disabled = busy || machineOnly || !owner.isAIReady() || aiMissing === null || aiMissing === 0;
  refs.aiStatus.textContent =
    notesRunning && run?.kind === "notes-ai"
      ? ""
      : messages.ai ||
        (machineOnly
          ? `当前服务为「${activeServiceDef.name}」，仅支持界面汉化；如需生成插件简介请切回 AI 服务。`
          : !owner.isAIReady()
            ? "尚未配置或验证 AI 服务，请先到「AI引擎配置」页签保存并测试。"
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
  refs.uiProgress.hidden = !freeRunning;
  refs.uiProgressText.textContent = freeRunning
    ? run?.cancelled
      ? "正在停止免费翻译…"
      : run?.taskName || "正在使用免费服务翻译…"
    : "";

  const used = owner.data.usage.date === new Date().toISOString().slice(0, 10) ? owner.data.usage.chars : 0;
  refs.quotaText.textContent = `${used.toLocaleString()} / ${DAILY_BUDGET.toLocaleString()} 字符`;
  refs.quotaMeter.value = Math.min(used, DAILY_BUDGET);
}
