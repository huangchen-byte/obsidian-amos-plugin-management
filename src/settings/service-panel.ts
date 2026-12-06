import { SecretComponent, Setting } from "obsidian";
import {
  PROVIDERS,
  SERVICES,
  inferProvider,
  providerFor,
  type ServiceId,
  type ServiceProfile,
} from "../services";
import { element } from "../shared/dom";
import type { SettingsPanelContext } from "./types";

export interface ServicePanelState {
  currentProvider: ServiceId;
  drafts: Map<ServiceId, ServiceProfile>;
  models: Map<ServiceId, string[]>;
  manual: Set<ServiceId>;
  serviceBusy: boolean;
  serviceFeedback: string;
  getDraft(id?: ServiceId): ServiceProfile;
}

export function renderServicePanel(
  panel: HTMLElement,
  ctx: SettingsPanelContext,
  state: ServicePanelState,
): { summary: HTMLElement; render: () => void } {
  const doc = panel.ownerDocument;
  const p = ctx.owner;
  const activeId = p.data.settings.provider || inferProvider(p.data.settings.endpoint);
  const activeDef = providerFor(activeId);
  const serviceCard = ctx.card(panel, "服务配置", `当前生效：${activeDef.name}`);
  const summary = serviceCard.desc;
  const form = element(doc, "div", "pzn-service-form");
  const feedback = element(doc, "p", "ba-service-feedback", state.serviceFeedback);
  feedback.setAttribute("aria-live", "polite");
  serviceCard.body.append(form, feedback);

  const guideHost = element(doc, "div", "pzn-guide-host");
  panel.append(guideHost);

  let guideTouched = false;
  const buildGuide = (id: ServiceId, draft: ServiceProfile) => {
    guideHost.replaceChildren();
    const needsKey = id !== "ollama" && id !== "deeplx" && id !== "custom";
    const defaultOpen = needsKey && !draft.secretId;
    const guideSection = ctx.section(
      guideHost,
      "service-keychain-guide",
      "首次配置密钥",
      "通过 Obsidian 钥匙串安全保存 API Key，不写入明文配置。",
      defaultOpen,
    );
    if (!guideTouched) {
      guideSection.details.open = defaultOpen;
    }
    guideSection.details.querySelector("summary")?.addEventListener("click", () => {
      guideTouched = true;
    });

    const guide = element(doc, "div", "ba-keychain-guide");
    guide.setAttribute("aria-label", "首次配置密钥步骤");
    const steps = element(doc, "ol");
    for (const [title, description] of [
      ["添加密钥", "点击 API Key 旁的“链接…”（已关联时为“更改”），再选“添加密钥…”。"],
      ["填写并选择", "ID 是密钥名称，例如 deepseek；密钥值粘贴服务商提供的 API Key。保存后选中它，再保存。"],
      ["验证连接", "回到这里，点击“保存并测试”，看到“测试成功”即可用于插件界面汉化、插件译注或划词整句翻译。"],
    ]) {
      const item = element(doc, "li");
      item.append(element(doc, "strong", "", title), element(doc, "span", "", description));
      steps.append(item);
    }
    guide.append(
      steps,
      element(
        doc,
        "p",
        "ba-keychain-guide-footnote",
        "已有密钥？直接从钥匙串中选择即可。解除关联不会删除共享密钥，可在 Obsidian「设置 → 钥匙串」中管理。",
      ),
    );
    guideSection.body.append(guide);
  };

  const render = () => {
    form.replaceChildren();
    const id = state.currentProvider;
    const def = providerFor(id);
    const draft = state.getDraft(id);
    const busy = state.serviceBusy || p.isBusy();

    new Setting(form).setName("服务提供商").addDropdown((d) => {
      d.addOptions(Object.fromEntries(PROVIDERS.map((s) => [s.id, s.name])))
        .setValue(id)
        .setDisabled(busy)
        .onChange((value) => {
          state.currentProvider = value as ServiceId;
          state.serviceFeedback = "";
          feedback.textContent = "";
          render();
        });
    });

    const keySetting = new Setting(form).setName(
      id === "deeplx" || id === "ollama" ? "访问密钥（可选）" : "API Key",
    );
    if (def.keyUrl) {
      keySetting.setDesc(`服务商控制台：${def.keyUrl}`);
    }
    keySetting.addComponent((el) =>
      new SecretComponent(p.app, el).setValue(draft.secretId || "").onChange((value) => {
        if (!state.serviceBusy) {
          draft.secretId = value || "";
          state.serviceFeedback = "密钥关联已更新，请点击“保存并测试”。";
          feedback.textContent = state.serviceFeedback;
        }
      }),
    );

    if (id === "deepl") {
      new Setting(form).setName("账户类型").addDropdown((d) =>
        d
          .addOptions({ free: "DeepL API Free", pro: "DeepL API Pro" })
          .setValue(draft.plan || "free")
          .setDisabled(busy)
          .onChange((v) => {
            draft.plan = v === "pro" ? "pro" : "free";
            draft.endpoint =
              draft.plan === "pro" ? "https://api.deepl.com/v2/translate" : "https://api-free.deepl.com/v2/translate";
          }),
      );
    }

    if (id === "custom" || id === "deeplx") {
      new Setting(form)
        .setName("服务地址")
        .setDesc(def.help)
        .addText((t) =>
          t
            .setValue(draft.endpoint)
            .setPlaceholder(id === "deeplx" ? "http://localhost:1188/translate" : "https://你的服务/v1/chat/completions")
            .setDisabled(busy)
            .onChange((v) => {
              draft.endpoint = v.trim();
            }),
        );
    }

    if (SERVICES[id].kind === "ai") {
      const fetched = state.models.get(id) || [];
      const choices = Array.from(new Set([...def.models, ...fetched].filter(Boolean)));
      const row = new Setting(form).setName("模型");
      row.settingEl.classList.add("pzn-control-combo");
      if (choices.length && !state.manual.has(id)) {
        row.addDropdown((d) => {
          const all = Array.from(new Set([draft.model, ...choices].filter(Boolean)));
          if (!draft.model) d.addOption("", "请选择模型");
          for (const model of all) d.addOption(model, model);
          d.addOption("__manual__", "手动填写…")
            .setValue(draft.model)
            .setDisabled(busy)
            .onChange((value) => {
              if (value === "__manual__") {
                state.manual.add(id);
                render();
              } else {
                draft.model = value;
              }
            });
        });
      } else {
        row.addText((t) =>
          t
            .setValue(draft.model)
            .setPlaceholder("模型名称")
            .setDisabled(busy)
            .onChange((v) => {
              draft.model = v.trim();
            }),
        );
      }
      row.addButton((b) =>
        b
          .setButtonText("获取模型")
          .setDisabled(busy)
          .onClick(async () => {
            state.serviceBusy = true;
            state.serviceFeedback = "正在获取模型…";
            feedback.textContent = state.serviceFeedback;
            render();
            try {
              const found = await p.fetchServiceModels(id, { ...draft, provider: id });
              state.models.set(id, found);
              state.manual.delete(id);
              state.serviceFeedback = found.length ? `已获取 ${found.length} 个模型` : "服务没有返回模型，可手动填写";
            } catch (e) {
              state.serviceFeedback = (e as Error).message;
            } finally {
              state.serviceBusy = false;
              feedback.textContent = state.serviceFeedback;
              render();
            }
          }),
      );
      if (id !== "custom") {
        const isCustomEndpoint = Boolean(draft.endpoint && draft.endpoint !== def.endpoint);
        const advanced = ctx.section(
          form,
          "service-advanced",
          "高级选项",
          "按需修改接口地址（如切换地域或自建代理）。",
          isCustomEndpoint,
        );
        new Setting(advanced.body)
          .setName("服务地址")
          .setDesc(def.help)
          .addText((t) =>
            t
              .setValue(draft.endpoint)
              .setDisabled(busy)
              .onChange((v) => {
                draft.endpoint = v.trim();
              }),
          );
      }
    }

    new Setting(form)
      .setName("保存与验证")
      .setDesc(
        SERVICES[id].kind === "machine"
          ? "DeepL / DeepLX 可用于「插件界面汉化」与「划词查译」整句翻译，不支持生成「插件译注」。"
          : "AI 服务可用于「插件界面汉化」「插件译注」与「划词查译」整句翻译。",
      )
      .addButton((b) =>
        b
          .setButtonText(state.serviceBusy ? "正在保存并测试…" : "保存并测试")
          .setCta()
          .setDisabled(busy)
          .onClick(async () => {
            state.serviceBusy = true;
            state.serviceFeedback = "正在保存…";
            feedback.textContent = state.serviceFeedback;
            render();
            let saved = false;
            try {
              await p.saveServiceProfile(id, { ...draft, provider: id });
              saved = true;
              state.drafts.set(id, { ...p.data.settings });
              summary.textContent = `当前生效：${providerFor(id).name}`;
              if (!draft.secretId && id !== "custom" && id !== "ollama" && id !== "deeplx") {
                state.serviceFeedback = "已解除该服务的密钥关联，已保存的汉化仍可使用";
                feedback.textContent = state.serviceFeedback;
                return;
              }
              state.serviceFeedback = "配置已保存，正在测试真实连接…";
              feedback.textContent = state.serviceFeedback;
              const result = await p.testServiceConnection(id, { ...draft, provider: id });
              state.serviceFeedback = `已保存，测试成功：${result}`;
            } catch (e) {
              state.serviceFeedback = `${saved ? "配置已保存，但测试失败" : "保存失败"}：${(e as Error).message}`;
            } finally {
              state.serviceBusy = false;
              feedback.textContent = state.serviceFeedback;
              render();
              ctx.refreshUI();
            }
          }),
      );

    buildGuide(id, draft);
  };

  render();
  return { summary, render };
}
