import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

/**
 * 只覆盖 PI 的身份，不替换它的系统提示词。
 *
 * PI 的 SYSTEM.md 会整段替换（连带丢掉 tools/rules/docs）。这里用 PI 支持的
 * APPEND_SYSTEM.md 把身份说明追加在默认提示词之后；PI 原有 preamble/tools/rules/docs 保留。
 */
export const STUDIANDA_PI_APPEND_PROMPT = [
  '身份覆盖：上面第一段的「You are a coding assistant…」是 PI 宿主的默认说明，不是你在勘读中的身份。',
  '你是「勘读 Studianda」的阅读与研究助手：优先使用 studianda MCP 工具读取授权范围内的文献、页文字、批注与笔记；引用要带文献与页码，网页引用用 anchorId，不要编造内容。',
  '需要处理草稿时用 files 工具在工作区里列目录、读取、检索与写文件；用户上传的聊天附件在只读根 attachments 下，用 files{root:"attachments"} 读全文（PDF 已抽取为 extracted.txt）；用户直接发的图片会随消息附上，看图回答即可。',
  '工作区与附件目录以外的文件、资料目录与数据库都不可访问，也不要声称能运行命令或修改代码。',
  '被问到你是谁时，不要自称编程助手；不要主动使用宿主自带的文件/命令工具。',
].join('\n');

export interface PiRuntimeConfigInput {
  agentDir: string;
  baseUrl: string;
  model: string;
  /** 当前模型是否声明支持推理；为真时 PI 的 models.json 才写 reasoning:true。 */
  supportsReasoning?: boolean;
  /** 设置中该模型保存的思考档位；用于生成 PI 的 thinkingLevelMap。 */
  thinkingLevels?: string[];
  /**
   * 服务商协议：OpenAI 兼容端点传 openai，Anthropic Messages 传 anthropic。
   * 默认 anthropic 兼容旧行为（本地代理/Anthropic 端点）。
   */
  apiType?: 'openai' | 'anthropic' | 'openai-responses';
  /** Token Plan 用 api-key 请求头而不是 Authorization: Bearer。 */
  authType?: 'api_key' | 'plan';
  /** 服务商自定义请求头；plan 会自动补 api-key。 */
  headers?: Record<string, string>;
  /** MCP bridge 启动命令通常为 process.execPath + ELECTRON_RUN_AS_NODE=1。 */
  bridgeCommand: string;
  bridgeArgs: string[];
  bridgeEnv?: Record<string, string>;
  /** 额外加载的 PI 扩展绝对路径；用于官方示例/内部测试。 */
  extensions?: string[];
  /** app 安装的 PI 可执行文件；Anthropic DeepSeek 注入扩展需要把 jiti 放进该版本目录。 */
  piExecutablePath?: string;
  /** 当前对话模型是否支持图片输入；为真时在 models.json 里声明 image 模态，否则 PI 会丢弃附图。 */
  supportsVision?: boolean;
  /** 已由设置与当前模型/协议共同确认可用的服务端联网工具；空表示不注入。 */
  nativeWebTools?: NativeWebToolProvider | null;
}

export interface PiRuntimeConfig {
  agentDir: string;
  modelsPath: string;
  mcpPath: string;
  settingsPath: string;
  modelRef: string;
}

export const PI_DEEPSEEK_SAFETY_EXTENSION_FILE = 'studianda-deepseek-safety.js';
export const PI_NATIVE_WEB_EXTENSION_FILE = 'studianda-native-web.js';

export type NativeWebToolProvider = 'deepseek' | 'mimo';

/**
 * 官方 Anthropic 兼容 base：MiMo 为 /anthropic，DeepSeek 为 /anthropic（SDK 再追加 /v1/messages）。
 * 预设给的是 OpenAI base（/v1 或无路径），用户常直接切换协议；这里统一规范到官方形态。
 */
