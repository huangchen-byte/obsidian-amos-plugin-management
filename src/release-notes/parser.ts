import { createNullRecord, element, getAppPlugins, isRecord } from "../shared";

export type ReleaseNotesMode = "update" | "history";

export interface ReleaseNoteItem {
  kind: "markdown" | "html";
  body?: string;
  html?: string;
  tag: string;
  name?: string;
  publishedAt?: string;
  url?: string;
  repo?: string;
  savedAt?: number;
  from?: "cache" | "network";
}

export const RELEASE_API = "https://api.github.com/repos";
export const COMMUNITY_PLUGINS_URL =
  "https://raw.githubusercontent.com/obsidianmd/obsidian-releases/master/community-plugins.json";
export const REPO_INDEX_TTL_MS = 24 * 60 * 60 * 1000;
export const RELEASE_HISTORY_MAX = 10;
export const RELEASE_CACHE_MAX = 80;
const RELEASE_ALLOWED_TAGS = new Set([
  "P",
  "BR",
  "HR",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "UL",
  "OL",
  "LI",
  "STRONG",
  "B",
  "EM",
  "I",
  "U",
  "S",
  "DEL",
  "CODE",
  "PRE",
  "BLOCKQUOTE",
  "SPAN",
  "DIV",
  "A",
  "IMG",
  "TABLE",
  "THEAD",
  "TBODY",
  "TR",
  "TH",
  "TD",
  "DETAILS",
  "SUMMARY",
]);
const UPDATE_BUTTON_TEXT = /^(更新|升级|update)/i;
const GITHUB_RESERVED_OWNERS = new Set([
  "sponsors",
  "orgs",
  "settings",
  "topics",
  "collections",
  "marketplace",
  "explore",
  "features",
  "login",
  "signup",
]);

export function pendingUpdates(app: unknown): Record<string, string> {
  const map = createNullRecord<string>();
  const raw = getAppPlugins(app)?.updates;
  if (!isRecord(raw)) return map;
  for (const [id, info] of Object.entries(raw)) {
    const version = isRecord(info) && typeof info.version === "string" ? info.version : "";
    if (version) map[id] = version;
  }
  return map;
}

export function rowUpdateButton(row: Element): HTMLButtonElement | null {
  const control = row.querySelector(".setting-item-control");
  if (!control) return null;
  for (const button of control.querySelectorAll("button")) {
    if (button.matches(".pzn-card-settings, .pzn-manager")) continue;
    if (UPDATE_BUTTON_TEXT.test((button.textContent || "").trim())) return button;
  }
  return null;
}

export function updateVersionOf(row: HTMLElement, updates: Record<string, string>): string {
  const id = row.dataset.pluginId;
  if (!id) return "";
  if (Object.hasOwn(updates, id)) return updates[id];
  const button = rowUpdateButton(row);
  if (!button) return "";
  const label = `${button.getAttribute("aria-label") || ""} ${button.getAttribute("data-tooltip") || ""}`;
  const match = label.match(/\d+\.\d+\.\d+[^\s,;)]*/);
  return match ? match[0] : "?";
}

export function isValidRepo(value: unknown): value is string {
  return typeof value === "string" && /^[\w.-]+\/[\w.-]+$/.test(value.trim());
}

export function githubRepoFromUrl(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) return "";
  let parsed: URL;
  try {
    parsed = new URL(value.trim());
  } catch {
    return "";
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "";
  const host = parsed.hostname.toLowerCase();
  if (host !== "github.com" && host !== "www.github.com") return "";
  const segments = parsed.pathname.split("/").filter(Boolean);
  if (segments.length < 2) return "";
  const owner = segments[0];
  const repo = segments[1].replace(/\.git$/i, "");
  if (GITHUB_RESERVED_OWNERS.has(owner.toLowerCase())) return "";
  const candidate = `${owner}/${repo}`;
  return isValidRepo(candidate) ? candidate : "";
}

export function parseCommunityPluginRepos(payload: unknown): Record<string, string> {
  const map = createNullRecord<string>();
  if (!Array.isArray(payload)) return map;
  for (const item of payload) {
    if (!isRecord(item) || typeof item.id !== "string") continue;
    const id = item.id.trim();
    if (!id || !isValidRepo(item.repo)) continue;
    map[id] = item.repo.trim();
  }
  return map;
}

export function recentReleaseVersions(
  notes: ReleaseNoteItem[] | null | undefined,
  limit = RELEASE_HISTORY_MAX,
): ReleaseNoteItem[] {
  const max = Math.max(1, limit);
  const seen = new Set<string>();
  const found: ReleaseNoteItem[] = [];
  for (const note of Array.isArray(notes) ? notes : []) {
    const tag = String(note?.tag || "").trim();
    if (!tag) continue;
    const norm = tag.toLowerCase().replace(/^v/i, "");
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    found.push(note);
    if (found.length >= max) break;
  }
  return found;
}

export function findReleaseIndex(notes: ReleaseNoteItem[], installedVersion: string): number {
  if (!notes.length || !installedVersion) return 0;
  const exact = notes.findIndex((note) => sameTag(note.tag, installedVersion));
  if (exact >= 0) return exact;
  const targetNum = versionNumber(installedVersion);
  if (!targetNum) return 0;
  const byVersion = notes.findIndex((note) => versionNumber(note.tag) === targetNum);
  return byVersion >= 0 ? byVersion : 0;
}

