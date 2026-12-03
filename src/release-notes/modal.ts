import { Component, MarkdownRenderer, Modal, type App } from "obsidian";
import { element } from "../shared/dom";
import { formatReleaseDate, releaseSummary, sanitizeReleaseHtml, type ReleaseNoteItem } from "./parser";
import type { ReleaseNotesStore } from "./store";

export interface ReleaseNotesModalHost {
  app: App;
  releaseNotes: ReleaseNotesStore;
  editors: Set<Modal>;
}

export class ReleaseNotesModal extends Modal {
  private closed = false;
  private url = "";
  private notes: ReleaseNoteItem[] = [];
  private index = 0;
  private renderComponent?: Component;
  private refs?: {
    stage: HTMLElement;
    versionTag: HTMLElement;
    spanTag: HTMLElement;
    indexTag: HTMLElement;
    dateTag: HTMLElement;
    body: HTMLElement;
    prevBtn: HTMLButtonElement;
    nextBtn: HTMLButtonElement;
    browserBtn: HTMLButtonElement;
  };

  constructor(
    private owner: ReleaseNotesModalHost,
    private options: { id: string; name: string; repo: string; version: string; installedVersion?: string },
  ) {
    super(owner.app);
  }

  onOpen() {
    const { name, repo, version, installedVersion } = this.options;
    this.closed = false;
    this.setTitle(name || repo);
    this.modalEl.classList.add("pzn-modal", "pzn-release-modal");
    this.contentEl.dataset.baIgnore = "";
    const doc = this.contentEl.ownerDocument;
    this.contentEl.replaceChildren();

    const meta = element(doc, "div", "pzn-release-meta");
    const versionTag = element(
      doc,
      "span",
      "pzn-release-version",
      installedVersion ? `v${installedVersion} → v${version}` : version ? `v${version}` : "最新版本",
    );
    const spanTag = element(doc, "span", "pzn-release-span");
    spanTag.hidden = true;
    const indexTag = element(doc, "span", "pzn-release-index");
    indexTag.hidden = true;
    const repoTag = element(doc, "span", "pzn-release-repo", repo);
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
    prevBtn.addEventListener("click", () => this.showIndex(this.index - 1));
    nextBtn.addEventListener("click", () => this.showIndex(this.index + 1));
    stage.append(prevBtn, body, nextBtn);

    const actions = element(doc, "div", "pzn-actions");
    const browserBtn = element(doc, "button", "pzn-text-button", "在浏览器打开 ↗");
    browserBtn.type = "button";
    browserBtn.addEventListener("click", () => this.openInBrowser());
    const closeBtn = element(doc, "button", "mod-cta", "关闭");
    closeBtn.type = "button";
    closeBtn.addEventListener("click", () => this.close());
    actions.append(browserBtn, closeBtn);

    this.contentEl.append(meta, stage, actions);
    this.refs = { stage, versionTag, spanTag, indexTag, dateTag, body, prevBtn, nextBtn, browserBtn };
    this.owner.editors.add(this);
    void this.load();
  }

  async showIndex(index: number) {
    if (this.closed || !this.notes.length || !this.refs) return;
    const total = this.notes.length;
    this.index = Math.max(0, Math.min(total - 1, index));
    const note = this.notes[this.index];
    const { repo, installedVersion, version } = this.options;
    const { versionTag, indexTag, dateTag, body, prevBtn, nextBtn } = this.refs;
    const doc = body.ownerDocument;

    if (note.tag) {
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
    this.url = note.url || `https://github.com/${repo}/releases/tag/${encodeURIComponent(note.tag || version)}`;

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
    const { repo, version } = this.options;
    const fallback = version ? `https://github.com/${repo}/releases/tag/${encodeURIComponent(version)}` : `https://github.com/${repo}/releases`;
    window.open(this.url || fallback, "_blank", "noopener,noreferrer");
  }

  async load() {
    if (!this.refs) return;
    const { repo, version, installedVersion } = this.options;
    const { spanTag, body } = this.refs;
    const notes = await this.owner.releaseNotes.resolveRange(repo, installedVersion || "", version);
    if (this.closed) return;
    body.classList.remove("is-loading");
    if (!notes.length) {
      body.classList.add("is-empty");
      body.textContent = "没拿到这个版本的更新说明（可能是网络或 GitHub 限流），可以直接在浏览器查看。";
      return;
    }
    this.notes = notes;
    const summary = releaseSummary(notes, installedVersion || "", version);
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