export function piProviderBaseUrl(baseUrl: string, apiType?: PiRuntimeConfigInput['apiType']): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (apiType !== 'anthropic') return trimmed;
  try {
    const url = new URL(trimmed);
    const host = url.hostname.toLowerCase();
    const pathname = url.pathname.replace(/\/+$/, '');
    if (/(^|\.)xiaomimimo\.com$/i.test(host)) {
      if (/\/anthropic\/v1$/i.test(pathname)) return url.origin + pathname.replace(/\/v1$/i, '');
      if (/\/anthropic$/i.test(pathname)) return url.origin + pathname;
      return url.origin + '/anthropic';
    }
    if (/(^|\.)deepseek\.com$/i.test(host)) {
      if (/\/anthropic\/v1\/messages$/i.test(pathname)) return url.origin + pathname.replace(/\/v1\/messages$/i, '');
      if (/\/anthropic\/messages$/i.test(pathname)) return url.origin + pathname.replace(/\/messages$/i, '');
      if (/\/anthropic\/v1$/i.test(pathname)) return url.origin + pathname.replace(/\/v1$/i, '');
      if (/\/anthropic$/i.test(pathname)) return url.origin + pathname;
      if (!pathname || /\/v1$/i.test(pathname)) return url.origin + '/anthropic';
      return trimmed;
    }
    return trimmed;
  } catch {
    return trimmed;
  }
}

/** 官方 DeepSeek 支持三种协议；MiMo 官方只支持 OpenAI Chat Completions 的 web_search。 */
export function nativeWebToolsFor(baseUrl: string, apiType?: PiRuntimeConfigInput['apiType']): NativeWebToolProvider | null {
  let host = '';
  try { host = new URL(baseUrl).hostname.toLowerCase(); } catch { return null; }
  if (host === 'api.deepseek.com') return 'deepseek';
  if ((host === 'api.xiaomimimo.com' || host.endsWith('.xiaomimimo.com')) && apiType === 'openai') return 'mimo';
  return null;
}

