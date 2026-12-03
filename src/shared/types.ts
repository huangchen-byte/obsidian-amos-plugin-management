import type { FingertipConfig } from "../fingertip/types";
import type { ServiceId, ServiceProfile } from "../services";
import { isRecord } from "../ui-translator/validation";

export type { FingertipConfig };

export interface NoteEntry {
  alias: string;
  description: string;
}

export interface CacheEntry extends NoteEntry {
  kind: "translation" | "ai";
  fingerprint: string;
  source: string;
  createdAt: number;
  model: string;
  warning: string;
}

export interface GroupItem {
  id: string;
  name: string;
}

export interface ManagementConfig {
  sidebarSort: string;
  listSort: string;
  grouped: boolean;
  hideDisabled: boolean;
  statusFilter: string;
  groupFilter: string;
  groups: GroupItem[];
  assignments: Record<string, string>;
  collapsed: string[];
}

export interface WindowConfig {
  defaultWidth: number;
  defaultHeight: number;
  contentWidth: "follow" | "full" | "default";
  navMode: "custom" | "follow" | "official";
  navWidthPx: number;
}

export interface PluginData {
  schemaVersion: number;
  entries: Record<string, NoteEntry>;
  cache: Record<string, CacheEntry>;
  settings: ServiceProfile;
  profiles: Partial<Record<ServiceId, ServiceProfile>>;
  connection: { signature: string; checkedAt: number } | null;
  usage: { date: string; chars: number };
  management: ManagementConfig;
  window: WindowConfig;
  uiEnabled: boolean;
  uiTranslations?: Record<string, unknown>;
  fingertip: FingertipConfig;
}

export interface InstalledManifestInfo {
  id: string;
  name: string;
  description: string;
  version: string;
  path: string;
  ctime?: number | null;
  mtime?: number | null;
}

export function record(value: unknown): value is Record<string, unknown> {
  return isRecord(value);
}
