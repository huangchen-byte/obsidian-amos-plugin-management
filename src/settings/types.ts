import type { App, Modal, Plugin } from "obsidian";
import type { FingertipConfig, FingertipController } from "../fingertip";
import type { ServiceId, ServiceProfile } from "../services";
import { element } from "../shared/dom";
import type { InstalledManifestInfo, PluginData, WindowConfig } from "../shared/types";
import type { UiTranslatorController } from "../ui-translator/controller";

export type SettingsMode = "service" | "ui" | "notes" | "fingertip" | "window";

export interface SettingsTabHost extends Plugin {
  app: App;
  data: PluginData;
  windowConfig: WindowConfig;
  activeRun: { cancelled: boolean; currentId?: string; kind?: string; mode?: string; taskName?: string } | null;
  editors: Set<Modal>;
  uiTranslator: UiTranslatorController;
  fingertip: FingertipController;
  installedManifests(): Promise<InstalledManifestInfo[]>;
  cancelTask(): void;
  isAIReady(): boolean;
  isBusy(): boolean;
  saveServiceProfile(id: ServiceId, profile: ServiceProfile): Promise<void>;
  testServiceConnection(id: ServiceId, profile: ServiceProfile): Promise<string>;
  fetchServiceModels(id: ServiceId, profile: ServiceProfile): Promise<string[]>;
  generateOne(id: string, mode: "translation" | "ai"): Promise<unknown>;
  generateBatch(mode: "translation" | "ai", progress?: (text: string) => void): Promise<{ done: number; total: number }>;
  openNoteEditor(id: string, originalName: string): void;
  applyWindowChrome(force?: boolean): void;
  saveWindowConfig(patch: Partial<WindowConfig>): Promise<void>;
  rememberedWindowSize(): { width: number; height: number };
  resetSettingsWindowMemory(): void;
  setUiEnabled(enabled: boolean): Promise<void>;
  saveFingertipConfig(patch: Partial<FingertipConfig>): Promise<void>;
}

export interface SectionHandle {
  details: HTMLDetailsElement;
  caption: HTMLElement;
  body: HTMLElement;
}

export interface CardHandle {
  card: HTMLElement;
  head: HTMLElement;
  title: HTMLElement;
  desc: HTMLElement;
  body: HTMLElement;
}

export interface CollapsibleCardHandle extends CardHandle {
  details: HTMLDetailsElement;
}

export interface SettingsPanelContext {
  owner: SettingsTabHost;
  section(el: HTMLElement, id: string, title: string, description: string, initial?: boolean): SectionHandle;
  card(el: HTMLElement, title: string, description?: string): CardHandle;
  collapsibleCard(
    el: HTMLElement,
    id: string,
    title: string,
    description?: string,
    initial?: boolean,
  ): CollapsibleCardHandle;
  statusCard(el: HTMLElement): HTMLElement;
  refreshUI(): void;
}

export function createCard(el: HTMLElement, title: string, description = ""): CardHandle {
  const doc = el.ownerDocument;
  const card = element(doc, "section", "pzn-card");
  const head = element(doc, "div", "pzn-card-head");
  const titleEl = element(doc, "h3", "pzn-card-title", title);
  const desc = element(doc, "p", "pzn-card-desc", description);
  desc.hidden = !description;
  head.append(titleEl, desc);
  const body = element(doc, "div", "pzn-card-body");
  card.append(head, body);
  el.append(card);
  return { card, head, title: titleEl, desc, body };
}

export function createCollapsibleCard(
  el: HTMLElement,
  opened: Map<string, boolean>,
  id: string,
  title: string,
  description = "",
  initial = true,
): CollapsibleCardHandle {
  const doc = el.ownerDocument;
  const details = element(doc, "details", "pzn-card pzn-card-collapsible");
  details.open = opened.get(id) ?? initial;
  const head = element(doc, "summary", "pzn-card-head");
  const headText = element(doc, "div", "pzn-card-head-text");
  const titleEl = element(doc, "h3", "pzn-card-title", title);
  const desc = element(doc, "p", "pzn-card-desc", description);
  desc.hidden = !description;
  headText.append(titleEl, desc);
  head.append(headText);
  const body = element(doc, "div", "pzn-card-body");
  details.append(head, body);
  details.addEventListener("toggle", () => {
    opened.set(id, details.open);
  });
  head.addEventListener("keydown", (event) => {
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      event.preventDefault();
      details.open = event.key === "ArrowRight";
      opened.set(id, details.open);
    }
  });
  el.append(details);
  return { details, card: details, head, title: titleEl, desc, body };
}

export function createStatusCard(el: HTMLElement): HTMLElement {
  const card = element(el.ownerDocument, "div", "pzn-status-card");
  el.append(card);
  return card;
}

export function createCollapsibleSection(
  el: HTMLElement,
  opened: Map<string, boolean>,
  id: string,
  title: string,
  description: string,
  initial = false,
): SectionHandle {
  const doc = el.ownerDocument;
  const details = element(doc, "details", "ba-settings-section pzn-disclosure");
  details.open = opened.get(id) ?? initial;
  const summary = element(doc, "summary");
  const label = element(doc, "span", "ba-section-label");
  label.append(
    element(doc, "span", "ba-section-title", title),
    element(doc, "span", "ba-section-description", description),
  );
  const caption = label.lastElementChild as HTMLElement;
  summary.append(label);
  details.append(summary);
  details.addEventListener("toggle", () => {
    opened.set(id, details.open);
  });
  summary.addEventListener("keydown", (event) => {
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      event.preventDefault();
      details.open = event.key === "ArrowRight";
      opened.set(id, details.open);
    }
  });
  const body = element(doc, "div", "ba-section-body");
  details.append(body);
  el.append(details);
  return { details, caption, body };
}
