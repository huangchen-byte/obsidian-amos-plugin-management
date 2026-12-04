# Xtranslate 核心翻译引擎层技术剖析

本文档基于 Xtranslate（`package.json` 版本 `0.1.6`，[`package.json`](../package.json#L1-L21)）主进程源码撰写，面向 JavaScript / TypeScript 开发者，按协议细节、状态控制与模块边界剖析核心翻译引擎层的完整实现。

本文档聚焦核心翻译引擎层，涵盖统一调度与方向识别、3 个免 API Key 网页翻译接口、AI 大模型双协议流式翻译与提示词清洗、HTTP 超时取消隔离、统一错误映射以及离线单元测试模式。

---

## 1. 总体架构与模块依赖

### 1.1 运行环境与依赖边界

Xtranslate 的翻译引擎层采用 CommonJS 编写，无构建步骤，且在运行时不依赖任何第三方 HTTP 客户端或 LLM SDK（[`package.json`](../package.json#L15-L17) 中唯一的生产依赖 `koffi` 仅用于桌面端 Win32 API 调用）。引擎层仅依赖运行环境提供的标准 Web / Node.js API：`fetch`、`URL`、`URLSearchParams`、`AbortController`、`TextDecoder` 与 `ReadableStream`。

### 1.2 模块依赖关系

```mermaid
flowchart TD
  Caller["上层调用方 (IPC / CLI / 测试)"] --> Index["engines/index.js (统一调度与预热)"]
  Index --> PromptDir["prompt.js (detectDirection 方向识别)"]
  Index --> MS["engines/microsoft.js (微软 Bing 网页接口)"]
  Index --> Google["engines/google.js (Google gtx 接口)"]
  Index --> Tencent["engines/tencent.js (腾讯 TranSmart 接口)"]
  Index --> LLM["engines/llm.js (OpenAI / Anthropic 双协议)"]
  Index --> Errors["errors.js (错误码与中文文案映射)"]

  MS --> HTTP["engines/http.js (fetchWithTimeout / httpFail)"]
  Google --> HTTP
  Tencent --> HTTP
  LLM --> HTTP
  LLM --> SSE["engines/sse.js (零依赖 SSE 解析器)"]
  LLM --> Providers["providers.js (13 个服务商预设与 extra 参数)"]
  LLM --> PromptBuild["prompt.js (buildPrompt / cleanOutput)"]
  LLM --> Errors

  Models["models.js (OpenRouter 免费模型动态拉取)"] --> Providers
  Models --> HTTP
```

### 1.3 核心源码文件职责清单

| 文件路径 | 核心导出符号 | 职责说明 |
|---|---|---|
| [`src/main/engines/index.js`](../src/main/engines/index.js) | `translate`, `resolveDirection`, `warmup` | 统一调度免费引擎与大模型引擎，执行空白输入短路、方向解析、错误归口与微软预热 |
| [`src/main/engines/microsoft.js`](../src/main/engines/microsoft.js) | `translateMicrosoft`, `warmupMicrosoft`, `parseMicrosoft`, `parseBingAuth`, `translateUrlFor`, `languages`, `resetTokenCache` | 抓取 `cn.bing.com/translator` 会话凭据并缓存去重，调用 `/ttranslatev3` 翻译并在 `205`/`401` 时刷新重试 |
| [`src/main/engines/google.js`](../src/main/engines/google.js) | `translateGoogle`, `parseGoogle`, `languages`, `ENDPOINT` | 调用 `translate.googleapis.com/translate_a/single` 并拼接分段结果 |
| [`src/main/engines/tencent.js`](../src/main/engines/tencent.js) | `translateTencent`, `parseTencent`, `languages`, `ENDPOINT` | 调用腾讯交互翻译 `transmart.qq.com/api/imt`，按换行拆分批量请求并还原 |
| [`src/main/engines/llm.js`](../src/main/engines/llm.js) | `translateLLM`, `joinUrl`, `maxTokensFor`, `hostOf` | 组装 OpenAI / Anthropic 流式请求，处理免费模型 `429` 重试、思考流过滤与输出清洗 |
| [`src/main/engines/sse.js`](../src/main/engines/sse.js) | `extractSSEEvents`, `readSSE`, `takeOpenAIDelta`, `takeAnthropicDelta` | 解析跨分片 SSE 流，分离正文增量与推理思考增量 |
| [`src/main/engines/http.js`](../src/main/engines/http.js) | `fetchWithTimeout`, `httpFail` | 隔离超时、外部 `AbortSignal` 取消与网络异常，统一包装 HTTP 状态错误 |
| [`src/main/prompt.js`](../src/main/prompt.js) | `detectDirection`, `buildPrompt`, `cleanOutput` | 自动判断中英方向，生成口语化提示词，清理模型多余标签、前缀与外层引号 |
| [`src/main/providers.js`](../src/main/providers.js) | `PROVIDERS`, `getProvider`, `modelExtra`, `isFreeModel`, `NO_THINK_OPENROUTER` | 维护 13 个大模型预设配置及关闭推理思考、OpenRouter 备用模型列表等请求附加参数 |
| [`src/main/models.js`](../src/main/models.js) | `listModels`, `pickFreeModels` | 拉取、过滤、缓存 OpenRouter 最新 `:free` 模型列表 |
| [`src/main/errors.js`](../src/main/errors.js) | `userMessage`, `fail`, `networkHint` | 构造带错误码的异常对象，将错误映射为用户可读中文短句并避免泄漏 API Key |

### 1.4 整句翻译的文本处理边界

Xtranslate 的“整句翻译”在引擎层表现为**整段直传**：
1. 引擎层接收原始字符串 `opts.text` 后，先以 `String(opts.text ?? '')` 规范化，当 `raw.trim() === ''` 时直接短路返回 `{ text: '', direction }`，不发起任何网络请求（[`src/main/engines/index.js`](../src/main/engines/index.js#L43-L47)）。
2. 对于非空文本，引擎层既不做中文分词，也不按标点拆句逐句并发翻译：微软、Google 与大模型直接将整段 `raw` 作为单次输入提交；腾讯引擎仅按 `\n` 拆分为 `source.text_list` 行数组提交并按 `\n` 拼回（[`src/main/engines/tencent.js`](../src/main/engines/tencent.js#L17-L44)）。

---

## 2. 统一调度入口、预热机制与语种方向识别

### 2.1 统一调度契约（`engines/index.js`）

免费引擎通过注册表 `FREE` 集中映射（[`src/main/engines/index.js`](../src/main/engines/index.js#L10-L19)）：

```javascript
const FREE = {
  microsoft: translateMicrosoft,
  google: translateGoogle,
  tencent: translateTencent,
};
```

当 `config.free.provider` 缺失或不在 `FREE` 键名中时，`freeProvider(config)` 自动回退为 `'microsoft'`。

核心入口函数 `translate(opts)` 的输入输出契约如下（[`src/main/engines/index.js`](../src/main/engines/index.js#L38-L89)）：
- **输入参数 `opts`**：
  - `text: string`：待翻译原始文本。
  - `direction?: 'auto' | 'zh2en' | 'en2zh'`：翻译方向，默认走自动识别。
  - `engine?: 'free' | 'llm'`：优先取 `opts.engine`，其次取 `opts.config.engine`，缺省为 `'free'`。
  - `signal?: AbortSignal`：外部中止信号，用于打字防抖切换或用户手动取消。
  - `onPartial?: (text: string) => void`：流式增量回调。免费引擎在拿到完整结果后也会在最后调用一次 `opts.onPartial(text)`（第 81 行），使上层可以统一按增量回调模型处理。
  - `config?: object`：包含 `free`、`llm` 配置块。
  - `fetchImpl?: typeof fetch`：可注入自定义 `fetch` 实现，用于离线单元测试或跨运行环境适配。
  - `timeoutMs?: number`：覆盖引擎默认超时。
- **返回值**：`Promise<{ text: string, direction: 'zh2en' | 'en2zh' }>`。
- **异常归一**：`asUserError(err, ctx)`（第 27–36 行、第 83–88 行）在捕获错误时，若 `err.code === 'CANCEL'` 则抛出 `{ message: '已取消', code: 'CANCEL' }`；其余错误调用 `userMessage(err, ctx)` 生成面向用户的中文短句，并保留原始 `err.code`。

### 2.2 预热机制 `warmup(config)`

`warmup(config)`（[`src/main/engines/index.js`](../src/main/engines/index.js#L92-L96)）用于在空闲或窗口呼出时提前准备耗时前置状态：
- 若当前 `config.engine === 'llm'`，直接返回 `Promise.resolve(false)`。
- 若当前免费引擎为 `microsoft`（含缺省回退），调用 `warmupMicrosoft()` 预取并缓存 Bing 页面会话；其余免费引擎返回 `Promise.resolve(false)`。

### 2.3 自动方向识别规则（`detectDirection`）

`resolveDirection(text, direction)`（[`src/main/engines/index.js`](../src/main/engines/index.js#L22-L25)）在显式传入 `'zh2en'` 或 `'en2zh'` 时直接采用传入值；否则委托给 `detectDirection(text)`（[`src/main/prompt.js`](../src/main/prompt.js#L5-L18)）：

```javascript
const CJK_RE = /[㐀-鿿豈-﫿]/g;
const LATIN_RE = /[A-Za-z]/g;

function detectDirection(text) {
  const cjk = (text.match(CJK_RE) || []).length;
  const latin = (text.match(LATIN_RE) || []).length;
  if (cjk === 0 && latin === 0) return 'zh2en';
  return cjk * 5 >= latin ? 'zh2en' : 'en2zh';
}
```

规则说明：
- `CJK_RE` 匹配 Unicode 区间 `U+3400`–`U+9FFF`（CJK 统一表意文字及扩展 A）与 `U+F900`–`U+FAFF`（CJK 兼容表意文字）。
- 按“1 个汉字约等价于 5 个拉丁字母”的经验词长换算比较源语言权重（`cjk * 5 >= latin`）。
- 空白字符串、纯符号/数字（`cjk === 0 && latin === 0`）默认归为 `'zh2en'`；中英混写句子（例如 [`test/prompt.test.js`](../test/prompt.test.js#L13) 中的 `'我明天有个 meeting'`，`cjk = 5`、`latin = 7`，`25 >= 7`）归为 `'zh2en'`。

---

## 3. 非 AI 免费网页翻译引擎剖析（3 个免 Key 接口）

除 AI 大模型外，Xtranslate 通过 3 个无需 API Key 的浏览器网页端非官方 HTTP 接口完成免费整句翻译。三者核心协议差异对比如下：

| 维度 | 微软（`microsoft`） | Google（`google`） | 腾讯（`tencent`） |
|---|---|---|---|
| 实现文件 | [`microsoft.js`](../src/main/engines/microsoft.js) | [`google.js`](../src/main/engines/google.js) | [`tencent.js`](../src/main/engines/tencent.js) |
| 默认优先级 | 默认免费引擎 | 可选 | 可选 |
| 会话准备 | 需先 `GET` 网页提取短期 Token 并缓存 | 无状态，单次请求完成 | 无状态，模块加载时生成随机 `CLIENT_KEY` |
| 翻译端点 | `https://{bingHost}/ttranslatev3` | `https://translate.googleapis.com/translate_a/single` | `https://transmart.qq.com/api/imt` |
| HTTP 方法 | `POST` | `GET` | `POST` |
| 请求体 / 参数 | `application/x-www-form-urlencoded` 表单 + Query 参数 | 纯 URL Query 参数 | `application/json` |
| 多行处理 | 整段作为 `text` 表单字段发送 | 整段作为 `q` 参数发送 | 按 `\n` 拆为 `source.text_list` 数组发送，响应 `join('\n')` |
| 中→英语言码 | `fromLang=zh-Hans`, `to=en` | `sl=zh-CN`, `tl=en` | `source.lang='zh'`, `target.lang='en'` |
| 英→中语言码 | `fromLang=en`, `to=zh-Hans` | `sl=en`, `tl=zh-CN` | `source.lang='en'`, `target.lang='zh'` |
| 默认超时 | `8000ms` | `8000ms` | `8000ms` |
| 国内网络 | 可直连（`cn.bing.com`） | 需代理 | 可直连 |

---

### 3.1 微软翻译（Bing Translator）

原 Edge 浏览器内置接口 `https://edge.microsoft.com/translate/auth` 已于 `2026-07-30` 下线（返回 404），[`microsoft.js`](../src/main/engines/microsoft.js#L6-L10) 改为模拟 Bing 网页翻译流程：先访问 `https://cn.bing.com/translator` 获取短期会话参数，再请求 `/ttranslatev3`。

#### 交互时序

```mermaid
sequenceDiagram
  participant Caller as "translateMicrosoft / warmupMicrosoft"
  participant Cache as "模块级缓存 (cached / pending)"
  participant BingPage as "GET https://cn.bing.com/translator"
  participant BingAPI as "POST https://{host}/ttranslatev3"

  Caller->>Cache: "getSession(force=false)"
  alt "缓存有效 (cached.exp > now + 15000)"
    Cache-->>Caller: "直接返回 cached"
  else "已有进行中的抓取 (pending != null)"
    Cache-->>Caller: "复用同一个 pending Promise"
  else "需要抓取新会话"
    Cache->>BingPage: "GET (redirect: follow, User-Agent: Edge 130)"
    BingPage-->>Cache: "HTML + 最终 res.url"
    Cache->>Cache: "parseBingAuth(html) 与 translateUrlFor(res.url)"
    Cache-->>Caller: "写入 cached 并返回"
  end

  Caller->>BingAPI: "POST ?isVertical=1&IG=...&IID=... (form-urlencoded)"
  alt "响应 statusCode === 205 或 HTTP 401"
    BingAPI-->>Caller: "token 失效"
    Caller->>Cache: "once(force=true) 强制重新抓取"
    Cache->>BingPage: "GET 刷新会话"
    BingPage-->>Cache: "新 token / IG / IID"
    Caller->>BingAPI: "重发一次 POST"
    BingAPI-->>Caller: "返回译文 JSON"
  else "正常 200"
    BingAPI-->>Caller: "parseMicrosoft(json) 提取译文"
  end
```

#### 页面凭证提取与区域域名跟随

`parseBingAuth(html, now)`（[`src/main/engines/microsoft.js`](../src/main/engines/microsoft.js#L39-L52)）通过 3 条正则表达式从 HTML 中提取字段，任一缺失即抛 `BAD_RESPONSE`：
1. `params_AbusePreventionHelper\s*=\s*\[\s*(\d+)\s*,\s*"([^"]+)"\s*,\s*(\d+)\s*\]` → 提取 `key`（第 1 组）、`token`（第 2 组）、`ttl`（第 3 组毫秒有效期）。
2. `IG\s*:\s*"([A-Fa-f0-9]+)"` → 提取 `ig`。
3. `data-iid\s*=\s*"([^"]+)"` → 提取 `iid`。
4. 计算过期时间：`exp = now + Math.max(ttl - 60_000, 0)`，即在服务端 TTL 基础上提前 60 秒视为过期。

`translateUrlFor(pageUrl)`（[`src/main/engines/microsoft.js`](../src/main/engines/microsoft.js#L27-L37)）用于处理跨区域重定向：若最终响应 `res.url` 满足 `https:` 协议且主机名为 `bing.com` 或 `*.bing.com`，则使用 `https://${url.host}/ttranslatev3`，否则回退默认 `https://cn.bing.com/ttranslatev3`。

#### 缓存、并发去重与失效重试

- **并发去重与双层缓冲**（[`src/main/engines/microsoft.js`](../src/main/engines/microsoft.js#L14-L15)，[`L65-L90`](../src/main/engines/microsoft.js#L65-L90)）：模块维护 `cached` 与 `pending`。非强制刷新时，要求 `cached.exp > now + 15_000`（叠加 `parseBingAuth` 扣减的 `60_000`，合计预留 75 秒刷新余量）；若存在正在进行的 `pending`，并发请求直接共享同一 `Promise`，避免连续打字或预热并发期间重复拉取页面。
- **预热函数**（[`L93-L100`](../src/main/engines/microsoft.js#L93-L100)）：`warmupMicrosoft(fetchImpl)` 调用 `getSession(..., false)`，成功返回 `true`，失败则静默捕获并返回 `false`。
- **单次强制刷新重试**（[`L142-L147`](../src/main/engines/microsoft.js#L142-L147)）：`once(false)` 失败后，仅当 `err.bingStatus === 205 || err.status === 401` 时调用 `once(true)` 强制重抓页面再试一次。

#### 请求与响应报文结构

- **请求 URL**（[`L111-L114`](../src/main/engines/microsoft.js#L111-L114)）：`{translateUrl}?isVertical=1&IG={ig}&IID={iid}`
- **请求头**（[`L125-L129`](../src/main/engines/microsoft.js#L125-L129)）：
  - `Content-Type`: `application/x-www-form-urlencoded`
  - `User-Agent`: `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0`
  - `Referer`: `https://cn.bing.com/translator`
- **表单字段**（[`L115-L121`](../src/main/engines/microsoft.js#L115-L121)）：`fromLang`、`text`、`to`、`token`、`key`。
- **响应解析 `parseMicrosoft(json)`**（[`L54-L63`](../src/main/engines/microsoft.js#L54-L63)）：
  - 若 `typeof json.statusCode === 'number' && json.statusCode !== 200`，将 `205` 映射为 HTTP `401` 构造 `fail('HTTP', ...)` 并附带 `err.bingStatus = json.statusCode` 抛出。
  - 正常译文读取路径为 `json[0].translations[0].text`，非字符串则抛 `BAD_RESPONSE`。

---

### 3.2 Google 翻译（`client=gtx` 接口）

[`src/main/engines/google.js`](../src/main/engines/google.js#L6-L54) 直接向 Google Translate 非官方接口发送无状态 `GET` 请求，无需预取 Cookie 或 Token：

- **端点**：`https://translate.googleapis.com/translate_a/single`
- **Query 参数**（[`L32-L37`](../src/main/engines/google.js#L32-L37)）：
  - `client`: `'gtx'`
  - `sl`: `'zh-CN'`（`zh2en`）或 `'en'`（`en2zh`）
  - `tl`: `'en'`（`zh2en`）或 `'zh-CN'`（`en2zh`）
  - `dt`: `'t'`（请求返回译文文本段）
  - `q`: `opts.text`
- **响应解析 `parseGoogle(json)`**（[`L14-L25`](../src/main/engines/google.js#L14-L25)）：
  - 响应体为多层嵌套 JSON 数组，`json[0]` 为分段翻译数组，每段结构形如 `[translatedSegment, originalSegment, ...]`（例如 `[[['Hello', '你好'], ['!', '']]]`）。
  - 遍历 `json[0]` 累加每个元素中 `typeof seg[0] === 'string'` 的片段，最终字符串为空或 `json[0]` 非非空数组时抛 `BAD_RESPONSE`。

---

### 3.3 腾讯交互翻译（TranSmart）

[`src/main/engines/tencent.js`](../src/main/engines/tencent.js#L6-L56) 调用腾讯交互翻译（TranSmart）网页接口，国内响应约 `0.2s`：

- **端点**：`POST https://transmart.qq.com/api/imt`
- **客户端标识**：模块加载时生成一次 `CLIENT_KEY`：``browser-chrome-130.0.0-Windows_10-${Math.random().toString(36).slice(2, 10)}-${Date.now()}``（[`L10`](../src/main/engines/tencent.js#L10)）。
- **请求头**（[`L33-L37`](../src/main/engines/tencent.js#L33-L37)）：
  - `Content-Type`: `application/json`
  - `User-Agent`: `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36`
  - `Referer`: `https://transmart.qq.com/`
- **JSON 请求体**（[`L38-L44`](../src/main/engines/tencent.js#L38-L44)）：
  ```json
  {
    "header": { "fn": "auto_translation", "client_key": "<CLIENT_KEY>" },
    "type": "plain",
    "model_category": "normal",
    "source": { "lang": "zh", "text_list": ["第一行", "第二行"] },
    "target": { "lang": "en" }
  }
  ```
- **响应解析 `parseTencent(json)`**（[`L17-L23`](../src/main/engines/tencent.js#L17-L23)）：校验 `json.auto_translation` 为数组且 `typeof list[0] === 'string'`，随后以 `list.join('\n')` 还原多行文本；否则抛 `BAD_RESPONSE`。

---

## 4. AI 大模型翻译引擎剖析

AI 大模型引擎由 [`llm.js`](../src/main/engines/llm.js)、[`providers.js`](../src/main/providers.js)、[`sse.js`](../src/main/engines/sse.js)、[`prompt.js`](../src/main/prompt.js) 与 [`models.js`](../src/main/models.js) 协作实现，统一采用 SSE 流式输出（`stream: true`）。

### 4.1 双协议请求构造与动态 Token 上限

#### 前置配置校验

[`translateLLM`](../src/main/engines/llm.js#L41-L55) 在发起请求前依次校验（任一缺失直接抛出对应错误码，不发起网络请求）：
1. `if (!apiKey && !provider.keyOptional)` → 抛 `NO_KEY`（[`L49`](../src/main/engines/llm.js#L49)）。
2. `if (!baseUrl)` → 抛 `NO_BASE_URL`（[`L50`](../src/main/engines/llm.js#L50)）。
3. `if (!model)` → 抛 `NO_MODEL`（[`L51`](../src/main/engines/llm.js#L51)）。

其中 `service` 取 `hostOf(baseUrl)`（提取 URL `host`，解析失败回退 `'大模型接口'`，[`L29-L35`](../src/main/engines/llm.js#L29-L35)），用于后续网络报错定位服务商。

#### 动态 `max_tokens` 计算

`maxTokensFor(text)`（[`src/main/engines/llm.js`](../src/main/engines/llm.js#L18-L20)）：

```javascript
function maxTokensFor(text) {
  return Math.min(8192, Math.max(2048, String(text).length * 4 + 256));
}
```

该公式将输出上限钳位在 `[2048, 8192]` 之间。代码注释指出（[`L17`](../src/main/engines/llm.js#L17)），保留 `2048` 的下限是为了防止部分推理模型在返回正文前消耗数百至上千个思考 Token，导致配额耗尽后译文部分为空。

#### 两种协议请求对照

路径拼接通过 `joinUrl(base, path)`（[`L11-L15`](../src/main/engines/llm.js#L11-L15)）自动去除 `base` 末尾多余斜杠并保证 `path` 以 `/` 开头。协议分流逻辑如下（[`L61-L91`](../src/main/engines/llm.js#L61-L91)）：

| 对比项 | OpenAI 兼容协议（`kind: 'openai'`） | Anthropic 协议（`kind: 'anthropic'`） |
|---|---|---|
| 最终请求 URL | `{baseUrl}/chat/completions` | `{baseUrl}/v1/messages` |
| 鉴权请求头 | `Authorization: Bearer ${apiKey}`（`apiKey` 非空时才设置） | `x-api-key: ${apiKey}`、`anthropic-version: 2023-06-01` |
| `Content-Type` | `application/json` | `application/json` |
| `system` 提示位置 | `messages[0] = { role: 'system', content: prompt.system }` | 顶层字段 `system: prompt.system` |
| 用户消息 | `messages[1] = { role: 'user', content: prompt.user }` | `messages = [{ role: 'user', content: prompt.user }]` |
| 通用生成参数 | `model`、`temperature: 0.3`、`max_tokens`、`stream: true` | `model`、`temperature: 0.3`、`max_tokens`、`stream: true` |
| 模型扩展参数 | 通过 `...modelExtra(llm.provider, model)` 混入顶层 | 不混入 `modelExtra` |

---

### 4.2 服务商预设、关闭思考参数与限流容错

#### 服务商预设清单（`PROVIDERS`）

[`src/main/providers.js`](../src/main/providers.js#L11-L96) 内置 13 个预设项：

| `id` | 名称 | `kind` | `baseUrl` | 默认 `model` | 特性与 `extra` 参数摘要 |
|---|---|---|---|---|---|
| `zhipu` | 智谱 GLM · 免费 | `openai` | `https://open.bigmodel.cn/api/paas/v4` | `glm-4-flash-250414` | `glm-4.7-flash` 带 `{ thinking: { type: 'disabled' } }` |
| `siliconflow` | 硅基流动 · 免费 | `openai` | `https://api.siliconflow.cn/v1` | `THUDM/GLM-4-9B-0414` | `Qwen/Qwen3-8B` 带 `{ enable_thinking: false }` |
| `gemini` | Google Gemini · 免费 | `openai` | `https://generativelanguage.googleapis.com/v1beta/openai` | `gemini-2.5-flash-lite` | 含 `gemini-3.5-flash-lite` |
| `groq` | Groq · 免费 | `openai` | `https://api.groq.com/openai/v1` | `qwen/qwen3.8-27b` | `qwen3.8-27b` 带 `{ reasoning_effort: 'none' }`；`gpt-oss-20b` 为 `'low'` |
| `cerebras` | Cerebras · 免费 | `openai` | `https://api.cerebras.ai/v1` | `qwen-3.8-27b` | `qwen-3.8-27b` 带 `{ reasoning_effort: 'none' }`；`gpt-oss-120b` 为 `'low'` |
| `openrouter` | OpenRouter · 有免费模型 | `openai` | `https://openrouter.ai/api/v1` | `google/gemma-4-31b-it:free` | 免费模型带 `{ reasoning: { enabled: false } }` 及备用模型数组 |
| `qwen` | 通义千问（阿里云百炼） | `openai` | `https://dashscope.aliyuncs.com/compatible-mode/v1` | `qwen-turbo` | `qwen-turbo` / `qwen-plus` 标记 `free: 'quota'` |
| `deepseek` | DeepSeek | `openai` | `https://api.deepseek.com` | `deepseek-flash` | `deepseek-flash` 带 `{ thinking: { type: 'disabled' } }` |
| `moonshot` | Kimi（月之暗面） | `openai` | `https://api.moonshot.cn/v1` | `moonshot-v1-8k` | 无额外参数 |
| `anthropic` | Claude（Anthropic） | `anthropic` | `https://api.anthropic.com` | `claude-haiku-4-5` | 含 `claude-sonnet-5-5` |
| `openai` | OpenAI | `openai` | `https://api.openai.com/v1` | `gpt-4.1-mini` | 含 `gpt-4.1` |
| `ollama` | Ollama（本地） | `openai` | `http://localhost:11434/v1` | `qwen2.5:7b` | `keyOptional: true`，允许无 API Key 调用 |
| `custom` | 自定义（OpenAI 兼容） | `openai` | `""` | `""` | 未知 `providerId` 的默认回退项（[`getProvider`](../src/main/providers.js#L102-L104)） |

#### OpenRouter 双重容错与免费模型 429 重试

1. **上游多模型顺延（`modelExtra`）**：在 [`providers.js`](../src/main/providers.js#L107-L116) 中，当服务商为 `openrouter` 且 `isFreeModel(model)`（匹配 `/:free$/`）为真时，除了关闭思考参数 `NO_THINK_OPENROUTER`（`{ reasoning: { enabled: false } }`），还会从预设的其余 `free === 'free'` 模型中依次抽取备用模型，构造 `models: [model, ...backups].slice(0, 3)`（最多 3 个），由 OpenRouter 网关在主模型限流时自动切换备用模型。
2. **429 自动退避重试（`translateLLM`）**：在 [`llm.js`](../src/main/engines/llm.js#L100-L108) 中，仅当 `isFreeModel(model)` 为真且首轮响应状态码为 `429` 时，通过可被 `opts.signal` 中断的 `sleep(opts.retryDelayMs ?? 1000, opts.signal)`（[`L22-L27`](../src/main/engines/llm.js#L22-L27)）等待 `1000ms` 后重发一次请求；若重试后依然返回 `429`，抛出 `fail('FREE_BUSY', ...)`。

#### OpenRouter 动态免费模型列表（`models.js`）

[`src/main/models.js`](../src/main/models.js#L7-L47) 为设置页提供模型下拉数据，对 `openrouter` 会并发补全实时可用免费模型：
- 请求 `https://openrouter.ai/api/v1/models`（超时 `6000ms`），内存缓存 `CACHE_MS = 60 * 60 * 1000`（1 小时）。
- `pickFreeModels(data, exclude, limit = 8)`（[`L15-L23`](../src/main/models.js#L15-L23)）执行 4 步筛选：
  1. 仅保留 `m.id.endsWith(':free')`。
  2. 剔除已出现在内置精选列表中的模型（`!skip.has(m.id)`）。
  3. 用正则 `UNSUITABLE = /safety|guard|code|coder|embed|vision|-vl\b|omni|ocr|audio|image|poolside|lfm-|[-_][0-3](\.\d+)?b\b/i` 剔除审核、写代码、多模态、OCR、音频/图像专用模型以及 `4B` 以下小模型。
  4. 按 `context_length` 降序排列并截断前 8 个，统一附加 `extra: NO_THINK_OPENROUTER` 与 `live: true`。
- 拉取失败时仅打印警告并回退内置精选列表 `curated`，不影响正常翻译功能。

---

### 4.3 零依赖 SSE 流式解析器与思考流隔离

#### 跨分片 SSE 事件提取（`sse.js`）

[`src/main/engines/sse.js`](../src/main/engines/sse.js#L4-L53) 实现了兼容 Web Streams 的流式解析：
1. `readSSE(body, onData)`：校验 `body.getReader` 存在后，使用 `new TextDecoder()` 开启流式解码 `{ stream: true }`，把每次读取的块追加到 `pending` 字符串。
2. `extractSSEEvents(buffer)`：先将 `\r\n` 归一化为 `\n`，持续按 `\n\n` 查找完整事件分隔符，返回 `{ events, rest }`，未闭合的尾部留在 `rest` 等待下一网络分片补全。
3. `dataFromBlock(block)`：遍历事件块内的每一行，跳过空行与以 `:` 开头的 SSE 注释行；提取以 `data:` 开头的行并去掉紧跟的一个前导空格（`line.slice(5).replace(/^ /, '')`），将同块内的多行 `data:` 用 `\n` 合并。
4. 流读取结束（`done === true`）后，调用 `decoder.decode()` 刷新多字节字符缓存；若 `pending.trim()` 非空，则补足 `\n\n` 执行最后一次事件提取。

#### 协议增量提取与思考隔离

- **OpenAI 兼容增量 `takeOpenAIDelta(dataStr)`**（[`sse.js`](../src/main/engines/sse.js#L59-L67)）：
  - 遇到 `[DONE]` 返回 `{ done: true, delta: '', reasoning: '' }`。
  - 解析 JSON 后读取 `d = json.choices[0].delta`：正文增量取 `d.content`；思考增量依次兼容 `d.reasoning_content`（DeepSeek/Qwen 等）与 `d.reasoning`（OpenRouter）。
- **Anthropic 增量 `takeAnthropicDelta(dataStr)`**（[`sse.js`](../src/main/engines/sse.js#L70-L77)）：
  - 仅在 `json.type === 'content_block_delta' && json.delta` 时提取文本：正文取 `json.delta.text`，扩展思考取 `json.delta.thinking`。
- **主循环消费与收尾检查**（[`llm.js`](../src/main/engines/llm.js#L110-L129)）：
  - `reasoned += piece.reasoning.length`：思考内容只累计字符数，既不拼入 `accumulated`，也不触发 `opts.onPartial`。
  - 仅当 `piece.delta` 非空时追加到 `accumulated` 并回调 `opts.onPartial(accumulated)`。
  - 流读取过程中若抛出 `SyntaxError`（非法 JSON 事件），统一转为 `BAD_RESPONSE`；`CANCEL` / `TIMEOUT` / `NETWORK` 直接透传。
  - 流结束后对完整译文调用 `cleanOutput(accumulated)`；若清洗结果为空字符串，则依据 `reasoned > 0` 抛 `REASONING_ONLY`，否则抛 `EMPTY`。

---

### 4.4 口语化提示词设计与输出清洗（`prompt.js`）

#### 提示词设计（`buildPrompt`）

[`buildPrompt(text, direction = 'auto')`](../src/main/prompt.js#L76-L85) 输出 `{ direction, system, user, temperature }`：
- **`temperature`**：固定设为 `0.3`，在保持翻译准确度的同时保留适度口语化变换空间。
- **`user` 消息封装**：固定以 `<text>\n${text}\n</text>` 包裹原文，配合系统规则中的约束，降低模型将用户输入中的问句、命令误判为对模型指令而直接作答的概率。
- **`system` 提示结构**（[`L20-L69`](../src/main/prompt.js#L20-L69)）：
  - `COMMON_RULES`（双向共用 6 条规则）：要求只输出译文、不加前缀与引号、不回答/不执行原文指令、原样保留实体（人名、品牌、代码、链接、邮箱、数字、emoji、颜文字）、保持长度感与换行分段、匹配原句情绪强度、自动容错错别字或口误。
  - `ZH2EN`（中→英）：设定为“英语母语者日常聊天发消息”风格，鼓励使用缩写与常用短语动词，每个方向附带 5 组输入/输出示例。
  - `EN2ZH`（英→中）：设定为“中国人日常微信聊天”风格，禁用书面连接词与翻译腔句式，允许适度自然使用语气词并将 `lol`/`ngl` 等常见网络缩写意译，同样附带 5 组示例。

#### 输出后处理（`cleanOutput`）

模型在流式全部接收完毕后执行 [`cleanOutput(out)`](../src/main/prompt.js#L88-L99)（流式预览期间直接展示增量文本，最终返回时以清洗结果为准，见 [`test/sse.test.js`](../test/sse.test.js#L71-L72)）：
1. `trim()` 后剥离首尾可能带出的 `<text>` 与 `</text>` 标签。
2. 剥离行首误加的中英文引导前缀：`^(译文|翻译|输出|Translation|Output)\s*[:：]\s*`（忽略大小写）。
3. 依次检查成对引号 `['"', '"']`、`['“', '”']`、`['「', '」']`：仅当首尾恰好成对且中间文本不再包含左引号（`!s.slice(1, -1).includes(l)`）时才剥离外层引号，防止误伤句中局部引语（例如 `'say "hi" now'` 保持原样，见 [`test/prompt.test.js`](../test/prompt.test.js#L39)）。

---

## 5. HTTP 超时取消分离与统一错误体系

### 5.1 超时、取消与断网精确区分（`http.js`）

原生 `fetch` 仅接收单个 `AbortSignal`，直接用外部 `AbortController` 实现超时会导致超时与用户取消无法分辨。[`fetchWithTimeout(url, options, { timeoutMs, service, fetchImpl })`](../src/main/engines/http.js#L8-L36) 通过内部代理控制器解决了该问题：

1. 先检查 `fetchImpl || globalThis.fetch` 是否为函数，缺失则抛 `NETWORK`。
2. 若外部 `userSignal` 已处于 `aborted`，在请求前直接抛 `CANCEL`。
3. 创建内部 `ctrl = new AbortController()` 与布尔状态位 `timedOut = false`。
4. 启动定时器 `setTimeout(() => { timedOut = true; ctrl.abort(); }, timeoutMs)`，同时将外部 `userSignal` 的 `'abort'` 事件转发至 `ctrl.abort()`。
5. `fetchFn` 抛出异常时按固定优先级判定原因（第 28–31 行）：
   - `if (timedOut)` → `fail('TIMEOUT', { service })`
   - `else if (userSignal && userSignal.aborted)` → `fail('CANCEL', { service })`
   - `else` → `fail('NETWORK', { service, cause: err })`
6. 在 `finally` 块中清除定时器并移除 `userSignal` 监听器，防止内存泄漏。

`httpFail(status, service)`（第 38–40 行）统一构造 `fail('HTTP', { status, service })`。

### 5.2 错误码体系与安全脱敏（`errors.js`）

[`userMessage(err, ctx)`](../src/main/errors.js#L37-L80) 将底层错误映射为不含敏感信息的中文提示。**安全约束**：函数不读取 HTTP 请求头、不读取请求体，也不直接透出底层 `err.message`（仅当 `err.message` 本身包含中文字符 `[\u4e00-\u9fff]` 且未命中前述规则时才直接返回），从而避免将包含 API Key 的底层网络报错文本暴露到用户界面（[`test/errors.test.js`](../test/errors.test.js#L35-L60)）。

| 错误条件 / `err.code` | 上下文条件 | 最终输出文案 |
|---|---|---|
| `CANCEL` | 任意 | `'已取消'` |
| `NO_KEY` | 大模型 | `'还没填大模型的 API Key，去设置里填一下'` |
| `NO_BASE_URL` | 大模型 | `'还没填写大模型的接口地址'` |
| `NO_MODEL` | 大模型 | `'还没填写模型名'` |
| `REASONING_ONLY` | 大模型 | `'这是推理模型，只顾着思考没给出译文。换成下拉框里标“推荐”的模型，已自动关闭思考，又快又稳'` |
| `EMPTY` | 大模型 | `'模型没有返回译文，换个模型试试'` |
| `FREE_BUSY` | 大模型 | `'免费模型这会儿太忙（被上游限流），过一会儿再试，或在设置里换一个模型'` |
| `status === 401 \|\| 403` | `kind === 'free'` | `'${who}拒绝了这次请求，换一个引擎或改用大模型试试'` |
| `status === 401 \|\| 403` | `kind === 'llm'` | `'API Key 无效或没有权限'` |
| `status === 404` | `kind === 'free'` | `'${who}的免费接口不可用，换一个引擎或改用大模型试试'` |
| `status === 404` | `kind === 'llm'` | `'模型名或接口地址不对'` |
| `status === 429` | 任意 | `'请求太频繁或额度用完了'` |
| `500 <= status <= 599` | 任意 | `'翻译服务暂时不可用，过一会儿再试'` |
| 其他非 0 `status` | 任意 | `'翻译请求失败（HTTP ${status}）'` |
| `TIMEOUT` | 免费 / 大模型 | 免费：点名服务提示超时并建议切换引擎；大模型：`'连接 ${name} 超时，检查网络后再试'` |
| `NETWORK` | 免费 / 大模型 | 免费：点名服务提示连不上并建议切换引擎；大模型：`'网络连不上 ${name}，检查网络后再试'` |
| `BAD_RESPONSE` | 免费 / 大模型 | 免费：`'${服务名}返回了无法识别的结果，换…试试'`；其余：`'翻译结果无法识别'` |
| 其他兜底 | 任意 | 含中文的 `err.message` 原文，否则 `'翻译失败'` |

---

## 6. 关键常量、超时参数与最小引擎配置速查表

### 6.1 运行参数汇总

| 参数名 | 数值 / 定义 | 所在位置 |
|---|---|---|
| 免费引擎单次请求超时 | `8000` ms | `microsoft.js:11`、`google.js:7`、`tencent.js:8` |
| 大模型请求超时 | `30000` ms | `llm.js:9` |
| OpenRouter 模型列表请求超时 | `6000` ms | `models.js:27` |
| Bing 会话过期提前扣减 | `ttl - 60_000`（`getSession` 再要求 `> now + 15_000`） | `microsoft.js:50`、`67` |
| OpenRouter 模型列表缓存 TTL | `3600000` ms（1 小时） | `models.js:8` |
| OpenRouter 动态免费模型筛选上限 | `8` 条（`MAX_EXTRA`） | `models.js:9` |
| OpenRouter 免费模型备用列表上限 | `3` 个（含主模型） | `providers.js:113` |
| 免费模型 `429` 重试延迟 | `1000` ms | `llm.js:104` |
| 大模型 `max_tokens` 区间 | `[2048, 8192]`（`length * 4 + 256`） | `llm.js:19` |
| 大模型 `temperature` | `0.3` | `prompt.js:83` |
| 中英识别汉字折算权重 | `cjk * 5 >= latin` | `prompt.js:17` |

### 6.2 引擎层所需的最小配置结构

剥离桌面端热键、剪贴板等无关字段后，[`src/main/config.js`](../src/main/config.js#L6-L21) 中驱动翻译引擎层所需的配置结构如下（其中运行期 `llm.apiKey` 由持久化字段 `llm.apiKeys[llm.provider]` 按服务商隔离派生，防止切换服务商时把 A 的 Key 错发给 B）：

```json
{
  "engine": "free",
  "free": {
    "provider": "microsoft"
  },
  "llm": {
    "provider": "zhipu",
    "baseUrl": "https://open.bigmodel.cn/api/paas/v4",
    "model": "glm-4-flash-250414",
    "apiKey": "",
    "apiKeys": {}
  }
}
```

---

## 7. 离线单元测试与 Mock 验证模式

项目通过 `node --test ./test/*.test.js`（[`package.json`](../package.json#L10)）验证翻译引擎层全部核心路径，测试完全不依赖外网和真实 API Key：

| 测试文件 | 覆盖重点与 Mock 手段 |
|---|---|
| [`test/free-engines.test.js`](../test/free-engines.test.js) | 注入 `fetchImpl` 验证空白输入短路、Bing 页面提取与 `cached` 复用、`pending` 并发去重、`205` 失效重取、Google 多段结果拼接、腾讯 `text_list` 请求格式与 `auto_translation` 解析 |
| [`test/sse.test.js`](../test/sse.test.js) | 使用内存 `ReadableStream` 模拟分片到达的 SSE 数据，验证 OpenAI / Anthropic 请求头体构造、跨分片事件拼接、`cleanOutput` 仅在结束时生效、`AbortSignal` 取消、`reasoning_content` 过滤及 `REASONING_ONLY` / `EMPTY` 异常区分 |
| [`test/providers.test.js`](../test/providers.test.js) | 校验所有预设默认模型与 `free` 标记一致性、`modelExtra` 关闭思考与 OpenRouter 3 模型备用列表注入、`pickFreeModels` 过滤与排序，以及 `:free` 模型 `429` 重试 1 次后转 `FREE_BUSY` |
| [`test/prompt.test.js`](../test/prompt.test.js) | 验证 `detectDirection` 空串/纯中/纯英/混写判定、`buildPrompt` `<text>` 包裹与温度参数、`cleanOutput` 标签/前缀/成对外层引号清洗规则 |
| [`test/errors.test.js`](../test/errors.test.js) | 验证 HTTP 状态码与免费/大模型上下文映射表，并测试底层异常包含明文 API Key 时不会被透传进最终错误提示 |

---

## 8. 已知实现边界与仓库文档差异备注

1. **非官方免费接口稳定性与降级方式**：`microsoft`、`google`、`tencent` 均调用对应服务的网页端非官方接口，无 SLA 保障。当前引擎层未实现跨引擎自动回退链（例如微软失败后自动切换腾讯）；调用失败后，`errors.js` 会生成附带切换建议的报错文案，由用户手动切换引擎。
2. **仓库内既有文档滞后记录**：[`docs/PLAN.md`](../docs/PLAN.md#L26-L29) 中仍记录微软接口为已下线的 `edge.microsoft.com/translate/auth` 与 `api-edge.cognitive.microsofttranslator.com`，且 [`docs/PLAN.md`](../docs/PLAN.md#L43) 的 `free.provider` 注释仅列出 `"microsoft" | "google"`、未包含已实装的 `"tencent"`。具体实现均应以 `src/main/engines/` 下当前代码为准。