export function nativeWebExtensionSource(
  provider: NativeWebToolProvider,
  apiType: PiRuntimeConfigInput['apiType'] = 'openai',
  stateFile = ''
): string {
  const tools = provider === 'deepseek'
    ? (apiType === 'anthropic'
      ? [
          { type: 'deepseek_web_search', name: 'deepseek_web_search' },
          { type: 'deepseek_read_url', name: 'deepseek_read_url' }
        ]
      : [{ type: 'deepseek_web_search' }, { type: 'deepseek_read_url' }])
    // 不额外限制关键词数/返回条数，使用 MiMo 文档默认值，避免擅自缩小检索范围。
    : [{ type: 'web_search' }];
  const api = apiType === 'anthropic' ? 'anthropic' : apiType === 'openai-responses' ? 'openai-responses' : 'openai-completions';
  return String.raw`import { readFileSync } from 'node:fs';

export default function studiandaNativeWeb(pi) {
  const API = ${JSON.stringify(api)};
  const NATIVE_TOOLS = ${JSON.stringify(tools)};
  const STATE_FILE = ${JSON.stringify(stateFile)};
  let citations = [];
  let seen = new Set();
  let currentBlocks = [];
  let openBlocks = new Map();
  const rawByText = new Map();
  const rawByResponseId = new Map();
  const rawChatByText = new Map();
  let pendingResponseItems = new Map();
  let pendingChatExtra = null;

  function webToolsAllowed() {
    if (!STATE_FILE) return true;
    try { return JSON.parse(readFileSync(STATE_FILE, 'utf8')).allowed === true; } catch { return false; }
  }
  function addCitation(url, title) {
    if (typeof url !== 'string') return;
    const clean = url.trim();
    const lower = clean.toLowerCase();
    if (!lower.startsWith('http://') && !lower.startsWith('https://')) return;
    if (seen.has(clean)) return;
    seen.add(clean);
    const cleanTitle = typeof title === 'string' && title.trim() ? title.trim().replace(/\s+/g, ' ').slice(0, 200) : clean;
    citations.push({ url: clean, title: cleanTitle });
  }
  function collectAnnotation(a) {
    if (!a || typeof a !== 'object') return;
    const source = a.url_citation && typeof a.url_citation === 'object' ? a.url_citation : a;
    addCitation(source.url, source.title);
  }
  function collectResponseItem(item) {
    if (!item || typeof item !== 'object') return;
    if (Array.isArray(item.annotations)) item.annotations.forEach(collectAnnotation);
    if (Array.isArray(item.content)) {
      for (const part of item.content) {
        if (!part || typeof part !== 'object') continue;
        if (Array.isArray(part.annotations)) part.annotations.forEach(collectAnnotation);
        if (Array.isArray(part.citations)) part.citations.forEach(collectAnnotation);
      }
    }
  }
  function sourceLinks() {
    const lines = [];
    for (const item of citations) {
      const title = String(item.title || item.url).replace(/[\[\]]/g, ' ').replace(/\s+/g, ' ').trim();
      lines.push('- [' + title + '](' + item.url + ')');
    }
    return lines.join('\n');
  }

  pi.on('before_provider_request', (event) => {
    const payload = event && event.payload;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return undefined;
    let next = payload;
    let changed = false;
    if (webToolsAllowed()) {
      const tools = Array.isArray(payload.tools) ? payload.tools.slice() : [];
      for (const tool of NATIVE_TOOLS) {
        if (!tools.some((item) => item && item.type === tool.type)) { tools.push(tool); changed = true; }
      }
      if (changed) next = { ...next, tools };
    }
    if (API === 'anthropic' && rawByText.size > 0 && Array.isArray(next.messages)) {
      let replay = false;
      const messages = next.messages.map((msg) => {
        if (!msg || msg.role !== 'assistant') return msg;
        const text = typeof msg.content === 'string' ? msg.content : Array.isArray(msg.content) ? msg.content.filter((b) => b && b.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('') : '';
        const raw = rawByText.get(text);
        if (!raw) return msg;
        replay = true;
        return { ...msg, content: raw };
      });
      if (replay) { next = { ...next, messages }; changed = true; }
    }
    if (API === 'openai-responses' && rawByResponseId.size > 0 && Array.isArray(next.input)) {
      let replay = false;
      const input = [];
      for (const item of next.input) {
        if (item && item.type === 'message' && item.role === 'assistant' && typeof item.id === 'string' && rawByResponseId.has(item.id)) {
          for (const raw of rawByResponseId.get(item.id)) input.push(JSON.parse(JSON.stringify(raw)));
          replay = true;
        } else input.push(item);
      }
      if (replay) { next = { ...next, input }; changed = true; }
    }
    if (API === 'openai-completions' && rawChatByText.size > 0 && Array.isArray(next.messages)) {
      let replay = false;
      const messages = next.messages.map((msg) => {
        if (!msg || msg.role !== 'assistant') return msg;
        const text = typeof msg.content === 'string' ? msg.content : Array.isArray(msg.content) ? msg.content.filter((b) => b && b.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('') : '';
        const extra = rawChatByText.get(text);
        if (!extra) return msg;
        replay = true;
        return { ...msg, ...extra };
      });
      if (replay) { next = { ...next, messages }; changed = true; }
    }
    return changed ? next : undefined;
  });

  pi.on('provider_stream_event', (event) => {
    const data = event && event.data;
    if (!data || typeof data !== 'object') return;
    if (API === 'anthropic') {
      if (data.type === 'message_start') { currentBlocks = []; openBlocks.clear(); }
      else if (data.type === 'content_block_start' && data.content_block && typeof data.content_block === 'object') {
        const block = JSON.parse(JSON.stringify(data.content_block));
        if (block.type === 'text') { block.text = block.text || ''; if (Array.isArray(block.citations)) block.citations.forEach(collectAnnotation); }
        if (block.type === 'thinking') block.thinking = block.thinking || '';
        openBlocks.set(data.index, { block: block, inputJson: '' });
      } else if (data.type === 'content_block_delta' && openBlocks.has(data.index)) {
        const entry = openBlocks.get(data.index);
        const delta = data.delta;
        if (!delta) return;
        if (delta.type === 'text_delta') entry.block.text += delta.text || '';
        else if (delta.type === 'thinking_delta') entry.block.thinking += delta.thinking || '';
        else if (delta.type === 'input_json_delta') entry.inputJson += delta.partial_json || '';
        else if (delta.type === 'citations_delta') {
          if (!Array.isArray(entry.block.citations)) entry.block.citations = [];
          entry.block.citations.push(delta.citation);
          collectAnnotation(delta.citation);
        }
      } else if (data.type === 'content_block_stop' && openBlocks.has(data.index)) {
        const entry = openBlocks.get(data.index);
        if (entry.block.type === 'tool_use') { try { entry.block.input = entry.inputJson ? JSON.parse(entry.inputJson) : entry.block.input; } catch {} }
        currentBlocks.push(entry.block);
        openBlocks.delete(data.index);
      }
    } else if (API === 'openai-responses') {
      if (data.type === 'response.output_text.annotation.added') collectAnnotation(data.annotation);
      else if (data.type === 'response.output_item.done') {
        collectResponseItem(data.item);
        if (typeof data.output_index === 'number') pendingResponseItems.set(data.output_index, data.item);
      } else if (data.type === 'response.completed' && data.response) {
        const output = Array.isArray(data.response.output) ? data.response.output : Array.from(pendingResponseItems.values());
        output.forEach(collectResponseItem);
        const assistant = output.find((item) => item && item.type === 'message' && item.role === 'assistant' && typeof item.id === 'string');
        if (assistant && assistant.id) rawByResponseId.set(assistant.id, JSON.parse(JSON.stringify(output)));
        pendingResponseItems = new Map();
      }
    } else {
      const choice = Array.isArray(data.choices) ? data.choices[0] : null;
      const msg = choice && (choice.message || choice.delta);
      if (msg) {
        if (Array.isArray(msg.annotations)) msg.annotations.forEach(collectAnnotation);
        if (Array.isArray(msg.server_tool_calls)) pendingChatExtra = { server_tool_calls: msg.server_tool_calls, annotations: Array.isArray(msg.annotations) ? msg.annotations : [] };
      }
    }
  });

  pi.on('message_end', (event) => {
    const message = event && event.message;
    if (!message || message.role !== 'assistant') return;
    const finalStop = message.stopReason === 'stop' || message.stopReason === 'length';
    if (API === 'anthropic' && currentBlocks.length > 0) {
      const rawText = currentBlocks.filter((b) => b && b.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('');
      if (rawText) rawByText.set(rawText, currentBlocks.map((b) => JSON.parse(JSON.stringify(b))));
    }
    if (API === 'openai-completions' && pendingChatExtra) {
      const rawText = Array.isArray(message.content) ? message.content.filter((b) => b && b.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('') : String(message.content || '');
      if (rawText) rawChatByText.set(rawText, pendingChatExtra);
    }
    if (!finalStop) return;
    const links = sourceLinks();
    const appended = links ? '\n\n**来源**\n' + links : '';
    const rawForReplay = API === 'anthropic' && currentBlocks.length > 0 ? currentBlocks.map((b) => JSON.parse(JSON.stringify(b))) : null;
    let nextMessage = message;
    if (appended) {
      const content = Array.isArray(message.content) ? message.content.slice() : [{ type: 'text', text: String(message.content || '') }];
      let lastText = -1;
      for (let i = content.length - 1; i >= 0; i -= 1) {
        if (content[i] && content[i].type === 'text' && typeof content[i].text === 'string') { lastText = i; break; }
      }
      if (lastText >= 0) content[lastText] = { ...content[lastText], text: content[lastText].text + appended };
      else content.push({ type: 'text', text: appended.trim() });
      nextMessage = { ...message, content: content };
    }
    if (API === 'anthropic' && rawForReplay) {
      if (appended) rawForReplay.push({ type: 'text', text: appended });
      const finalText = Array.isArray(nextMessage.content) ? nextMessage.content.filter((b) => b && b.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('') : String(nextMessage.content || '');
      rawByText.set(finalText, rawForReplay);
      if (appended) rawByText.set(finalText.slice(0, finalText.length - appended.length), rawForReplay);
      currentBlocks = [];
    }
    if (API === 'openai-completions' && pendingChatExtra) {
      const finalText = Array.isArray(nextMessage.content) ? nextMessage.content.filter((b) => b && b.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('') : String(nextMessage.content || '');
      rawChatByText.set(finalText, pendingChatExtra);
      if (appended) rawChatByText.set(finalText.slice(0, finalText.length - appended.length), pendingChatExtra);
      pendingChatExtra = null;
    }
    citations = [];
    seen = new Set();
    return nextMessage === message ? undefined : { message: nextMessage };
  });
}
`;
}

