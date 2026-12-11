// @vitest-environment jsdom
import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  COMMUNITY_PLUGINS_URL,
  RELEASE_HISTORY_MAX,
  ReleaseNotesModal,
  ReleaseNotesStore,
  compareVersions,
  findReleaseIndex,
  githubRepoFromUrl,
  parseCommunityPluginRepos,
  parseReleaseList,
  pendingUpdates,
  recentReleaseVersions,
  releaseSummary,
  releaseTagCandidates,
  releaseVersionsInRange,
  rowUpdateButton,
  sameTag,
  sanitizeReleaseHtml,
  updateTargetOf,
  updateVersionOf,
  versionNumber,
} from "../src/release-notes";
import { createPluginRowDom, createTestHost } from "./fixtures";
import { setRequestHandler } from "./obsidian-runtime";

beforeEach(() => {
  setRequestHandler(async () => {
    throw new Error("测试未配置网络响应");
  });
});

describe("更新说明与跨版本范围解析", () => {
  test("tag 候选同时覆盖 2.12.0 与 v2.12.0 两种写法", () => {
    expect(releaseTagCandidates("2.12.0")).toEqual(["2.12.0", "v2.12.0"]);
    expect(releaseTagCandidates("v2.12.0")).toEqual(["v2.12.0", "2.12.0"]);
    expect(releaseTagCandidates("")).toEqual([]);
    expect(sameTag("v2.12.0", "2.12.0")).toBe(true);
    expect(sameTag("V2.12.0", "2.12.0")).toBe(true);
    expect(sameTag("v2.12.0", "2.11.1")).toBe(false);
    expect(sameTag("", "")).toBe(false);
  });

  test("仓库与目标版本取自 app.plugins.updates，非法值一律丢弃", () => {
    const app = {
      plugins: {
        updates: {
          "custom-sidebar-icons": { repo: "Raven-Pensieve/obsidian-custom-icons", version: "2.12.0" },
          "bad-repo": { repo: "not a repo", version: "1.0.0" },
          "no-repo": { version: "1.0.0" },
        },
      },
    };
    expect(updateTargetOf(app, "custom-sidebar-icons")).toEqual({
      repo: "Raven-Pensieve/obsidian-custom-icons",
      version: "2.12.0",
    });
    expect(updateTargetOf(app, "bad-repo")).toBeNull();
    expect(updateTargetOf(app, "no-repo")).toBeNull();
    expect(updateTargetOf(app, "absent")).toBeNull();
    expect(updateTargetOf(null, "absent")).toBeNull();
    expect(pendingUpdates(app)).toEqual({
      "custom-sidebar-icons": "2.12.0",
      "bad-repo": "1.0.0",
      "no-repo": "1.0.0",
    });
  });

  test("版本号按数字段比较，v 前缀与预发布后缀不影响", () => {
    expect(versionNumber("v1.2.3-beta.1")).toBe("1.2.3");
    expect(versionNumber("release-2")).toBe("");
    expect(compareVersions("1.10.0", "1.9.0")).toBe(1);
    expect(compareVersions("v1.2.0", "1.2.0")).toBe(0);
    expect(compareVersions("1.2", "1.2.0")).toBe(0);
    expect(compareVersions("1.1.9", "1.2.0")).toBe(-1);
  });

  test("只取 (已装, 目标] 区间内 release，按新版在前且 v 前缀去重", () => {
    const payload = [
      { tag_name: "v1.3.0", body: "三项", published_at: "2026-11-01T00:00:00Z" },
      { tag_name: "1.3.0", body: "重复" },
      { tag_name: "1.2.0", body: "两项" },
      { tag_name: "1.1.0", body: "一项" },
      { tag_name: "1.0.0", body: "旧版" },
      { tag_name: "1.4.0", body: "超前版本" },
      { body: "没有 tag" },
    ];
    const notes = parseReleaseList(payload);
    expect(notes).toHaveLength(6);
    const range = releaseVersionsInRange(notes, "1.0.0", "1.3.0");
    expect(range.map((n) => n.tag)).toEqual(["v1.3.0", "1.2.0", "1.1.0"]);
    expect(releaseVersionsInRange(notes, "1.2.0", "1.3.0").map((n) => n.tag)).toEqual(["v1.3.0"]);
    expect(releaseVersionsInRange(notes, "1.3.0", "1.3.0")).toHaveLength(0);
    expect(releaseVersionsInRange(notes, "", "1.2.0").map((n) => n.tag)).toEqual(["1.2.0"]);
    expect(releaseSummary(range)).toEqual({
      count: 3,
      skipped: 2,
      text: "跨越 3 个版本（跳过 2 个中间版本）",
    });
    expect(releaseSummary([notes[0]])).toEqual({
      count: 1,
      skipped: 0,
      text: "单个版本更新",
    });
  });

  test("DOM 行待更新按钮与 tooltip 版本号提取", () => {
    const row = createPluginRowDom(document, {
      id: "demo",
      name: "Demo",
      updateButtonText: "Update",
      updateTooltip: "Update to 2.4.1",
    });
    expect(rowUpdateButton(row)?.textContent).toBe("Update");
    expect(updateVersionOf(row, {})).toBe("2.4.1");
    expect(updateVersionOf(row, { demo: "2.5.0" })).toBe("2.5.0");
  });

  test("sanitizeReleaseHtml 过滤脚本与危险协议，保留安全链接属性", () => {
    const cleaned = sanitizeReleaseHtml(
      document,
      '<h2>Update</h2><script>alert(1)</script><iframe src="https://evil.invalid"></iframe><a href="javascript:alert(1)" onclick="hack()">Bad</a><a href="https://github.com/a/b">Good</a><img src="https://example.com/a.png" onerror="x()"><img src="javascript:bad()">',
    );
    expect(cleaned.querySelector("script")).toBeNull();
    expect(cleaned.querySelector("iframe")).toBeNull();
    const links = [...cleaned.querySelectorAll("a")];
    expect(links[0].hasAttribute("href")).toBe(false);
    expect(links[0].hasAttribute("onclick")).toBe(false);
    expect(links[1].getAttribute("href")).toBe("https://github.com/a/b");
    expect(links[1].getAttribute("target")).toBe("_blank");
    expect(links[1].getAttribute("rel")).toBe("noopener noreferrer");
    const imgs = [...cleaned.querySelectorAll("img")];
    expect(imgs[0].getAttribute("src")).toBe("https://example.com/a.png");
    expect(imgs[0].hasAttribute("onerror")).toBe(false);
    expect(imgs[0].getAttribute("loading")).toBe("lazy");
    expect(imgs[1].hasAttribute("src")).toBe(false);
  });

  test("githubRepoFromUrl、社区插件索引解析与历史版本去重定位", () => {
    expect(githubRepoFromUrl("https://github.com/huangchen-byte/obsidian-amos-plugin-management")).toBe(
      "huangchen-byte/obsidian-amos-plugin-management",
    );
    expect(githubRepoFromUrl("https://www.github.com/a/b.git")).toBe("a/b");
    expect(githubRepoFromUrl("https://github.com/huangchen-byte")).toBe("");
    expect(githubRepoFromUrl("https://github.com/sponsors/someone")).toBe("");
    expect(githubRepoFromUrl("https://example.com/a/b")).toBe("");
    expect(githubRepoFromUrl("not-a-url")).toBe("");

    expect(
      parseCommunityPluginRepos([
        { id: "dataview", repo: "blacksmithgu/obsidian-dataview" },
        { id: "bad", repo: "invalid repo" },
        { id: "", repo: "a/b" },
        null,
      ]),
    ).toEqual({
      dataview: "blacksmithgu/obsidian-dataview",
    });

    const history = recentReleaseVersions(
      [
        { kind: "markdown", tag: "v1.3.0", body: "3" },
        { kind: "markdown", tag: "1.3.0", body: "dup" },
        { kind: "markdown", tag: "v1.2.0", body: "2" },
        { kind: "markdown", tag: "v1.1.0", body: "1" },
        { kind: "markdown", tag: "", body: "empty" },
      ],
      2,
    );
    expect(history.map((n) => n.tag)).toEqual(["v1.3.0", "v1.2.0"]);

    const fullHistory = [
      { kind: "markdown" as const, tag: "v1.3.0", body: "3" },
      { kind: "markdown" as const, tag: "v1.2.0", body: "2" },
      { kind: "markdown" as const, tag: "v1.1.0", body: "1" },
    ];
    expect(findReleaseIndex(fullHistory, "1.2.0")).toBe(1);
    expect(findReleaseIndex(fullHistory, "1.2.0-beta.1")).toBe(1);
    expect(findReleaseIndex(fullHistory, "9.9.9")).toBe(0);
    expect(findReleaseIndex([], "1.0.0")).toBe(0);
  });
});

