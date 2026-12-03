import { describe, expect, test } from "vitest";
import { getNote } from "../src/notes";
import { DataStore, parseData } from "../src/shared";
import { createTestHost } from "./fixtures";

describe("数据解析、Schema 迁移与串行写入队列", () => {
  test("旧版备注迁移到 schema2，个人文字完整保留且不自动写磁盘", () => {
    const restored = parseData({
      schemaVersion: 1,
      entries: { dataview: { alias: "我的查询", description: "工作记录" } },
    });
    expect(restored.schemaVersion).toBe(2);
    expect(restored.entries.dataview.alias).toBe("我的查询");
    expect(restored.settings.endpoint).toBe("");
    expect(Object.keys(restored.cache)).toHaveLength(0);
    expect(() => parseData({ schemaVersion: 99, entries: {} })).toThrow();
  });

  test("损坏的生成缓存可丢弃，但不清空个人备注", () => {
    const data = parseData(null);
    data.entries.a = { alias: "甲", description: "保留" };
    (data.cache as Record<string, unknown>).b = {
      alias: 8,
      description: "损坏",
      kind: "ai",
      source: "",
      fingerprint: "",
      createdAt: 1,
    };
    const restored = parseData(JSON.parse(JSON.stringify(data)));
    expect(restored.entries.a.description).toBe("保留");
    expect(restored.cache.b).toBeUndefined();
  });

  test("格式损坏、超长输入与停用后拒绝写入", async () => {
    for (const raw of [
      [],
      {},
      { schemaVersion: 2, entries: {} },
      { schemaVersion: 1, entries: [] },
      { schemaVersion: 1, entries: { item: { alias: 7, description: "" } } },
    ]) {
      expect(() => parseData(raw)).toThrow();
    }
    const { plugin } = createTestHost();
    await expect(plugin.saveNote("a", { alias: "x".repeat(81), description: "" })).rejects.toThrow();
    await expect(plugin.saveNote("a", { alias: "", description: "x".repeat(801) })).rejects.toThrow();
    expect(Object.keys(plugin.data.entries)).toHaveLength(0);
    plugin.stopped = true;
    await expect(plugin.saveNote("a", { alias: "", description: "" })).rejects.toThrow(/停用/);
  });

  test("并发保存被串行化、磁盘失败不发布状态、特殊 ID 不污染原型", async () => {
    const { plugin } = createTestHost();
    const persisted: string[] = [];
    plugin.saveData = async (value) => {
      await new Promise((resolve) => setImmediate(resolve));
      persisted.push(JSON.stringify(value));
    };
    await Promise.all([
      plugin.saveNote("a", { alias: "甲", description: "一" }),
      plugin.saveNote("b", { alias: "乙", description: "二" }),
      plugin.saveNote("a", { alias: "甲二", description: "三" }),
    ]);
    const final = JSON.parse(persisted.at(-1)!);
    expect(final.entries.a.alias).toBe("甲二");
    expect(final.entries.b.alias).toBe("乙");

    plugin.saveData = async () => {
      throw new Error("模拟磁盘错误");
    };
    await expect(plugin.saveNote("dataview", { alias: "新值", description: "" })).rejects.toThrow();
    expect(getNote(plugin.data, "dataview").alias).toBe("笔记数据查询");

    plugin.saveData = async () => {};
    await plugin.saveNote("dataview", { alias: "重试成功", description: "" });
    expect(getNote(plugin.data, "dataview").alias).toBe("重试成功");

    await plugin.saveNote("__proto__", { alias: "安全", description: "<script>text</script>" });
    const restored = parseData(JSON.parse(JSON.stringify(plugin.data)));
    expect(getNote(restored, "__proto__").alias).toBe("安全");
    expect(Object.getPrototypeOf(restored.entries)).toBeNull();
    expect(({} as { alias?: unknown }).alias).toBeUndefined();
  });

  test("DataStore 独立单元测试：失败回滚且不影响后续写入", async () => {
    let stopped = false;
    let shouldFail = true;
    let commits = 0;
    const store = new DataStore({
      isStopped: () => stopped,
      saveData: async () => {
        if (shouldFail) throw new Error("io error");
      },
      onCommitted: () => {
        commits += 1;
      },
    });
    await expect(store.commit((d) => ({ ...d, uiEnabled: false }))).rejects.toThrow("io error");
    expect(store.data.uiEnabled).toBe(true);
    expect(commits).toBe(0);

    shouldFail = false;
    await store.commit((d) => ({ ...d, uiEnabled: false }));
    expect(store.data.uiEnabled).toBe(false);
    expect(commits).toBe(1);

    stopped = true;
    await expect(store.commit((d) => ({ ...d, uiEnabled: true }))).rejects.toThrow(/停用/);
  });
});
