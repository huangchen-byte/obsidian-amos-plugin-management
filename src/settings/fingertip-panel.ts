import { Notice, Setting } from "obsidian";
import type {
  FingertipAccent,
  FingertipBingVoiceEnGb,
  FingertipBingVoiceEnUs,
  FingertipBingVoiceZh,
  FingertipConfig,
  FingertipPhoneticMode,
  FingertipSentenceEngine,
  FingertipTriggerMode,
  FingertipTtsRate,
  FingertipTtsService,
} from "../fingertip";
import { SERVICES } from "../services";
import { element } from "../shared/dom";
import type { SettingsPanelContext } from "./types";

/**
 * Renders the 「划词查译」 settings tab with conflict guard, master toggle, and lookup/TTS cards.
 */
export function renderFingertipPanel(panel: HTMLElement, ctx: SettingsPanelContext): { render: () => void } {
  const doc = panel.ownerDocument;
  const p = ctx.owner;

  const bannerHost = element(doc, "div");
  panel.append(bannerHost);
  const statusHost = ctx.statusCard(panel);
  const lookupCard = ctx.card(panel, "触发与查译", "选择划词触发方式、整句翻译源以及词典弹窗展示内容。");
  const ttsCard = ctx.card(panel, "发音与朗读", "选择查词与句子朗读音源、口音、语速及神经音色。");

  const updateConfig = async (patch: Partial<FingertipConfig>) => {
    try {
      await p.saveFingertipConfig(patch);
    } catch (error) {
      new Notice(error instanceof Error ? error.message : String(error));
    } finally {
      render();
    }
  };

  const sentenceEngineDescriptions: Record<Exclude<FingertipSentenceEngine, "service">, string> = {
    auto: "自动模式：500 字内中英句优先走有道整句，超长段落或外语自动回退微软 / 腾讯。",
    youdao: "固定使用有道翻译（免费，国内直连）；请求失败时不自动回退其他引擎。",
    microsoft: "固定使用微软翻译（Bing 免费）；请求失败时不自动回退其他引擎。",
    tencent: "固定使用腾讯交互翻译（免费）；请求失败时不自动回退其他引擎。",
    google: "固定使用 Google 翻译（免费，国内通常需代理）；请求失败时不自动回退其他引擎。",
  };

  const render = () => {
    const cfg = p.data.fingertip;
    const conflict = p.fingertip.hasConflict();
    const controlsDisabled = conflict || !cfg.enabled;

    bannerHost.replaceChildren();
    bannerHost.hidden = !conflict;
    if (conflict) {
      const banner = element(doc, "div", "ba-conflict-banner");
      banner.setAttribute("role", "alert");
      banner.append(
        element(doc, "strong", "", `检测到旧版插件「${p.fingertip.conflictId}」仍在启用`),
        element(
          doc,
          "p",
          "",
          "为避免两个插件同时响应划词并弹出重复悬浮窗，本插件已暂停划词查译。请前往「第三方插件」停用旧版插件并重新加载 Obsidian 后即可启用。",
        ),
      );
      bannerHost.append(banner);
    }

    statusHost.replaceChildren();
    const baseDesc = "开启后，划选英文单词/短语查有道词典，划选句子或段落自动整句翻译。";
    new Setting(statusHost)
      .setName("启用划词查译")
      .setDesc(p.fingertip.importedLegacy ? `${baseDesc}（已自动导入原 fingertip-translation 设置）` : baseDesc)
      .addToggle((t) =>
        t
          .setValue(cfg.enabled)
          .setDisabled(conflict)
          .onChange((value) => {
            void updateConfig({ enabled: value });
          }),
      );

    lookupCard.card.dataset.disabled = String(controlsDisabled);
    lookupCard.body.replaceChildren();
    new Setting(lookupCard.body)
      .setName("划词触发方式")
      .setDesc("设置如何触发翻译悬浮窗")
      .addDropdown((d) =>
        d
          .addOption("ctrl", "Ctrl + 划选（推荐）")
          .addOption("auto", "直接划选")
          .setValue(cfg.triggerMode)
          .setDisabled(controlsDisabled)
          .onChange((value) => {
            void updateConfig({ triggerMode: value as FingertipTriggerMode });
          }),
      );

    const activeService = SERVICES[p.data.settings.provider];
    const activeServiceReady =
      activeService.kind === "ai"
        ? p.isAIReady()
        : p.data.settings.provider === "deepl"
          ? Boolean(p.data.settings.secretId)
          : Boolean(p.data.settings.endpoint.trim());
    const sentenceEngineDesc =
      cfg.sentenceEngine === "service"
        ? activeServiceReady
          ? `复用「AI引擎配置」中的「${activeService.name}」（已就绪）；若调用失败将自动回退免费网页源。`
          : `复用「AI引擎配置」中的「${activeService.name}」（尚未就绪，将自动回退免费网页源；可前往「AI引擎配置」保存并测试）。`
        : sentenceEngineDescriptions[cfg.sentenceEngine];

    new Setting(lookupCard.body)
      .setName("句子翻译源")
      .setDesc(sentenceEngineDesc)
      .addDropdown((d) =>
        d
          .addOption("auto", "自动（有道优先，自动回退）")
          .addOption("youdao", "有道翻译（免费，国内直连）")
          .addOption("microsoft", "微软翻译（Bing 免费）")
          .addOption("tencent", "腾讯交互翻译（免费）")
          .addOption("google", "Google 翻译（免费，需代理）")
          .addOption("service", "复用插件「AI引擎配置」")
          .setValue(cfg.sentenceEngine)
          .setDisabled(controlsDisabled)
          .onChange((value) => {
            void updateConfig({ sentenceEngine: value as FingertipSentenceEngine });
          }),
      );

    new Setting(lookupCard.body)
      .setName("显示音标")
      .setDesc("是否在翻译结果中显示音标")
      .addToggle((t) =>
        t
          .setValue(cfg.showPhonetic)
          .setDisabled(controlsDisabled)
          .onChange((value) => {
            void updateConfig({ showPhonetic: value });
          }),
      );

    new Setting(lookupCard.body)
      .setName("音标显示模式")
      .setDesc("选择显示单个口音还是同时显示美式和英式音标")
      .addDropdown((d) =>
        d
          .addOption("both", "同时显示美式和英式")
          .addOption("single", "跟随发音口音设置")
          .setValue(cfg.phoneticMode)
          .setDisabled(controlsDisabled || !cfg.showPhonetic)
          .onChange((value) => {
            void updateConfig({ phoneticMode: value as FingertipPhoneticMode });
          }),
      );

    new Setting(lookupCard.body)
      .setName("显示单词类别")
      .setDesc("是否显示 CET4、CET6、TOEFL、考研等考试标签")
      .addToggle((t) =>
        t
          .setValue(cfg.showCategory)
          .setDisabled(controlsDisabled)
          .onChange((value) => {
            void updateConfig({ showCategory: value });
          }),
      );

    ttsCard.card.dataset.disabled = String(controlsDisabled);
    ttsCard.body.replaceChildren();
    new Setting(ttsCard.body)
      .setName("发音来源")
      .setDesc("智能模式：英文单词与短语秒播有道音频，长句和中文自动切换微软在线神经语音，离线兜底本机 TTS。")
      .addDropdown((d) =>
        d
          .addOption("youdao", "智能（单词有道 + 句子微软神经语音）")
          .addOption("bing", "微软在线神经语音（词句统一）")
          .addOption("browser", "本机系统 TTS（离线）")
          .setValue(cfg.ttsService)
          .setDisabled(controlsDisabled)
          .onChange((value) => {
            void updateConfig({ ttsService: value as FingertipTtsService });
          }),
      );

    new Setting(ttsCard.body)
      .setName("自动发音")
      .setDesc("单词或短语查词成功后自动播放发音，长句需手动点击朗读")
      .addToggle((t) =>
        t
          .setValue(cfg.autoPlayTTS)
          .setDisabled(controlsDisabled)
          .onChange((value) => {
            void updateConfig({ autoPlayTTS: value });
          }),
      );

    new Setting(ttsCard.body)
      .setName("发音口音")
      .setDesc("选择英文发音的默认口音（美式 / 英式）")
      .addDropdown((d) =>
        d
          .addOption("us", "美式英语 (US)")
          .addOption("uk", "英式英语 (UK)")
          .setValue(cfg.accent)
          .setDisabled(controlsDisabled)
          .onChange((value) => {
            void updateConfig({ accent: value as FingertipAccent });
          }),
      );

    new Setting(ttsCard.body)
      .setName("朗读语速")
      .setDesc("调整微软神经语音与本机 TTS 的朗读速度（有道单词音频为固定原速）")
      .addDropdown((d) =>
        d
          .addOption("-20%", "0.8x（较慢）")
          .addOption("-10%", "0.9x（偏慢）")
          .addOption("+0%", "1.0x（正常）")
          .addOption("+10%", "1.1x（偏快）")
          .addOption("+20%", "1.2x（较快）")
          .setValue(cfg.ttsRate)
          .setDisabled(controlsDisabled)
          .onChange((value) => {
            void updateConfig({ ttsRate: value as FingertipTtsRate });
          }),
      );

    const previewWin = doc.defaultView ?? undefined;
    const voiceGroup = element(doc, "div", "pzn-sub-group");
    voiceGroup.hidden = cfg.ttsService === "browser";
    voiceGroup.append(element(doc, "div", "pzn-sub-group-title", "微软神经语音音色"));

    const usRow = new Setting(voiceGroup)
      .setName("美式神经音色")
      .setDesc("用于美式英文朗读；选用「微软在线神经语音」时单词与句子均使用该音色")
      .addDropdown((d) =>
        d
          .addOption("en-US-AriaNeural", "Aria（女声 · 推荐）")
          .addOption("en-US-JennyNeural", "Jenny（女声 · 温和）")
          .addOption("en-US-GuyNeural", "Guy（男声 · 沉稳）")
          .setValue(cfg.bingVoiceEnUs)
          .setDisabled(controlsDisabled)
          .onChange((value) => {
            void updateConfig({ bingVoiceEnUs: value as FingertipBingVoiceEnUs });
          }),
      )
      .addButton((b) =>
        b
          .setButtonText("试听")
          .setDisabled(controlsDisabled)
          .onClick(() => {
            p.fingertip.playTTS(
              "Modular routing separates word lookups from sentence translation.",
              "us",
              previewWin,
            );
          }),
      );
    usRow.settingEl.classList.add("pzn-control-combo");

    const ukRow = new Setting(voiceGroup)
      .setName("英式神经音色")
      .setDesc("用于英式英文朗读；选用「微软在线神经语音」时单词与句子均使用该音色")
      .addDropdown((d) =>
        d
          .addOption("en-GB-SoniaNeural", "Sonia（女声 · 推荐）")
          .addOption("en-GB-RyanNeural", "Ryan（男声 · 沉稳）")
          .setValue(cfg.bingVoiceEnGb)
          .setDisabled(controlsDisabled)
          .onChange((value) => {
            void updateConfig({ bingVoiceEnGb: value as FingertipBingVoiceEnGb });
          }),
      )
      .addButton((b) =>
        b
          .setButtonText("试听")
          .setDisabled(controlsDisabled)
          .onClick(() => {
            p.fingertip.playTTS(
              "Modular routing separates word lookups from sentence translation.",
              "uk",
              previewWin,
            );
          }),
      );
    ukRow.settingEl.classList.add("pzn-control-combo");

    const zhRow = new Setting(voiceGroup)
      .setName("中文神经音色")
      .setDesc("用于中文及中英混写文本朗读")
      .addDropdown((d) =>
        d
          .addOption("zh-CN-XiaoxiaoNeural", "晓晓（女声 · 推荐）")
          .addOption("zh-CN-YunxiNeural", "云希（男声 · 自然）")
          .addOption("zh-CN-XiaoyiNeural", "晓伊（女声 · 活泼）")
          .addOption("zh-CN-YunyangNeural", "云扬（男声 · 播音）")
          .addOption("zh-CN-XiaochenNeural", "晓辰（女声 · 亲切）")
          .setValue(cfg.bingVoiceZh)
          .setDisabled(controlsDisabled)
          .onChange((value) => {
            void updateConfig({ bingVoiceZh: value as FingertipBingVoiceZh });
          }),
      )
      .addButton((b) =>
        b
          .setButtonText("试听")
          .setDisabled(controlsDisabled)
          .onClick(() => {
            p.fingertip.playTTS("我明天有个 design review，需要把新的翻译路由方案讲清楚。", "us", previewWin);
          }),
      );
    zhRow.settingEl.classList.add("pzn-control-combo");

    ttsCard.body.append(voiceGroup);
  };

  render();
  return { render };
}