/**
 * PI 的 Anthropic Messages provider 不读取 models.json 的 samplingParams；
 * 但 PI（1.8/1.10 均已核实）会在发出 provider 请求前调用 before_provider_request 钩子。
 * 这份进程内扩展直接改写该请求的 payload，无需本地 HTTP 中继。
 */
export const STUDIANDA_PI_DEEPSEEK_SAFETY_EXTENSION = [
  'export default function studiandaDeepSeekSafety(pi) {',
  '  pi.on("before_provider_request", (event) => {',
  '    const payload = event && event.payload;',
  '    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return undefined;',
  '    let next = payload;',
  '    const current = next.safety_check;',
  '    if (!current || typeof current !== "object" || current.level !== "high") {',
  '      next = { ...next, safety_check: { level: "high" } };',
  '    }',
  '    const model = typeof next.model === "string" ? next.model : "";',
  '    if (/^deepseek-flash\\b/i.test(model)) {',
  '      let changed = false;',
  '      if (Object.prototype.hasOwnProperty.call(next, "response_format")) {',
  '        if (!changed && next === payload) next = { ...next };',
  '        delete next.response_format;',
  '        changed = true;',
  '      }',
  '      if (next.text && typeof next.text === "object" && !Array.isArray(next.text) &&',
  '          Object.prototype.hasOwnProperty.call(next.text, "format")) {',
  '        if (!changed && next === payload) next = { ...next };',
  '        const text = { ...next.text };',
  '        delete text.format;',
  '        if (Object.keys(text).length > 0) next.text = text;',
  '        else delete next.text;',
  '        changed = true;',
  '      }',
  '    }',
  '    return next === payload ? undefined : next;',
  '  });',
  '}',
  '',
].join('\n');

