import { requestUrl, type App, type PluginManifest } from "obsidian";
import { record } from "../shared/types";
import {
  RELEASE_API,
  RELEASE_CACHE_MAX,
  parseReleaseList,
  releaseTagCandidates,
  releaseVersionsInRange,
  sameTag,
  type ReleaseNoteItem,
} from "./parser";

export class ReleaseNotesStore {
  entries: Record<string, ReleaseNoteItem> = Object.create(null);
  loaded = false;
  pending: Promise<void> | null = null;

  constructor(private plugin: { app: App; manifest?: PluginManifest }) {}

  get filePath(): string {
    const dir = this.plugin.manifest?.dir || `.obsidian/plugins/${this.plugin.manifest?.id || "plugin-zh-notes"}`;
    return `${dir}/release-notes.json`;
  }

  async load(): Promise<void> {
    if (this.loaded) return;
    if (this.pending) return this.pending;
    this.pending = (async () => {
      try {
        const adapter = this.plugin.app?.vault?.adapter;
        if (adapter && (await adapter.exists(this.filePath))) {
          const parsed: unknown = JSON.parse(await adapter.read(this.filePath));
          if (record(parsed) && record(parsed.entries)) {
            for (const [key, item] of Object.entries(parsed.entries)) {
              if (record(item) && (typeof item.body === "string" || typeof item.html === "string")) {
                this.entries[key] = item as unknown as ReleaseNoteItem;
              }
            }
          }
        }
      } catch {
        // Ignore broken release-notes cache and re-fetch on demand.
      }
      this.loaded = true;
    })();
    return this.pending;
  }

  async persist(): Promise<void> {
    const adapter = this.plugin.app?.vault?.adapter;
    if (!adapter) return;
    const keys = Object.keys(this.entries).sort((a, b) => (this.entries[b].savedAt || 0) - (this.entries[a].savedAt || 0));
    for (const stale of keys.slice(RELEASE_CACHE_MAX)) delete this.entries[stale];
    try {
      await adapter.write(this.filePath, JSON.stringify({ entries: this.entries }, null, 2));
    } catch {
      // Cache persistence is best-effort.
    }
  }

  async resolve(repo: string, version: string): Promise<ReleaseNoteItem | null> {
    await this.load();
    const key = `${repo.toLowerCase()}@${version || "latest"}`.toLowerCase();
    const cached = this.entries[key];
    if (cached?.tag && (cached.body || cached.html)) return { ...cached, from: "cache" };

    const note = (await this.fromApi(repo, version)) || (await this.fromAtom(repo, version));
    if (!note) return null;
    this.entries[key] = { ...note, repo, savedAt: Date.now() };
    await this.persist();
    return { ...note, from: "network" };
  }

  async fromApi(repo: string, version: string): Promise<ReleaseNoteItem | null> {
    const tags = releaseTagCandidates(version);
    const urls = tags.map((tag) => `${RELEASE_API}/${repo}/releases/tags/${encodeURIComponent(tag)}`);
    if (!urls.length) urls.push(`${RELEASE_API}/${repo}/releases/latest`);
    for (const url of urls) {
      let response;
      try {
        response = await requestUrl({ url, headers: { Accept: "application/vnd.github+json" }, throw: false });
      } catch {
        return null;
      }
      if (response.status === 404) continue;
      if (response.status !== 200) return null;
      let data: unknown;
      try {
        data = response.json;
      } catch {
        return null;
      }
      if (!record(data)) return null;
      return {
        kind: "markdown",
        body: typeof data.body === "string" ? data.body.trim() : "",
        tag: typeof data.tag_name === "string" ? data.tag_name : version || "",
        name: typeof data.name === "string" ? data.name : "",
        publishedAt: typeof data.published_at === "string" ? data.published_at : "",
        url: typeof data.html_url === "string" ? data.html_url : "",
      };
    }
    return null;
  }

  async fromReleaseApi(repo: string): Promise<ReleaseNoteItem[] | null> {
    let response;
    try {
      response = await requestUrl({
        url: `${RELEASE_API}/${repo}/releases?per_page=100`,
        headers: { Accept: "application/vnd.github+json" },
        throw: false,
      });
    } catch {
      return null;
    }
    if (response.status !== 200) return null;
    let payload: unknown;
    try {
      payload = response.json;
    } catch {
      return null;
    }
    return parseReleaseList(payload);
  }

  async atomEntries(repo: string): Promise<ReleaseNoteItem[] | null> {
    let response;
    try {
      response = await requestUrl({ url: `https://github.com/${repo}/releases.atom`, throw: false });
    } catch {
      return null;
    }
    if (response.status !== 200 || !response.text) return null;
    const doc = new DOMParser().parseFromString(response.text, "application/xml");
    const entries = [...doc.getElementsByTagName("entry")];
    if (!entries.length) return null;
    const read = (entry: Element, tag: string) => {
      const node = entry.getElementsByTagName(tag)[0];
      return node ? node.textContent || "" : "";
    };
    return entries
      .map((entry): ReleaseNoteItem => {
        const link = entry.getElementsByTagName("link")[0];
        return {
          kind: "html",
          html: read(entry, "content"),
          tag: read(entry, "title"),
          publishedAt: read(entry, "updated") || "",
          url: link ? link.getAttribute("href") || "" : "",
        };
      })
      .filter((note) => note.tag && note.html?.trim());
  }

  async fromAtom(repo: string, version: string): Promise<ReleaseNoteItem | null> {
    const entries = await this.atomEntries(repo);
    if (!entries) return null;
    const entry = entries.find((item) => sameTag(item.tag, version)) || entries[0];
    return entry ? { ...entry, tag: entry.tag || version || "" } : null;
  }

  async resolveRange(repo: string, installed: string, target: string): Promise<ReleaseNoteItem[]> {
    await this.load();
    const network = (await this.fromReleaseApi(repo)) || (await this.atomEntries(repo));
    let selected = releaseVersionsInRange(network, installed, target);
    if (!selected.length) {
      const cached = Object.keys(this.entries)
        .filter((key) => key.toLowerCase().startsWith(`${repo.toLowerCase()}@`))
        .map((key) => this.entries[key]);
      selected = releaseVersionsInRange(cached, installed, target);
    }
    if (!selected.length) {
      const single = await this.resolve(repo, target);
      return single ? [single] : [];
    }
    const result: ReleaseNoteItem[] = [];
    for (const note of selected) {
      const key = `${repo.toLowerCase()}@${note.tag || target || "latest"}`.toLowerCase();
      const cached = this.entries[key];
      if (cached?.tag && (cached.body || cached.html)) {
        result.push({ ...cached, from: "cache" });
        continue;
      }
      if (note.body || note.html) this.entries[key] = { ...note, repo, savedAt: Date.now() };
      result.push({ ...note, from: "network" });
    }
    await this.persist();
    return result;
  }
}