describe("ReleaseNotesStore 网络抓取、Atom 降级、缓存淘汰与弹窗翻页", () => {
  test("GitHub API 限流时自动降级到 Atom XML，命中缓存并返回 from=cache", async () => {
    const { plugin, files } = createTestHost();
    const store = new ReleaseNotesStore(plugin);

    setRequestHandler(async (opts) => {
      const url = (opts as { url: string }).url;
      if (url.includes("api.github.com")) return { status: 403, json: {} };
      if (url.endsWith("/releases.atom")) {
        return {
          status: 200,
          text: `<?xml version="1.0" encoding="utf-8"?>
            <feed xmlns="http://www.w3.org/2005/Atom">
              <entry>
                <title>v1.2.0</title>
                <updated>2026-11-15T10:00:00Z</updated>
                <link href="https://github.com/a/b/releases/tag/v1.2.0" />
                <content type="html">&lt;p&gt;Atom notes&lt;/p&gt;</content>
              </entry>
            </feed>`,
        };
      }
      return { status: 404, json: {} };
    });

    const first = await store.resolve("a/b", "1.2.0");
    expect(first?.from).toBe("network");
    expect(first?.kind).toBe("html");
    expect(first?.html).toContain("Atom notes");
    expect(files.has(store.filePath)).toBe(true);

    setRequestHandler(async () => {
      throw new Error("should not hit network on cache hit");
    });
    const second = await store.resolve("a/b", "1.2.0");
    expect(second?.from).toBe("cache");
  });

  test("缓存超过 80 条上限时按最近保存时间淘汰最旧记录", async () => {
    const { plugin, files } = createTestHost();
    const store = new ReleaseNotesStore(plugin);
    for (let i = 0; i < 85; i++) {
      store.entries[`a/b@${i}`] = {
        kind: "markdown",
        body: `note ${i}`,
        tag: `${i}`,
        savedAt: i + 1,
      };
    }
    await store.persist();
    expect(Object.keys(store.entries)).toHaveLength(80);
    expect(store.entries["a/b@0"]).toBeUndefined();
    expect(store.entries["a/b@84"]).toBeDefined();
    expect(JSON.parse(files.get(store.filePath)!).entries["a/b@4"]).toBeUndefined();
  });

  test("ReleaseNotesModal 渲染多版本翻页并在关闭后安全放弃异步结果", async () => {
    const { plugin } = createTestHost();
    plugin.releaseNotes.resolveRange = vi.fn(async () => [
      { kind: "markdown" as const, tag: "v1.3.0", body: "Latest note", publishedAt: "2026-11-02T00:00:00Z" },
      { kind: "html" as const, tag: "v1.2.0", html: "<p>Older html</p>", publishedAt: "2026-10-01T00:00:00Z" },
    ]);

    const modal = new ReleaseNotesModal(plugin, {
      id: "demo",
      name: "Demo",
      repo: "a/b",
      version: "1.3.0",
      installedVersion: "1.1.0",
    });
    modal.open();

    await vi.waitFor(() => {
      expect(modal.contentEl.querySelector(".pzn-release-span")?.textContent).toContain("跨越 2 个版本");
    });
    expect(modal.contentEl.querySelector(".pzn-release-stage")?.classList.contains("has-nav")).toBe(true);
    expect(modal.contentEl.querySelector(".pzn-actions")).not.toBeNull();
    expect(modal.contentEl.querySelector(".pzn-release-body")?.classList.contains("markdown-rendered")).toBe(true);
    const [prevBtn, nextBtn] = [...modal.contentEl.querySelectorAll<HTMLButtonElement>(".pzn-release-nav")];
    expect(prevBtn.disabled).toBe(true);
    expect(nextBtn.disabled).toBe(false);
    expect(modal.contentEl.querySelector(".pzn-release-index")?.textContent).toBe("第 1/2 版");

    nextBtn.click();
    await vi.waitFor(() => {
      expect(modal.contentEl.querySelector(".pzn-release-index")?.textContent).toBe("第 2/2 版");
      expect(modal.contentEl.querySelector(".pzn-release-body")?.textContent).toContain("Older html");
    });
    expect(prevBtn.disabled).toBe(false);
    expect(nextBtn.disabled).toBe(true);
    modal.close();
    expect(plugin.editors.has(modal)).toBe(false);

    // Close before resolveRange completes should not throw or populate
    let release!: () => void;
    plugin.releaseNotes.resolveRange = () =>
      new Promise((resolve) => {
        release = () => resolve([{ kind: "markdown", tag: "v1.0.0", body: "late" }]);
      });
    const abortedModal = new ReleaseNotesModal(plugin, {
      id: "demo",
      name: "Demo",
      repo: "a/b",
      version: "1.0.0",
    });
    abortedModal.open();
    abortedModal.close();
    release();
    await Promise.resolve();
    expect(abortedModal.contentEl.childElementCount).toBe(0);
  });

  test("ReleaseNotesStore.resolveRepo 支持社区索引缓存持久化与 authorUrl 兜底", async () => {
    const { plugin, files } = createTestHost();
    const store = new ReleaseNotesStore(plugin);

    expect(await store.resolveRepo("p1", { knownRepo: "owner/p1" })).toBe("owner/p1");
    expect(store.repos.p1).toBe("owner/p1");

    let fetchCount = 0;
    setRequestHandler(async (opts) => {
      const url = (opts as { url: string }).url;
      if (url === COMMUNITY_PLUGINS_URL) {
        fetchCount += 1;
        return {
          status: 200,
          json: [{ id: "dataview", repo: "blacksmithgu/obsidian-dataview" }],
        };
      }
      return { status: 404, json: {} };
    });

    expect(await store.resolveRepo("dataview")).toBe("blacksmithgu/obsidian-dataview");
    expect(fetchCount).toBe(1);
    expect(files.has(store.filePath)).toBe(true);

    // Second lookup reads cached repo without hitting network
    setRequestHandler(async () => {
      throw new Error("should not fetch network when repo cached");
    });
    const reloaded = new ReleaseNotesStore(plugin);
    expect(await reloaded.resolveRepo("dataview")).toBe("blacksmithgu/obsidian-dataview");

    // Non-community plugin falls back to authorUrl when it points to a repo
    expect(
      await reloaded.resolveRepo("custom", {
        authorUrl: "https://github.com/custom-org/custom-plugin",
      }),
    ).toBe("custom-org/custom-plugin");
    // Pure profile URL must not be treated as a repo
    expect(
      await reloaded.resolveRepo("profile-only", {
        authorUrl: "https://github.com/custom-org",
      }),
    ).toBe("");
  });

  test("ReleaseNotesStore.resolveHistory 支持 API、Atom 与本地缓存降级", async () => {
    expect(RELEASE_HISTORY_MAX).toBe(10);
    const { plugin } = createTestHost();
    const store = new ReleaseNotesStore(plugin);

    setRequestHandler(async (opts) => {
      const url = (opts as { url: string }).url;
      if (url.includes("/releases?per_page=10")) {
        return {
          status: 200,
          json: [
            { tag_name: "v0.9.0", body: "Latest 0.9.0", published_at: "2026-12-11T00:00:00Z" },
            { tag_name: "v0.8.9", body: "Prev 0.8.9", published_at: "2026-12-01T00:00:00Z" },
          ],
        };
      }
      return { status: 404, json: {} };
    });

    const notes = await store.resolveHistory("huangchen-byte/demo", "0.9.0");
    expect(notes.map((n) => n.tag)).toEqual(["v0.9.0", "v0.8.9"]);
    expect(notes[0].from).toBe("network");

    // Offline fallback reads cached entries sorted by version desc
    setRequestHandler(async () => {
      throw new Error("offline");
    });
    const offline = await store.resolveHistory("huangchen-byte/demo", "0.8.9");
    expect(offline.map((n) => n.tag)).toEqual(["v0.9.0", "v0.8.9"]);
    expect(offline[0].from).toBe("cache");
  });

  test("ReleaseNotesModal 在 history 模式下定位当前版本、支持翻页并处理无仓库空态", async () => {
    const { plugin } = createTestHost();
    plugin.releaseNotes.resolveRepo = vi.fn(async () => "a/b");
    plugin.releaseNotes.resolveHistory = vi.fn(async () => [
      { kind: "markdown" as const, tag: "v1.3.0", body: "Newest 1.3.0", publishedAt: "2026-12-10T00:00:00Z" },
      { kind: "markdown" as const, tag: "v1.2.0", body: "Installed 1.2.0", publishedAt: "2026-11-20T00:00:00Z" },
    ]);

    const modal = new ReleaseNotesModal(plugin, {
      id: "demo",
      name: "Demo",
      installedVersion: "1.2.0",
      mode: "history",
    });
    modal.open();

    await vi.waitFor(() => {
      expect(modal.contentEl.querySelector(".pzn-release-version")?.textContent).toBe("v1.2.0");
      expect(modal.contentEl.querySelector(".pzn-release-span")?.textContent).toBe("当前已安装");
      expect(modal.contentEl.querySelector(".pzn-release-span")?.classList.contains("is-current")).toBe(true);
      expect(modal.contentEl.querySelector(".pzn-release-repo")?.textContent).toBe("a/b");
    });

    const [prevBtn] = [...modal.contentEl.querySelectorAll<HTMLButtonElement>(".pzn-release-nav")];
    prevBtn.click();
    await vi.waitFor(() => {
      expect(modal.contentEl.querySelector(".pzn-release-version")?.textContent).toBe("v1.3.0");
      expect(modal.contentEl.querySelector(".pzn-release-span")?.textContent).toBe("最新版本");
      expect(modal.contentEl.querySelector(".pzn-release-span")?.classList.contains("is-current")).toBe(false);
    });
    modal.close();

    // Missing repo shows friendly message and disables browser button
    plugin.releaseNotes.resolveRepo = vi.fn(async () => "");
    const missingModal = new ReleaseNotesModal(plugin, {
      id: "local-only",
      name: "Local Only",
      installedVersion: "1.0.0",
      mode: "history",
    });
    missingModal.open();
    await vi.waitFor(() => {
      expect(missingModal.contentEl.querySelector(".pzn-release-body")?.textContent).toContain("暂未找到");
    });
    expect(missingModal.contentEl.querySelector<HTMLButtonElement>(".pzn-text-button")?.disabled).toBe(true);
    missingModal.close();
  });
});
