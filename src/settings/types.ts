import type { App, Modal, Plugin } from "obsidian";
import type { PluginData } from "../data";
import type { AquariumConfig } from "../aquarium";
import type { FingertipConfig, FingertipController } from "../fingertip";
import type { ServiceId, ServiceProfile } from "../services";
import type { InstalledManifestInfo, WindowConfig } from "../shared";
import type { UiTranslatorController } from "../ui-translator";

export type SettingsMode = "service" | "ui" | "notes" | "fingertip" | "window" | "aquarium";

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
  previewAquariumConfig(patch: Partial<AquariumConfig>): void;
  saveAquariumConfig(patch: Partial<AquariumConfig>): Promise<void>;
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
