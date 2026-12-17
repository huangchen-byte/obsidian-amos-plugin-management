import { Component, MarkdownRenderer, Modal, type App } from "obsidian";
import { element } from "../shared";
import {
  findReleaseIndex,
  formatReleaseDate,
  releaseSummary,
  sameTag,
  sanitizeReleaseHtml,
  updateTargetOf,
  versionNumber,
  type ReleaseNoteItem,
  type ReleaseNotesMode,
} from "./parser";
import type { ReleaseNotesStore } from "./store";

export interface ReleaseNotesModalHost {
  app: App;
  releaseNotes: ReleaseNotesStore;
  editors: Set<Modal>;
}

export class ReleaseNotesModal extends Modal {
  private closed = false;
  private repo = "";
  private url = "";
  private notes: ReleaseNoteItem[] = [];
  private index = 0;
  private renderComponent?: Component;
  private refs?: {
    stage: HTMLElement;
    versionTag: HTMLElement;
    spanTag: HTMLElement;
    indexTag: HTMLElement;
    repoTag: HTMLElement;
    dateTag: HTMLElement;
    body: HTMLElement;
    prevBtn: HTMLButtonElement;
    nextBtn: HTMLButtonElement;
    browserBtn: HTMLButtonElement;
  };

  constructor(
    private owner: ReleaseNotesModalHost,
    private options: {
      id: string;
      name: string;
      repo?: string;
      version?: string;
      installedVersion?: string;
      authorUrl?: string;
      mode?: ReleaseNotesMode;
    },
  ) {
    super(owner.app);
  }

  onOpen() {
    const { name, repo, version, installedVersion } = this.options;
    const mode = this.options.mode ?? "update";
    this.closed = false;
    this.repo = repo?.trim() || "";
    this.setTitle(name || this.repo || this.options.id);
    this.modalEl.classList.add("pzn-modal", "pzn-release-modal");
    this.contentEl.dataset.baIgnore = "";
    const doc = this.contentEl.ownerDocument;
    this.contentEl.replaceChildren();

    const meta = element(doc, "div", "pzn-release-meta");
    const initialVersion =
      mode === "history"
        ? installedVersion
          ? `v${installedVersion}`
          : "最新版本"
        : installedVersion
          ? `v${installedVersion} → v${version}`
          : version
            ? `v${version}`
            : "最新版本";
    const versionTag = element(doc, "span", "pzn-release-version", initialVersion);
    const spanTag = element(doc, "span", "pzn-release-span");
    spanTag.hidden = true;
    const indexTag = element(doc, "span", "pzn-release-index");
    indexTag.hidden = true;
    const repoTag = element(doc, "span", "pzn-release-repo", this.repo || (mode === "history" ? "正在定位仓库…" : ""));
    const dateTag = element(doc, "span", "pzn-release-date");
    meta.append(versionTag, spanTag, indexTag, repoTag, dateTag);

    const body = element(doc, "div", "pzn-release-body markdown-rendered", "正在读取更新说明…");
    body.classList.add("is-loading");

    const stage = element(doc, "div", "pzn-release-stage");
    const prevBtn = element(doc, "button", "pzn-release-nav", "‹");
    prevBtn.type = "button";
    prevBtn.title = "上一个版本（更新的版本）";
    prevBtn.setAttribute("aria-label", "上一个版本");
    prevBtn.hidden = true;
    const nextBtn = element(doc, "button", "pzn-release-nav", "›");
    nextBtn.type = "button";
    nextBtn.title = "下一个版本（更早的版本）";
    nextBtn.setAttribute("aria-label", "下一个版本");
    nextBtn.hidden = true;
    prevBtn.addEventListener("click", () => {
      void this.showIndex(this.index - 1);
    });
    nextBtn.addEventListener("click", () => {
      void this.showIndex(this.index + 1);
    });
    stage.append(prevBtn, body, nextBtn);

    const actions = element(doc, "div", "pzn-actions");
    const browserBtn = element(doc, "button", "pzn-text-button", "在浏览器打开 ↗");
    browserBtn.type = "button";
    browserBtn.disabled = !this.repo;
    browserBtn.addEventListener("click", () => this.openInBrowser());
    const closeBtn = element(doc, "button", "mod-cta", "关闭");
    closeBtn.type = "button";
    closeBtn.addEventListener("click", () => this.close());
    actions.append(browserBtn, closeBtn);

    this.contentEl.append(meta, stage, actions);
    this.refs = { stage, versionTag, spanTag, indexTag, repoTag, dateTag, body, prevBtn, nextBtn, browserBtn };
    this.owner.editors.add(this);
    void this.load();
  }

