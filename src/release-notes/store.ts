import { requestUrl, type App, type PluginManifest } from "obsidian";
import { createNullRecord, isRecord, safeReadJson } from "../shared";
import {
  COMMUNITY_PLUGINS_URL,
  RELEASE_API,
  RELEASE_CACHE_MAX,
  RELEASE_HISTORY_MAX,
  REPO_INDEX_TTL_MS,
  compareVersions,
  githubRepoFromUrl,
  isValidRepo,
  parseCommunityPluginRepos,
  parseReleaseList,
  recentReleaseVersions,
  releaseTagCandidates,
  releaseVersionsInRange,
  sameTag,
  type ReleaseNoteItem,
} from "./parser";

export class ReleaseNotesStore {
  entries: Record<string, ReleaseNoteItem> = createNullRecord<ReleaseNoteItem>();
  repos: Record<string, string> = createNullRecord<string>();
  repoIndexFetchedAt = 0;
  loaded = false;
  pending: Promise<void> | null = null;
  private repoIndexPending: Promise<Record<string, string>> | null = null;

  constructor(private plugin: { app: App; manifest?: PluginManifest }) {}

  get filePath(): string {
    const dir = this.plugin.manifest?.dir || `.obsidian/plugins/${this.plugin.manifest?.id || "amos-extension-manager"}`;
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
          if (isRecord(parsed) && isRecord(parsed.entries)) {
            for (const [key, item] of Object.entries(parsed.entries)) {
              if (isRecord(item) && (typeof item.body === "string" || typeof item.html === "string")) {
                this.entries[key] = item as unknown as ReleaseNoteItem;
              }
            }
          }
          if (isRecord(parsed) && isRecord(parsed.repos)) {
            for (const [id, repo] of Object.entries(parsed.repos)) {
              if (id && isValidRepo(repo)) {
                this.repos[id] = repo.trim();
              }
            }
          }
          if (
            isRecord(parsed) &&
            typeof parsed.repoIndexFetchedAt === "number" &&
            Number.isFinite(parsed.repoIndexFetchedAt) &&
            parsed.repoIndexFetchedAt > 0
          ) {
            this.repoIndexFetchedAt = parsed.repoIndexFetchedAt;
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
      await adapter.write(
        this.filePath,
        JSON.stringify(
          {
            entries: this.entries,
            repos: this.repos,
            repoIndexFetchedAt: this.repoIndexFetchedAt,
          },
          null,
          2,
        ),
      );
    } catch {
      // Cache persistence is best-effort.
    }
  }

  rememberRepo(id: string, repo: string): void {
    if (id && isValidRepo(repo)) {
      this.repos[id] = repo.trim();
    }
  }

  async fetchCommunityRepos(force = false): Promise<Record<string, string>> {
    await this.load();
    if (
      !force &&
      this.repoIndexFetchedAt > 0 &&
      Date.now() - this.repoIndexFetchedAt < REPO_INDEX_TTL_MS &&
      Object.keys(this.repos).length > 0
    ) {
      return this.repos;
    }
    if (this.repoIndexPending) return this.repoIndexPending;
    this.repoIndexPending = (async () => {
      try {
        const response = await requestUrl({ url: COMMUNITY_PLUGINS_URL, throw: false });
        if (response.status === 200) {
          const parsed = safeReadJson(response);
          if (parsed.ok) {
            const index = parseCommunityPluginRepos(parsed.value);
            Object.assign(this.repos, index);
            this.repoIndexFetchedAt = Date.now();
            await this.persist();
          }
        }
      } catch {
        // Network failures fall back to cached repos.
      } finally {
        this.repoIndexPending = null;
      }
      return this.repos;
    })();
    return this.repoIndexPending;
  }

  async resolveRepo(id: string, options?: { knownRepo?: string; authorUrl?: string }): Promise<string> {
    if (options?.knownRepo && isValidRepo(options.knownRepo)) {
      this.rememberRepo(id, options.knownRepo);
      return options.knownRepo.trim();
    }
    await this.load();
    const cached = this.repos[id];
    if (isValidRepo(cached)) return cached.trim();
    await this.fetchCommunityRepos();
    const fetched = this.repos[id];
    if (isValidRepo(fetched)) return fetched.trim();
    const fromAuthor = githubRepoFromUrl(options?.authorUrl);
    if (fromAuthor) {
      this.rememberRepo(id, fromAuthor);
      return fromAuthor;
    }
    return "";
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
      const parsed = safeReadJson(response);
      if (!parsed.ok || !isRecord(parsed.value)) return null;
      const data = parsed.value;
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

  async fromReleaseApi(repo: string, perPage = 100): Promise<ReleaseNoteItem[] | null> {
    const size = Math.max(1, Math.min(100, Math.floor(perPage)));
    let response;
    try {
      response = await requestUrl({
        url: `${RELEASE_API}/${repo}/releases?per_page=${size}`,
        headers: { Accept: "application/vnd.github+json" },
        throw: false,
      });
    } catch {
      return null;
    }
    if (response.status !== 200) return null;
    const parsed = safeReadJson(response);
    return parsed.ok ? parseReleaseList(parsed.value) : null;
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

  async resolveHistory(
    repo: string,
    installedVersion = "",
    limit = RELEASE_HISTORY_MAX,
  ): Promise<ReleaseNoteItem[]> {
    await this.load();
    const network = (await this.fromReleaseApi(repo, limit)) || (await this.atomEntries(repo));
    let selected = recentReleaseVersions(network, limit);
    if (!selected.length) {
      const cached = Object.keys(this.entries)
        .filter((key) => key.toLowerCase().startsWith(`${repo.toLowerCase()}@`))
        .map((key) => this.entries[key])
        .sort((a, b) => compareVersions(b.tag, a.tag) || (b.savedAt || 0) - (a.savedAt || 0));
      selected = recentReleaseVersions(cached, limit);
    }
    if (!selected.length) {
      const single =
        (installedVersion ? await this.resolve(repo, installedVersion) : null) ||
        (await this.resolve(repo, ""));
      return single ? [single] : [];
    }
    const result: ReleaseNoteItem[] = [];
    for (const note of selected) {
      const key = `${repo.toLowerCase()}@${note.tag || "latest"}`.toLowerCase();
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
