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
  activeRun: { cancelled: boolean; kind?: string; mode?: string; taskName?: string } | null;
  editors: Set<Modal>;
  uiTranslator: UiTranslatorController;
  fingertip: FingertipController;
  installedManifests(): Promise<InstalledManifestInfo[]>;
  openPluginList(): void;
  cancelTask(): void;
  isAIReady(): boolean;
  isBusy(): boolean;
  saveServiceProfile(id: ServiceId, profile: ServiceProfile): Promise<void>;
  testServiceConnection(id: ServiceId, profile: ServiceProfile): Promise<string>;
  fetchServiceModels(id: ServiceId, profile: ServiceProfile): Promise<string[]>;
  generateBatch(mode: "translation" | "ai", progress?: (text: string) => void): Promise<{ done: number; total: number }>;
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

export interface SettingsPanelContext {
  owner: SettingsTabHost;
  section(el: HTMLElement, id: string, title: string, description: string, initial?: boolean): SectionHandle;
  refreshUI(): void;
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
  const details = element(doc, "details", "ba-settings-section");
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