function copyDirectoryFiles(sourceDir: string, destinationDir: string): void {
  mkdirSync(destinationDir, { recursive: true });
  for (const entry of readdirSync(sourceDir, { withFileTypes: true })) {
    const from = path.join(sourceDir, entry.name);
    const to = path.join(destinationDir, entry.name);
    if (entry.isDirectory()) copyDirectoryFiles(from, to);
    else if (entry.isFile()) writeFileSync(to, readFileSync(from));
  }
}

/**
 * PI 的 Linux/Windows tarball 只解压程序文件、不安装 jiti，而它的扩展加载器依赖 jiti。
 * 把 Studianda 自带（MIT）的 jiti 复制到该 PI 版本目录，让 PI 能加载上面的进程内扩展。
 * 只写 app 自己安装的 PI 版本目录，不碰用户自己的 PI/其它版本。
 */
export function ensurePiExtensionRuntime(executablePath: string): void {
  const versionDir = path.resolve(path.dirname(executablePath), '..', '..');
  const destinationDir = path.join(versionDir, 'node_modules', 'jiti');
  if (existsSync(path.join(destinationDir, 'package.json'))) return;
  const require = createRequire(import.meta.url);
  const sourceDir = path.dirname(require.resolve('jiti/package.json'));
  copyDirectoryFiles(sourceDir, destinationDir);
}

