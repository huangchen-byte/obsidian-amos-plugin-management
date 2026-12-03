import { Modal, type App } from "obsidian";
import { element } from "../shared/dom";
import type { ManagementConfig, PluginData } from "../shared/types";
import { managementData } from "./model";

export interface GroupManagerHost {
  app: App;
  data: PluginData;
  editors: Set<Modal>;
  changeGroup(id: string | null, name: string | null): Promise<void>;
  moveGroup(id: string, delta: number): Promise<void>;
}

export class GroupManager extends Modal {
  private input?: HTMLInputElement;
  private list?: HTMLElement;
  private status?: HTMLElement;

  constructor(private owner: GroupManagerHost) {
    super(owner.app);
  }

  onOpen() {
    this.setTitle("管理分组");
    this.modalEl.classList.add("pzn-modal", "pzn-group-modal");
    this.contentEl.dataset.baIgnore = "";
    this.render();
  }

  render() {
    const doc = this.contentEl.ownerDocument;
    this.contentEl.replaceChildren();
    const m: ManagementConfig = managementData(this.owner.data.management);
    const add = element(doc, "form", "pzn-group-add pzn-group-editor");
    const label = element(doc, "label", "pzn-sr-only", "新建分组名称");
    const input = element(doc, "input", "pzn-group-name");
    input.type = "text";
    input.placeholder = "输入新分组名称，例如：编辑辅助";
    input.maxLength = 30;
    const create = element(doc, "button", "mod-cta", "新建");
    create.type = "submit";
    add.append(label, input, create);
    const list = element(doc, "div", "pzn-group-list");
    const status = element(doc, "div", "pzn-status pzn-editor-status");
    status.setAttribute("role", "status");
    const run = (action: () => Promise<void>) =>
      action()
        .then(() => this.render())
        .catch((error: Error) => {
          status.textContent = error.message;
        });

    add.onsubmit = (event) => {
      event.preventDefault();
      void run(() => this.owner.changeGroup(null, input.value));
    };

    if (!m.groups.length) {
      list.append(element(doc, "p", "pzn-muted", "还没有分组。新建后可在插件列表右侧下拉中归类。"));
    } else {
      const total = m.groups.length;
      for (const [index, group] of m.groups.entries()) {
        const count = Object.values(m.assignments).filter((id) => id === group.id).length;
        const row = element(doc, "div", "pzn-group-row pzn-group-editor");
        const name = element(doc, "input", "pzn-group-name");
        name.type = "text";
        name.value = group.name;
        name.maxLength = 30;
        name.setAttribute("aria-label", `分组 ${group.name}`);
        const countText = element(doc, "span", "pzn-muted", `${count} 个`);
        const up = element(doc, "button", "pzn-group-move", "↑");
        up.type = "button";
        up.disabled = index === 0;
        up.setAttribute("aria-label", `上移分组 ${group.name}`);
        up.title = "上移";
        const down = element(doc, "button", "pzn-group-move", "↓");
        down.type = "button";
        down.disabled = index === total - 1;
        down.setAttribute("aria-label", `下移分组 ${group.name}`);
        down.title = "下移";
        const save = element(doc, "button", "", "改名");
        save.type = "button";
        const remove = element(doc, "button", "mod-warning", "删除");
        remove.type = "button";
        up.onclick = () => void run(() => this.owner.moveGroup(group.id, -1));
        down.onclick = () => void run(() => this.owner.moveGroup(group.id, 1));
        save.onclick = () => void run(() => this.owner.changeGroup(group.id, name.value));
        remove.onclick = () => void run(() => this.owner.changeGroup(group.id, null));
        row.append(name, countText, up, down, save, remove);
        list.append(row);
      }
    }
    this.contentEl.append(add, list, status);
    this.input = input;
    this.list = list;
    this.status = status;
    input.focus();
  }

  onClose() {
    this.owner.editors.delete(this);
    this.contentEl.replaceChildren();
  }
}
