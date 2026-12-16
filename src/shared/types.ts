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

export interface NoteStoreSlice {
  entries: Record<string, NoteEntry>;
  cache?: Record<string, CacheEntry>;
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

export interface InstalledManifestInfo {
  id: string;
  name: string;
  description: string;
  version: string;
  path: string;
  ctime?: number | null;
  mtime?: number | null;
}

export interface TranslationEngineConfig {
  endpoint: string;
  model: string;
  language: string;
  apiKey: string;
  online: boolean;
  glossary: Record<string, string>;
}

export type TranslationTransport = (body: object, signal: AbortSignal) => Promise<unknown>;