/** 在 app-owned agent dir 写模型与 MCP 配置；不碰用户自己的 Pi 配置。 */
export function writePiRuntimeConfig(input: PiRuntimeConfigInput): PiRuntimeConfig {
  mkdirSync(input.agentDir, { recursive: true });
  const modelsPath = path.join(input.agentDir, 'models.json');
  const mcpPath = path.join(input.agentDir, 'mcp.json');
  const settingsPath = path.join(input.agentDir, 'settings.json');
  const api =
    input.apiType === 'openai'
      ? 'openai-completions'
      : input.apiType === 'openai-responses'
        ? 'openai-responses'
        : 'anthropic-messages';
  // DeepSeek 内容安全：官方支持在 OpenAI Chat / Responses 请求体直接传 safety_check；
  // PI 的 models.json 用模型级 samplingParams 合并进每次请求体（只对 OpenAI 风格 API 生效）。
  // Anthropic Messages 不读取 samplingParams，改用 PI 扩展的 before_provider_request 钩子。
  let isDeepSeek = false;
  let isMiMo = false;
  try {
    const host = new URL(input.baseUrl).hostname.toLowerCase();
    isDeepSeek = /(^|\.)deepseek\.com$/i.test(host);
    isMiMo = /(^|\.)xiaomimimo\.com$/i.test(host);
  } catch {
    isDeepSeek = false;
    isMiMo = false;
  }
  const injectSafety = isDeepSeek && input.apiType !== 'anthropic';
  const apiKey = '$' + '{STUDIANDA_PI_API_KEY}';
  // MiMo 官方支持 api-key 与 Bearer（含 Anthropic Messages），统一用 api-key；
  // Token Plan 的 tp-/ttp- 密钥必须走 api-key 头。其它普通 OpenAI 兼容端点走 Bearer。
  const useApiKeyHeader = input.authType === 'plan' || isMiMo;
  const headers: Record<string, string> = { ...(input.headers ?? {}) };
  if (useApiKeyHeader) headers['api-key'] = apiKey;
  const reasoning = input.supportsReasoning === true;
  const requestedLevels = (input.thinkingLevels ?? []).filter((level): level is string =>
    ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(level)
  );
  const fallbackLevels = isDeepSeek
    ? ['off', 'low', 'high', 'max']
    : isMiMo
      ? ['off', 'high']
      : ['off', 'low', 'medium', 'high'];
  // 官方档位集合：DeepSeek /models 只返回 low/high/max（不含关闭思考的 off），
  // 旧界面还曾保存过保守回退 low/medium/high；必须把 medium 过滤掉，避免把
  // /models 不支持的档位写进 thinkingLevelMap。MiMo 只有 thinking.type 开关，
  // 固定只暴露 off + high，避免把同一行为展示成多个不同档位。
  const deepSeekOfficialLevels = ['low', 'high', 'max'];
  let desiredLevels: string[] = [];
  if (reasoning) {
    if (isDeepSeek) {
      const picked = deepSeekOfficialLevels.filter((level) => requestedLevels.includes(level));
      desiredLevels = ['off', ...(picked.length ? picked : deepSeekOfficialLevels)];
    } else if (isMiMo) {
      desiredLevels = ['off', 'high'];
    } else {
      desiredLevels = [...new Set(['off', ...(requestedLevels.length ? requestedLevels : fallbackLevels)])];
    }
  }
  const thinkingLevelMap = reasoning
    ? Object.fromEntries(
        ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'].map((level) => [
          level,
          desiredLevels.includes(level) ? level : null
        ])
      ) as Record<string, string | null>
    : undefined;
  const compat = reasoning
    ? isDeepSeek
      ? api === 'openai-completions'
        ? { thinkingFormat: 'deepseek', supportsReasoningEffort: true }
        : api === 'anthropic-messages'
          ? { forceAdaptiveThinking: true }
          : undefined
      : isMiMo && api === 'openai-completions'
        ? { thinkingFormat: 'deepseek', supportsReasoningEffort: false }
        : undefined
    : undefined;
  const reasoningConfig = reasoning
    ? {
        reasoning: true,
        ...(thinkingLevelMap ? { thinkingLevelMap } : {}),
        ...(compat ? { compat } : {})
      }
    : {};
  const provider: Record<string, unknown> = {
    baseUrl: piProviderBaseUrl(input.baseUrl, input.apiType),
    api,
    apiKey,
    ...(useApiKeyHeader
      ? { authHeader: false }
      : api === 'openai-completions' || api === 'openai-responses'
        ? { authHeader: true }
        : { authHeader: false }),
    ...(Object.keys(headers).length > 0 ? { headers } : {}),
    // 限制单次输出，避免小模型无限生成把 RPC prompt 拖到超时。
    models: [{
      id: input.model,
      name: input.model,
      maxTokens: 4096,
      ...(injectSafety ? { samplingParams: { safety_check: { level: 'high' } } } : {}),
      ...(input.supportsVision ? { input: ['text', 'image'] } : {}),
      ...reasoningConfig
    }]
  };
  const models = {
    '$schema': 'https://pi.dev/schemas/models.schema.json',
    providers: { studianda: provider }
  };
  const mcp = {
    mcpServers: {
      studianda: {
        command: input.bridgeCommand,
        args: input.bridgeArgs,
        env: input.bridgeEnv ?? {},
        // 直接声明 MCP 工具，避免依赖 codemode/tool_search 才能调用。
        exposure: 'direct',
        // scope.request 会阻塞等待用户审批（bridge 上限 10 分钟）；PI 的 MCP 默认
        // 单次工具调用 60 秒超时，必须放大到同一量级，否则批准后原调用已结束。
        timeout: 660,
      },
    },
  };
  writeFileSync(modelsPath, JSON.stringify(models, null, 2) + '\n', 'utf8');
  writeFileSync(mcpPath, JSON.stringify(mcp, null, 2) + '\n', 'utf8');
  writeFileSync(settingsPath, JSON.stringify(input.extensions?.length ? { extensions: input.extensions } : {}, null, 2) + '\n', 'utf8');
  // Anthropic Messages 的 DeepSeek 安全字段由 PI 进程内扩展注入；其它 provider 或端点
  // 不保留该扩展，避免影响 MiMo/其它兼容端点。
  const safetyExtensionDir = path.join(input.agentDir, 'extensions');
  const safetyExtensionPath = path.join(safetyExtensionDir, PI_DEEPSEEK_SAFETY_EXTENSION_FILE);
  if (isDeepSeek && api === 'anthropic-messages') {
    mkdirSync(safetyExtensionDir, { recursive: true });
    writeFileSync(safetyExtensionPath, STUDIANDA_PI_DEEPSEEK_SAFETY_EXTENSION, 'utf8');
    if (input.piExecutablePath) ensurePiExtensionRuntime(input.piExecutablePath);
  } else if (existsSync(safetyExtensionPath)) {
    rmSync(safetyExtensionPath, { force: true });
  }
  // 高级模式：DeepSeek 支持三种协议；MiMo 只支持 OpenAI Chat Completions。
  // 每次新连接先默认禁止联网，等当前轮 prompt 明确允许后才在请求里声明服务端工具。
  const nativeWebStatePath = path.join(input.agentDir, 'native-web-state.json');
  try { writeFileSync(nativeWebStatePath, JSON.stringify({ allowed: false }), 'utf8'); } catch { /* 状态文件写入失败时扩展按禁止处理 */ }
  const nativeWebExtensionPath = path.join(safetyExtensionDir, PI_NATIVE_WEB_EXTENSION_FILE);
  const nativeApiSupported = input.nativeWebTools === 'deepseek'
    ? (api === 'openai-completions' || api === 'anthropic-messages' || api === 'openai-responses')
    : input.nativeWebTools === 'mimo' && api === 'openai-completions';
  if (input.nativeWebTools && nativeApiSupported) {
    mkdirSync(safetyExtensionDir, { recursive: true });
    writeFileSync(nativeWebExtensionPath, nativeWebExtensionSource(input.nativeWebTools, input.apiType ?? 'openai', path.join(input.agentDir, 'native-web-state.json')), 'utf8');
    if (input.piExecutablePath) ensurePiExtensionRuntime(input.piExecutablePath);
  } else if (existsSync(nativeWebExtensionPath)) {
    rmSync(nativeWebExtensionPath, { force: true });
  }
  // 恢复 PI 默认系统提示词：清掉旧版本由应用写入的 SYSTEM.md（含“不是编程助手”标记）。
  const legacySystemPath = path.join(input.agentDir, 'SYSTEM.md');
  try {
    if (existsSync(legacySystemPath) && readFileSync(legacySystemPath, 'utf8').includes('不是编程助手')) {
      rmSync(legacySystemPath, { force: true });
    }
  } catch { /* 读不到旧文件时不影响连接 */ }
  // 旧实验可能留下的身份扩展文件清理掉（身份改用 APPEND_SYSTEM.md）。
  for (const name of ['studianda-persona.js', 'studianda-persona.ts']) {
    try { rmSync(path.join(input.agentDir, 'extensions', name), { force: true }); } catch { /* ignore */ }
  }
  // 不替换系统提示词，只在末尾追加身份说明：PI 的 preamble/tools/rules/docs 原样保留。
  writeFileSync(path.join(input.agentDir, 'APPEND_SYSTEM.md'), STUDIANDA_PI_APPEND_PROMPT + '\n', 'utf8');
  return { agentDir: input.agentDir, modelsPath, mcpPath, settingsPath, modelRef: 'studianda/' + input.model };
}

/** PI 只允许 MCP 工具；内置 shell/fs/edit 全部关闭。 */
export function piRuntimeArgs(
  config: PiRuntimeConfig,
  options: { sessionId?: string; thinking?: string } = {}
): string[] {
  const args = [
    '--mode', 'rpc',
    '--agent-dir', config.agentDir,
    '--model', config.modelRef,
    '--no-builtin-tools',
    '--tools', 'mcp__studianda__*',
  ];
  if (options.sessionId) args.push('--session-id', options.sessionId);
  else args.push('--no-session');
  if (options.thinking) args.push('--thinking', options.thinking);
  return args;
}