  async showIndex(index: number) {
    if (this.closed || !this.notes.length || !this.refs) return;
    const total = this.notes.length;
    this.index = Math.max(0, Math.min(total - 1, index));
    const note = this.notes[this.index];
    const mode = this.options.mode ?? "update";
    const { installedVersion, version } = this.options;
    const { versionTag, spanTag, indexTag, dateTag, body, prevBtn, nextBtn } = this.refs;
    const doc = body.ownerDocument;

    if (mode === "history") {
      versionTag.textContent = note.tag || (installedVersion ? `v${installedVersion}` : "最新版本");
      const isInstalled =
        Boolean(installedVersion) &&
        (sameTag(note.tag, installedVersion!) ||
          (Boolean(versionNumber(installedVersion!)) && versionNumber(note.tag) === versionNumber(installedVersion!)));
      if (isInstalled && this.index === 0) {
        spanTag.textContent = "当前最新";
        spanTag.hidden = false;
        spanTag.classList.add("is-current");
      } else if (isInstalled) {
        spanTag.textContent = "当前已安装";
        spanTag.hidden = false;
        spanTag.classList.add("is-current");
      } else if (this.index === 0) {
        spanTag.textContent = "最新版本";
        spanTag.hidden = false;
        spanTag.classList.remove("is-current");
      } else {
        spanTag.hidden = true;
        spanTag.textContent = "";
        spanTag.classList.remove("is-current");
      }
    } else if (note.tag) {
      versionTag.textContent =
        total === 1 && installedVersion && version ? `v${installedVersion} → v${version}` : note.tag;
    }
    indexTag.hidden = total <= 1;
    indexTag.textContent = total > 1 ? `第 ${this.index + 1}/${total} 版` : "";
    prevBtn.hidden = total <= 1;
    nextBtn.hidden = total <= 1;
    prevBtn.disabled = this.index === 0;
    nextBtn.disabled = this.index === total - 1;

    const date = formatReleaseDate(note.publishedAt);
    dateTag.textContent = date ? `发布于 ${date}` : "";
    this.url =
      note.url ||
      (this.repo ? `https://github.com/${this.repo}/releases/tag/${encodeURIComponent(note.tag || version || "")}` : "");

    body.classList.remove("is-loading", "is-empty");
    body.replaceChildren();
    if (note.kind === "html" && note.html) {
      body.append(sanitizeReleaseHtml(doc, note.html));
    } else if (note.body) {
      this.renderComponent?.unload();
      this.renderComponent = new Component();
      this.renderComponent.load();
      await MarkdownRenderer.render(this.app, note.body, body, "", this.renderComponent);
    } else {
      body.classList.add("is-empty");
      body.textContent = "这个版本没有填写文字说明。";
    }
  }

  openInBrowser() {
    if (!this.url && !this.repo) return;
    const { version } = this.options;
    const fallback = version
      ? `https://github.com/${this.repo}/releases/tag/${encodeURIComponent(version)}`
      : `https://github.com/${this.repo}/releases`;
    window.open(this.url || fallback, "_blank", "noopener,noreferrer");
  }

  async load() {
    if (!this.refs) return;
    const { id, version = "", installedVersion, authorUrl } = this.options;
    const mode = this.options.mode ?? "update";
    const { spanTag, repoTag, body, browserBtn } = this.refs;

    if (mode === "history") {
      if (!this.repo) {
        this.repo = await this.owner.releaseNotes.resolveRepo(id, {
          knownRepo: updateTargetOf(this.app, id)?.repo,
          authorUrl,
        });
      }
      if (this.closed) return;
      if (!this.repo) {
        body.classList.remove("is-loading");
        body.classList.add("is-empty");
        repoTag.textContent = "";
        browserBtn.disabled = true;
        body.textContent = "暂未找到该插件的 GitHub 仓库信息（可能为本地或未上架社区商店的插件）。";
        return;
      }
      repoTag.textContent = this.repo;
      browserBtn.disabled = false;
      const notes = await this.owner.releaseNotes.resolveHistory(this.repo, installedVersion || "");
      if (this.closed) return;
      body.classList.remove("is-loading");
      if (!notes.length) {
        body.classList.add("is-empty");
        body.textContent = "没拿到该插件的更新说明（可能是网络或 GitHub 限流），可以直接在浏览器查看。";
        return;
      }
      this.notes = notes;
      this.refs.stage.classList.toggle("has-nav", notes.length > 1);
      if (notes.length > 1) this.modalEl.classList.add("is-multi");
      const startIndex = findReleaseIndex(notes, installedVersion || "");
      await this.showIndex(startIndex);
      return;
    }

    const notes = await this.owner.releaseNotes.resolveRange(this.repo, installedVersion || "", version);
    if (this.closed) return;
    body.classList.remove("is-loading");
    if (!notes.length) {
      body.classList.add("is-empty");
      body.textContent = "没拿到这个版本的更新说明（可能是网络或 GitHub 限流），可以直接在浏览器查看。";
      return;
    }
    this.notes = notes;
    const summary = releaseSummary(notes);
    spanTag.hidden = !summary.text;
    spanTag.textContent = summary.text;
    this.refs.stage.classList.toggle("has-nav", notes.length > 1);
    if (notes.length > 1) this.modalEl.classList.add("is-multi");
    await this.showIndex(0);
  }

  onClose() {
    this.closed = true;
    this.renderComponent?.unload();
    this.renderComponent = undefined;
    this.owner.editors.delete(this);
    this.contentEl.replaceChildren();
  }
}
