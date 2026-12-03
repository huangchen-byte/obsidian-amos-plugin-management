// @vitest-environment jsdom
import { describe, expect, test, vi } from "vitest";
import { GroupManager } from "../src/management";
import { NoteEditor, showHelpModal } from "../src/notes";
import { createTestHost } from "./fixtures";

describe("业务弹窗交互：NoteEditor / GroupManager / HelpModal", () => {
  test("NoteEditor 展示来源、保存备注、AI 未就绪跳转与就绪回填、恢复预置及失败提示", async () => {
    const { plugin } = createTestHost();
    plugin.data.cache.dataview = {
      alias: "缓存别名",
      description: "缓存说明",
      kind: "ai",
      fingerprint: "fp",
      source: "https://github.com/blacksmithgu/obsidian-dataview",
      createdAt: 1,
      model: "gpt",
      warning: "",
    };

    const editor = new NoteEditor(plugin, "dataview", "Dataview");
    plugin.editors.add(editor);
    editor.open();

    expect(editor.contentEl.dataset.baIgnore).toBe("");
    expect(editor.contentEl.querySelector<HTMLElement>(".pzn-editor-status")!.textContent).toContain("AI 分析");
    const input = editor.contentEl.querySelector<HTMLInputElement>("input")!;
    const textarea = editor.contentEl.querySelector<HTMLTextAreaElement>("textarea")!;
    expect(input.value).toBe("缓存别名");
    expect(textarea.value).toBe("缓存说明");

    // Save via Enter key
    input.value = "我的数据查询";
    textarea.value = "按表格整理笔记。";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await vi.waitFor(() => {
      expect(plugin.data.entries.dataview).toEqual({ alias: "我的数据查询", description: "按表格整理笔记。" });
    });
    expect(plugin.editors.has(editor)).toBe(false);

    // AI button when unready redirects to settings configuration
    const openSettingsSpy = vi.spyOn(plugin, "openSettings").mockImplementation(() => {});
    const editor2 = new NoteEditor(plugin, "dataview", "Dataview");
    plugin.editors.add(editor2);
    editor2.open();
    const buttons2 = [...editor2.contentEl.querySelectorAll("button")];
    const aiBtn2 = buttons2.find((b) => b.textContent === "AI 生成说明")!;
    aiBtn2.click();
    expect(openSettingsSpy).toHaveBeenCalledWith(true);
    expect(plugin.editors.has(editor2)).toBe(false);
    openSettingsSpy.mockRestore();

    // AI button when ready updates inputs without closing modal
    vi.spyOn(plugin, "isAIReady").mockReturnValue(true);
    vi.spyOn(plugin, "generateOne").mockResolvedValue({
      alias: "AI 新别名",
      description: "AI 新说明",
      kind: "ai",
      fingerprint: "",
      source: "",
      createdAt: 1,
      model: "m",
      warning: "",
    });
    const editor3 = new NoteEditor(plugin, "calendar", "Calendar");
    plugin.editors.add(editor3);
    editor3.open();
    const aiBtn3 = [...editor3.contentEl.querySelectorAll("button")].find((b) => b.textContent === "AI 生成说明")!;
    aiBtn3.click();
    await vi.waitFor(() => {
      expect(editor3.contentEl.querySelector<HTMLInputElement>("input")!.value).toBe("AI 新别名");
    });
    expect(editor3.contentEl.querySelector<HTMLElement>(".pzn-editor-status")!.textContent).toContain("已生成并保存");

    // Save failure keeps modal open and shows error
    vi.spyOn(plugin, "saveNote").mockRejectedValueOnce(new Error("保存出错"));
    const saveBtn = [...editor3.contentEl.querySelectorAll("button")].find((b) => b.textContent === "保存")!;
    saveBtn.click();
    await vi.waitFor(() => {
      expect(editor3.contentEl.querySelector<HTMLElement>(".pzn-editor-status")!.textContent).toBe("保存出错");
    });
    expect(plugin.editors.has(editor3)).toBe(true);
    editor3.close();
  });

  test("GroupManager 新建、校验错误展示、改名、上下移动边界禁用与删除", async () => {
    const { plugin } = createTestHost();
    const modal = new GroupManager(plugin);
    plugin.editors.add(modal);
    modal.open();
    expect(modal.contentEl.textContent).toContain("还没有分组");

    const addInput = () => modal.contentEl.querySelector<HTMLInputElement>(".pzn-group-add input")!;
    const addForm = () => modal.contentEl.querySelector<HTMLFormElement>(".pzn-group-add")!;

    addInput().value = "未分组";
    addForm().dispatchEvent(new Event("submit", { cancelable: true }));
    await vi.waitFor(() => {
      expect(modal.contentEl.querySelector(".pzn-editor-status")!.textContent).toMatch(/未分组/);
    });

    addInput().value = "编辑辅助";
    addForm().dispatchEvent(new Event("submit", { cancelable: true }));
    await vi.waitFor(() => {
      expect(plugin.data.management.groups.map((g) => g.name)).toEqual(["编辑辅助"]);
    });

    addInput().value = "同步备份";
    addForm().dispatchEvent(new Event("submit", { cancelable: true }));
    await vi.waitFor(() => {
      expect(plugin.data.management.groups.map((g) => g.name)).toEqual(["编辑辅助", "同步备份"]);
    });

    const rows = [...modal.contentEl.querySelectorAll(".pzn-group-row")];
    const firstUp = rows[0].querySelector<HTMLButtonElement>('button[title="上移"]')!;
    const secondDown = rows[1].querySelector<HTMLButtonElement>('button[title="下移"]')!;
    const secondUp = rows[1].querySelector<HTMLButtonElement>('button[title="上移"]')!;
    expect(firstUp.disabled).toBe(true);
    expect(secondDown.disabled).toBe(true);
    expect(secondUp.disabled).toBe(false);

    secondUp.click();
    await vi.waitFor(() => {
      expect(plugin.data.management.groups.map((g) => g.name)).toEqual(["同步备份", "编辑辅助"]);
    });

    const renameInput = modal.contentEl.querySelector<HTMLInputElement>(".pzn-group-row input")!;
    renameInput.value = "云端同步";
    const renameBtn = [...modal.contentEl.querySelectorAll<HTMLButtonElement>(".pzn-group-row button")].find((b) => b.textContent === "改名")!;
    renameBtn.click();
    await vi.waitFor(() => {
      expect(plugin.data.management.groups[0].name).toBe("云端同步");
    });

    const removeBtn = [...modal.contentEl.querySelectorAll<HTMLButtonElement>(".pzn-group-row button")].find((b) => b.textContent === "删除")!;
    removeBtn.click();
    await vi.waitFor(() => {
      expect(plugin.data.management.groups.map((g) => g.name)).toEqual(["编辑辅助"]);
    });
    modal.close();
    expect(plugin.editors.has(modal)).toBe(false);
  });

  test("showHelpModal 渲染说明段落并在关闭时从 editors 集合移除", () => {
    const { plugin } = createTestHost();
    showHelpModal(plugin);
    expect(plugin.editors.size).toBe(1);
    const modal = [...plugin.editors][0];
    expect(modal.contentEl.dataset.baIgnore).toBe("");
    expect(modal.contentEl.querySelectorAll(".pzn-help-paragraph").length).toBe(4);
    modal.close();
    expect(plugin.editors.size).toBe(0);
  });
});
