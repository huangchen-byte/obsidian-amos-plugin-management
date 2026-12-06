import { Modal, type App } from "obsidian";
import { BUILTINS } from "../builtins";
import { element } from "../shared/dom";
import type { NoteEntry, PluginData } from "../shared/types";
import { LIMITS, getNote } from "./model";

export interface NoteEditorHost {
  app: App;
  data: PluginData;
  editors: Set<Modal>;
  activeRun: { cancelled: boolean; currentId?: string; kind?: string; mode?: string; taskName?: string } | null;
  saveNote(id: string, note: NoteEntry | null): Promise<void>;
  noteSource(id: string): string;
  isAIReady(): boolean;
  generateOne(id: string, mode: "translation" | "ai"): Promise<unknown>;
  openSettings(configure?: boolean): void;
}

export class NoteEditor extends Modal {
  pluginId: string;
  private saving = false;
  private alias!: HTMLInputElement;
  private description!: HTMLTextAreaElement;
  private saveButton!: HTMLButtonElement;
  private resetButton!: HTMLButtonElement;
  private aiButton!: HTMLButtonElement;
  private status!: HTMLElement;

  constructor(
    private owner: NoteEditorHost,
    pluginId: string,
    private pluginName: string,
  ) {
    super(owner.app);
    this.pluginId = pluginId;
  }

  onOpen() {
    this.setTitle(`编辑中文备注：${this.pluginName}`);
    this.modalEl.classList.add("pzn-modal");
    this.contentEl.dataset.baIgnore = "";
    const note = getNote(this.owner.data, this.pluginId);
    const hasCustom = Object.hasOwn(this.owner.data.entries, this.pluginId);
    const hasPreset = BUILTINS.has(this.pluginId);
    const hasCache = Boolean(this.owner.data.cache?.[this.pluginId]);
    const doc = this.contentEl.ownerDocument;
    this.contentEl.replaceChildren();
    const form = element(doc, "div", "pzn-editor");

    const aliasLabel = element(doc, "label", "pzn-field pzn-editor-field");
    aliasLabel.append(element(doc, "span", "pzn-editor-label", "中文别名"));
    this.alias = element(doc, "input");
    this.alias.type = "text";
    this.alias.value = note.alias;
    this.alias.maxLength = LIMITS.alias;
    this.alias.placeholder = "例如：快速切换器；留空仅显示原名";
    aliasLabel.append(this.alias);

    const descLabel = element(doc, "label", "pzn-field pzn-editor-field");
    descLabel.append(element(doc, "span", "pzn-editor-label", "用途说明"));
    this.description = element(doc, "textarea");
    this.description.value = note.description;
    this.description.maxLength = LIMITS.description;
    this.description.rows = 4;
    this.description.placeholder = "简要记录该插件的用途或使用注意点";
    descLabel.append(this.description);

    const source = this.owner.noteSource(this.pluginId);
    const actions = element(doc, "div", "pzn-actions");
    this.resetButton = element(doc, "button", "", hasPreset ? "恢复预置" : "恢复默认");
    this.resetButton.type = "button";
    this.resetButton.hidden = !hasCustom && !hasCache;
    this.resetButton.addEventListener("click", () => void this.submit(null));

    this.aiButton = element(doc, "button", "", "AI 生成说明");
    this.aiButton.type = "button";
    this.aiButton.disabled = Boolean(this.owner.activeRun);
    this.aiButton.addEventListener("click", () => {
      if (!this.owner.isAIReady()) {
        this.close();
        this.owner.openSettings(true);
        return;
      }
      this.saving = true;
      this.saveButton.disabled = true;
      this.resetButton.disabled = true;
      this.aiButton.disabled = true;
      this.status.textContent = "正在使用 AI 生成说明…";
      this.owner
        .generateOne(this.pluginId, "ai")
        .then(
          (cached) => {
            const c = cached as NoteEntry;
            this.alias.value = c.alias;
            this.description.value = c.description;
            this.resetButton.hidden = false;
            this.status.textContent = "已生成并保存；可继续修改后点击保存。";
          },
          (error: Error) => {
            this.status.textContent = error.message;
          },
        )
        .finally(() => {
          this.saving = false;
          this.saveButton.disabled = false;
          this.resetButton.disabled = false;
          this.aiButton.disabled = false;
        });
    });

    const cancel = element(doc, "button", "", "取消");
    cancel.type = "button";
    cancel.addEventListener("click", () => this.close());
    this.saveButton = element(doc, "button", "mod-cta", "保存");
    this.saveButton.type = "button";
    this.saveButton.addEventListener("click", () =>
      void this.submit({ alias: this.alias.value, description: this.description.value }),
    );
    actions.append(this.resetButton, this.aiButton, cancel, this.saveButton);
    this.status = element(doc, "div", "pzn-status pzn-editor-status", source ? `当前来源：${source}` : "");
    this.status.setAttribute("role", "status");
    form.append(aliasLabel, descLabel, this.status, actions);
    form.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && (event.target === this.alias || event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        void this.submit({ alias: this.alias.value, description: this.description.value });
      }
    });
    this.contentEl.append(form);
    this.alias.focus();
  }

  async submit(note: NoteEntry | null) {
    if (this.saving) return;
    this.saving = true;
    this.saveButton.disabled = true;
    this.resetButton.disabled = true;
    this.aiButton.disabled = true;
    this.status.textContent = "";
    try {
      await this.owner.saveNote(this.pluginId, note);
      this.close();
    } catch (error) {
      this.saving = false;
      this.saveButton.disabled = false;
      this.resetButton.disabled = false;
      this.aiButton.disabled = false;
      this.status.textContent = (error as Error).message;
    }
  }

  onClose() {
    this.owner.editors.delete(this);
    this.contentEl.replaceChildren();
  }
}