export function updateTargetOf(app: unknown, id: string): { repo: string; version: string } | null {
  const info = getAppPlugins(app)?.updates?.[id];
  if (!isRecord(info)) return null;
  const repo = typeof info.repo === "string" ? info.repo.trim() : "";
  const version = typeof info.version === "string" ? info.version.trim() : "";
  if (!isValidRepo(repo)) return null;
  return { repo, version };
}

export function releaseTagCandidates(version: string): string[] {
  const v = String(version || "").trim();
  if (!v) return [];
  const bare = v.replace(/^v/i, "");
  return bare === v ? [v, `v${bare}`] : [v, bare];
}

export function sameTag(a: string, b: string): boolean {
  const norm = (value: string) => String(value || "").trim().toLowerCase().replace(/^v/i, "");
  const left = norm(a);
  return Boolean(left) && left === norm(b);
}

export function versionNumber(value: string): string {
  const match = String(value || "").trim().toLowerCase().replace(/^v/, "").match(/^\d+(?:\.\d+)*/);
  return match ? match[0] : "";
}

export function compareVersions(a: string, b: string): number {
  const left = versionNumber(a);
  const right = versionNumber(b);
  if (!left || !right) return left === right ? 0 : left ? 1 : -1;
  const pa = left.split(".").map(Number);
  const pb = right.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff) return diff > 0 ? 1 : -1;
  }
  return 0;
}

export function parseReleaseList(payload: unknown): ReleaseNoteItem[] {
  if (!Array.isArray(payload)) return [];
  return payload
    .map((item): ReleaseNoteItem => {
      const rec = isRecord(item) ? item : {};
      return {
        kind: "markdown",
        body: typeof rec.body === "string" ? rec.body.trim() : "",
        tag: typeof rec.tag_name === "string" ? rec.tag_name.trim() : "",
        name: typeof rec.name === "string" ? rec.name.trim() : "",
        publishedAt: typeof rec.published_at === "string" ? rec.published_at : "",
        url: typeof rec.html_url === "string" ? rec.html_url : "",
      };
    })
    .filter((note) => note.tag);
}

export function releaseVersionsInRange(
  notes: ReleaseNoteItem[] | null | undefined,
  installed: string,
  target: string,
): ReleaseNoteItem[] {
  const end = versionNumber(target);
  if (!end) return [];
  const start = versionNumber(installed);
  const seen = new Set<string>();
  const found: ReleaseNoteItem[] = [];
  for (const note of Array.isArray(notes) ? notes : []) {
    const version = versionNumber(note?.tag);
    if (!version || seen.has(version)) continue;
    if (start ? compareVersions(version, start) <= 0 : compareVersions(version, end) !== 0) continue;
    if (compareVersions(version, end) > 0) continue;
    seen.add(version);
    found.push(note);
  }
  return found.sort((a, b) => compareVersions(versionNumber(b.tag), versionNumber(a.tag)));
}

export function releaseSummary(
  notes: ReleaseNoteItem[] | null | undefined,
): { count: number; skipped: number; text: string } {
  const count = Array.isArray(notes) ? notes.length : 0;
  return {
    count,
    skipped: Math.max(0, count - 1),
    text: count > 1 ? `跨越 ${count} 个版本（跳过 ${count - 1} 个中间版本）` : count === 1 ? "单个版本更新" : "",
  };
}

export function sanitizeReleaseHtml(doc: Document, html: string): HTMLDivElement {
  const parsed = new DOMParser().parseFromString(String(html || ""), "text/html");
  const output = element(doc, "div");
  const copy = (source: Node, target: Element) => {
    for (const node of source.childNodes) {
      if (node.nodeType === 3) {
        target.append(doc.createTextNode(node.nodeValue || ""));
        continue;
      }
      if (node.nodeType !== 1) continue;
      const el = node as Element;
      const tag = el.tagName.toUpperCase();
      if (!RELEASE_ALLOWED_TAGS.has(tag)) {
        copy(el, target);
        continue;
      }
      const built = element(doc, el.tagName.toLowerCase() as keyof HTMLElementTagNameMap);
      for (const attr of el.attributes) {
        const name = attr.name.toLowerCase();
        const value = attr.value;
        if (name === "href" && /^(https?:\/\/|mailto:|#)/i.test(value)) built.setAttribute("href", value);
        else if (name === "src" && /^https?:\/\//i.test(value)) built.setAttribute("src", value);
        else if (name === "alt" || name === "title" || name === "colspan" || name === "rowspan") {
          built.setAttribute(name, value);
        }
      }
      if (tag === "A") {
        built.setAttribute("target", "_blank");
        built.setAttribute("rel", "noopener noreferrer");
      }
      if (tag === "IMG") built.setAttribute("loading", "lazy");
      copy(el, built);
      target.append(built);
    }
  };
  copy(parsed.body, output);
  return output;
}

export function formatReleaseDate(value: string | undefined): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
