/**
 * OpenAI / Anthropic 兼容的 chat completions 客户端（翻译、Agent 计算、图片识别共用）。
 *
 * 约束：
 * - 只接受 https；http 仅本机/局域网（与 net-policy 的承诺一致）。
 * - 每次请求都重新校验端点，避免旧 settings 里的地址在策略收紧后继续使用。
 * - 错误信息只包含状态码与服务端 message，绝不回显 API Key。
 * - Token Plan（`auth_type=plan`）用 `api-key` 头；普通 API Key 的 OpenAI 兼容端点用
 *   Bearer，Anthropic Messages 用 `x-api-key`。这是两类凭据不能混用的原因。
 */
import { recordModelUsage } from './model-usage.js';
import { assertEndpointTransport, assertPlainEndpointUrl } from './net-policy.js';
import type { TranslationModelConfig } from './translation-config.js';
import type { ModelApiType } from '@studianda/shared';

export type ChatContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string; detail?: 'auto' | 'low' | 'high' } }
  | {
      type: 'input_file';
      file_id?: string;
      file_data?: string;
      filename?: string;
      file_url?: string;
      mime_type?: string;
      detail?: 'auto' | 'low' | 'high';
    }
  /**
   * OpenAI Chat Completions / DeepSeek Files API 文件引用块（type=file）。
   * - file_id：引用通过 Files API 上传的文件；
   * - file_data + filename：内联 base64（文档解析场景不支持内联，见官方文档）。
   */
  | { type: 'file'; file_id?: string; file_data?: string; filename?: string }
  /**
   * Anthropic Messages（含 DeepSeek /anthropic）的 document 内容块。
   * - file_id：引用已上传文档，需要 anthropic-beta: files-api-2025-04-14；
   * - text：直接传纯文本（media_type=text/plain）。
   */
  | { type: 'document'; file_id?: string; text?: string; title?: string };

export interface ChatCompletionMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | ChatContentPart[];
}

export class ModelRequestError extends Error {
  readonly status: number;
  readonly fatal: boolean;

  constructor(message: string, status = 0) {
    super(message);
    this.name = 'ModelRequestError';
    this.status = status;
    // 401/403/404/400 是配置问题：继续翻只会把每一页都写坏，应立即停止整个任务。
    this.fatal = status === 400 || status === 401 || status === 403 || status === 404;
  }
}

/** 把用户填的 Base URL 变成 Responses 端点：避免重复 /v1 或 /responses。 */
export function responsesUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (/\/responses$/i.test(trimmed)) return trimmed;
  if (/\/v1$/i.test(trimmed)) return trimmed + '/responses';
  // DeepSeek 官方 base_url 为 https://api.deepseek.com（可不带 /v1），Responses 位于 /responses。
  if (isDeepSeekEndpoint(trimmed)) return trimmed + '/responses';
  return trimmed + '/v1/responses';
}

/**
 * DeepSeek 官方 Anthropic Messages base URL 为 https://api.deepseek.com/anthropic。
 * 预设给的是 OpenAI base（https://api.deepseek.com 或 /v1）；这里把它规范到官方 Anthropic base。
 * 只改写 deepseek.com 的已知官方形态，自定义代理路径保持原样。
 */
function deepSeekAnthropicBase(baseUrl: string): string | null {
  try {
    const url = new URL(baseUrl.trim().replace(/\/+$/, ''));
    if (!/(^|\.)deepseek\.com$/i.test(url.hostname)) return null;
    const path = url.pathname.replace(/\/+$/, '');
    if (/\/anthropic\/v1\/messages$/i.test(path)) return url.origin + path.replace(/\/v1\/messages$/i, '');
    if (/\/anthropic\/messages$/i.test(path)) return url.origin + path.replace(/\/messages$/i, '');
    if (/\/anthropic\/v1$/i.test(path)) return url.origin + path.replace(/\/v1$/i, '');
    if (/\/anthropic$/i.test(path)) return url.origin + path;
    if (!path || /\/v1$/i.test(path)) return url.origin + '/anthropic';
    return null;
  } catch {
    return null;
  }
}

/** Files API 基地址：从同一 Base URL 推导，去掉已带的 /responses 再落到 /files。 */
export function modelFilesUrl(baseUrl: string, apiType: ModelApiType = 'openai'): string {
  let trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (/\/responses$/i.test(trimmed)) trimmed = trimmed.replace(/\/responses$/i, '');
  // DeepSeek Files API：OpenAI base → /files；Anthropic 协议需先规范到 /anthropic，再取 /v1/files。
  if (isDeepSeekEndpoint(trimmed)) {
    if (apiType === 'anthropic') {
      const anthropicBase = deepSeekAnthropicBase(trimmed);
      if (anthropicBase) return anthropicBase + '/v1/files';
    }
    if (/\/anthropic$/i.test(trimmed)) return trimmed + '/v1/files';
    return trimmed + '/files';
  }
  if (/\/v1$/i.test(trimmed)) return trimmed + '/files';
  return trimmed + '/v1/files';
}

export function modelFileUrl(baseUrl: string, fileId: string, apiType: ModelApiType = 'openai'): string {
  return modelFilesUrl(baseUrl, apiType) + '/' + encodeURIComponent(fileId);
}

/** 把用户填的 Base URL 变成对话端点；Anthropic Messages 走 /v1/messages，Responses 走 /v1/responses。 */
export function chatCompletionsUrl(baseUrl: string, apiType: ModelApiType = 'openai'): string {
  if (apiType === 'openai-responses') return responsesUrl(baseUrl);
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (apiType === 'anthropic') {
    if (/\/messages$/i.test(trimmed)) return trimmed;
    if (isDeepSeekEndpoint(trimmed)) {
      const anthropicBase = deepSeekAnthropicBase(trimmed);
      if (anthropicBase) return anthropicBase + '/v1/messages';
    }
    if (/\/v1$/i.test(trimmed)) {
      try {
        if (/(^|\.)xiaomimimo\.com$/i.test(new URL(trimmed).hostname)) {
          return trimmed.replace(/\/v1$/i, '') + '/anthropic/v1/messages';
        }
      } catch { /* 非法 URL 交给请求层报错 */ }
      return trimmed + '/messages';
    }
    return trimmed + '/v1/messages';
  }
  if (/\/chat\/completions$/i.test(trimmed)) return trimmed;
  return trimmed + '/chat/completions';
}

interface OpenAiResponse {
  choices?: Array<{ message?: { content?: unknown; refusal?: unknown }; text?: unknown; finish_reason?: unknown }>;
  error?: { message?: unknown; type?: unknown };
  message?: unknown;
}

interface AnthropicResponse {
  content?: Array<{ type?: unknown; text?: unknown }>;
  error?: { message?: unknown };
  stop_reason?: unknown;
}

interface ResponsesResponse {
  id?: unknown;
  status?: unknown;
  error?: { code?: unknown; message?: unknown } | null;
  incomplete_details?: { reason?: unknown } | null;
  output?: unknown;
  output_text?: unknown;
  usage?: Record<string, unknown>;
}

interface ResponsesContentPart {
  type: 'input_text' | 'output_text' | 'input_image' | 'input_file';
  text?: string;
  image_url?: string;
  detail?: 'auto' | 'low' | 'high';
  file_id?: string;
  file_data?: string;
  filename?: string;
  file_url?: string;
}

interface ResponsesInputMessage {
  role: 'user' | 'assistant';
  content: string | ResponsesContentPart[];
}

/** DeepSeek 端点支持请求级安全审核（safety_check），由应用自动开启。 */
export function isDeepSeekEndpoint(baseUrl: string | undefined): boolean {
  if (!baseUrl) return false;
  try {
    return /(^|\.)deepseek\.com$/i.test(new URL(baseUrl).hostname);
  } catch {
    return false;
  }
}

/**
 * 小米 MiMo 端点：hostname 为 xiaomimimo.com 或其子域（如 api.xiaomimimo.com）。
 *
 * MiMo 的 OpenAI 兼容协议有两处差异：单次输出预算字段用 max_completion_tokens
 * （而不是 max_tokens），且非对话调用同样支持 thinking:{type:'disabled'} 关闭思考。
 * 注意这里只看 baseUrl，不区分 openai / anthropic：Anthropic 兼容路径仍按协议用
 * max_tokens，但同样允许关闭思考。
 */
export function isMiMoEndpoint(baseUrl: string | undefined): boolean {
  if (!baseUrl) return false;
  try {
    return /(^|\.)xiaomimimo\.com$/i.test(new URL(baseUrl).hostname);
  } catch {
    return false;
  }
}

function extractOpenAiContent(payload: OpenAiResponse): string {
  const choice = payload.choices?.[0];
  const content = choice?.message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) =>
        part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string'
          ? (part as { text: string }).text
          : ''
      )
      .join('');
  }
  if (typeof choice?.text === 'string') return choice.text;
  return '';
}

function extractAnthropicContent(payload: AnthropicResponse): string {
  if (!Array.isArray(payload.content)) return '';
  return payload.content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => String(part.text))
    .join('');
}

function errorDetail(payload: Record<string, unknown>): string {
  const error = payload.error;
  if (error && typeof error === 'object' && typeof (error as { message?: unknown }).message === 'string') {
    return String((error as { message: string }).message);
  }
  if (typeof payload.message === 'string') return payload.message;
  return '';
}

/** 支持请求级关闭思考模式的服务商：DeepSeek 与小米 MiMo。 */
function canDisableThinking(baseUrl: string | undefined): boolean {
  return isDeepSeekEndpoint(baseUrl) || isMiMoEndpoint(baseUrl);
}

/** 非对话调用：请求体里显式关闭思考模式（OpenAI 与 Anthropic 两种请求体共用）。 */
function thinkingDisabledBody(
  config: TranslationModelConfig,
  options: ChatRequestOptions
): Record<string, unknown> {
  if (!options.disableThinking) return {};
  return canDisableThinking(config.baseUrl) ? { thinking: { type: 'disabled' } } : {};
}

/**
 * 归一化后的 token 用量（不改变调用结果，只用于内部观测/预算校准）。
 *
 * 字段跨协议已统一，口径写死如下，避免后续统计时混淆：
 * - OpenAI 兼容：input = prompt_tokens（含缓存命中），output = completion_tokens；
 * - Anthropic Messages：input = input_tokens + cache_read_input_tokens +
 *   cache_creation_input_tokens（Anthropic 的 input_tokens 不含缓存命中部分），
 *   cacheMiss = input_tokens（未命中缓存的那部分）。
 */
export interface ModelUsage {
  /** 输入 token 总数（含缓存命中）。 */
  inputTokens?: number;
  /** 输出 token 总数（含推理 token）。 */
  outputTokens?: number;
  /**
   * 输入前缀缓存命中的 token 数：OpenAI 兼容优先 prompt_cache_hit_tokens，回退
   * prompt_tokens_details.cached_tokens；Anthropic 用 cache_read_input_tokens。
   */
  cacheHitTokens?: number;
  /**
   * 输入前缀缓存未命中的 token 数：OpenAI 兼容优先 prompt_cache_miss_tokens，
   * 缺失时用 max(0, prompt_tokens - cacheHit) 推算；Anthropic 用 input_tokens。
   */
  cacheMissTokens?: number;
  /**
   * 思考模式推理 token 数：OpenAI 兼容优先 completion_tokens_details.reasoning_tokens，
   * 回退 output_tokens_details.thinking_tokens；Anthropic 用 output_tokens_details.reasoning_tokens。
   */
  reasoningTokens?: number;
}

/** 读取非负整数 token 计数；缺失/非法/负数一律视为未提供。 */
function tokenCount(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return undefined;
  return Math.floor(value);
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** 把 values 里的已定义计数并入 result；全部缺省时返回 undefined（端点没给 usage）。 */
function finishUsage(result: ModelUsage): ModelUsage | undefined {
  return Object.keys(result).length > 0 ? result : undefined;
}

/** OpenAI 兼容 usage：prompt_tokens / completion_tokens / 缓存命中 / 思考 token。 */
function openAiUsage(payload: Record<string, unknown>): ModelUsage | undefined {
  const usage = recordOf(payload['usage']);
  if (!usage) return undefined;
  const completionDetails = recordOf(usage['completion_tokens_details']);
  const outputDetails = recordOf(usage['output_tokens_details']);
  const promptDetails = recordOf(usage['prompt_tokens_details']);
  const result: ModelUsage = {};
  const input = tokenCount(usage['prompt_tokens']);
  const output = tokenCount(usage['completion_tokens']);
  // DeepSeek 的 prompt_cache_hit_tokens 优先；OpenAI / MiMo 只在
  // prompt_tokens_details.cached_tokens 里给缓存命中。
  const cacheHit =
    tokenCount(usage['prompt_cache_hit_tokens']) ?? tokenCount(promptDetails?.['cached_tokens']);
  // OpenAI / MiMo 的思考 token 在 completion_tokens_details.reasoning_tokens；
  // DeepSeek 在 output_tokens_details.thinking_tokens。
  const reasoning =
    tokenCount(completionDetails?.['reasoning_tokens']) ?? tokenCount(outputDetails?.['thinking_tokens']);
  // 未命中 token 优先用服务端给的 prompt_cache_miss_tokens；缺失时用
  // max(0, prompt_tokens - cacheHit) 推算（两端都有值才算得出来）。
  const cacheMiss =
    tokenCount(usage['prompt_cache_miss_tokens']) ??
    (input !== undefined && cacheHit !== undefined ? Math.max(0, input - cacheHit) : undefined);
  if (input !== undefined) result.inputTokens = input;
  if (output !== undefined) result.outputTokens = output;
  if (cacheHit !== undefined) result.cacheHitTokens = cacheHit;
  if (cacheMiss !== undefined) result.cacheMissTokens = cacheMiss;
  if (reasoning !== undefined) result.reasoningTokens = reasoning;
  return finishUsage(result);
}

/** Anthropic Messages usage：input_tokens 不含缓存命中，总输入要把缓存部分加回来。 */
function anthropicUsage(payload: Record<string, unknown>): ModelUsage | undefined {
  const usage = recordOf(payload['usage']);
  if (!usage) return undefined;
  const details = recordOf(usage['output_tokens_details']);
  const completionDetails = recordOf(usage['completion_tokens_details']);
  const input = tokenCount(usage['input_tokens']);
  const cacheHit = tokenCount(usage['cache_read_input_tokens']);
  const cacheCreate = tokenCount(usage['cache_creation_input_tokens']);
  const output = tokenCount(usage['output_tokens']);
  const reasoning =
    tokenCount(details?.['reasoning_tokens']) ?? tokenCount(completionDetails?.['reasoning_tokens']);
  const result: ModelUsage = {};
  if (input !== undefined || cacheHit !== undefined || cacheCreate !== undefined) {
    result.inputTokens = (input ?? 0) + (cacheHit ?? 0) + (cacheCreate ?? 0);
  }
  if (output !== undefined) result.outputTokens = output;
  if (cacheHit !== undefined) result.cacheHitTokens = cacheHit;
  if (input !== undefined) result.cacheMissTokens = input;
  if (reasoning !== undefined) result.reasoningTokens = reasoning;
  return finishUsage(result);
}

export interface ChatRequestOptions {
  /**
   * 单次最大输出 token。
   *
   * Anthropic Messages 协议必须带 `max_tokens`：未显式传入时保持旧的固定值 4096；
   * OpenAI 兼容端点原本不传该字段，只有显式传入时才写进请求体（翻译请求会传预算值）。
   */
  maxTokens?: number;
  /**
   * 非对话用途（翻译、OCR、标题、分类/判定、安全审核）在 DeepSeek / MiMo 端点上
   * 显式关闭思考模式：这些服务商默认开启思考（且思考模式下可能忽略 temperature），
   * 机器调用没有推理收益，只会放大延迟与费用。
   *
   * 只在 isDeepSeekEndpoint() 或 isMiMoEndpoint() 为真时写
   * `thinking:{type:'disabled'}`（OpenAI 与 Anthropic 两种请求体都写）；其它
   * OpenAI/Anthropic 兼容服务商不认识该字段，保持请求体不变。
   */
  disableThinking?: boolean;
  /**
   * 要求服务商返回 JSON 对象（OpenAI 兼容的 `response_format:{"type":"json_object"}`）。
   *
   * 只发给核验过支持它的端点（DeepSeek / MiMo）；Anthropic 协议没有这个字段，
   * 自定义兼容端点可能直接 400（`fatal` 会终止整个任务），因此不能无条件发送。
   * 调用方仍要对解析失败做兜底：文档只保证语法合法，不保证结构符合预期。
   */
  jsonObject?: boolean;
  /**
   * 用途标签（如 translation / ocr.vision / agent.session-title），只写入本地内存的
   * usage 记账，不发送给服务商、不落盘、不联网。
   */
  task?: string;
}

/** 限流 / 服务端错误 / 网络错误的重试退避（毫秒）；配置类错误不重试。 */
const MODEL_RETRY_DELAYS_MS = [400, 1_200] as const;

function isRetryableStatus(status: number): boolean {
  return (
    status === 408 ||
    status === 409 ||
    status === 413 ||
    status === 425 ||
    status === 429 ||
    (status >= 500 && status <= 599)
  );
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** `response_format` 只有核验过的服务商支持（见 dev-notes provider 核验记录）。 */
function supportsJsonObject(baseUrl: string | undefined, model?: string): boolean {
  // DeepSeek-flash 的当前接口不接受 response_format 与 safety_check 同用（实测 HTTP 400）。
  // 保留 safety_check，只对该模型降级为提示词 JSON + 调用方解析/重试。
  if (isDeepSeekEndpoint(baseUrl) && /^deepseek-flash\b/i.test(model ?? '')) return false;
  return isDeepSeekEndpoint(baseUrl) || isMiMoEndpoint(baseUrl);
}

/** Responses 的 text.format：OpenAI/MiMo/DeepSeek（非 flash）支持；DeepSeek-flash 与 safety_check 冲突。 */
function supportsResponsesJsonFormat(baseUrl: string | undefined, model?: string): boolean {
  if (isDeepSeekEndpoint(baseUrl) && /^deepseek-flash\b/i.test(model ?? '')) return false;
  return true;
}

/** 统一把 max_tokens 规范成正整数；非法值回落 4096。 */
function resolveMaxTokens(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 1) return 4096;
  return Math.min(1_000_000, Math.floor(value));
}

/** 文本为空时按服务端结束原因给出可操作的报错；未知原因返回 null（回落到通用提示）。 */
function emptyContentError(finishReason: unknown): string | null {
  if (finishReason === 'insufficient_system_resource') {
    return '模型服务端推理资源不足（insufficient_system_resource），可稍后重试';
  }
  if (finishReason === 'aborted') {
    return '模型生成被中断（aborted），可稍后重试';
  }
  return null;
}

/** Anthropic 图片块：data URL 拆成 base64 + media_type。 */
function anthropicImageBlock(part: Extract<ChatContentPart, { type: 'image_url' }>):
  | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } }
  | null {
  const match = /^data:([^;,]+);base64,(.*)$/s.exec(part.image_url.url);
  if (!match) return null;
  return {
    type: 'image',
    source: { type: 'base64', media_type: match[1] ?? 'image/png', data: match[2] ?? '' }
  };
}

function anthropicBody(
  config: TranslationModelConfig,
  messages: ChatCompletionMessage[],
  maxTokens: number,
  options: ChatRequestOptions
): Record<string, unknown> {
  const system = messages
    .filter((message) => message.role === 'system')
    .map((message) => (typeof message.content === 'string' ? message.content : ''))
    .join('\n');
  const converted = messages
    .filter((message) => message.role !== 'system')
    .map((message) => {
      if (typeof message.content === 'string') {
        return { role: message.role, content: message.content };
      }
      const blocks = message.content
        .map((part) => {
          if (part.type === 'text') return { type: 'text', text: part.text };
          if (part.type === 'image_url') return anthropicImageBlock(part);
          if (part.type === 'document') {
            const title = part.title ? { title: part.title } : {};
            if (part.file_id) {
              return { type: 'document', source: { type: 'file', file_id: part.file_id }, ...title };
            }
            if (typeof part.text === 'string') {
              return {
                type: 'document',
                source: { type: 'text', media_type: 'text/plain', data: part.text },
                ...title
              };
            }
            throw new ModelRequestError('Anthropic document 内容块必须提供 file_id 或 text', 400);
          }
          if (part.type === 'file') {
            if (part.file_id) {
              return { type: 'document', source: { type: 'file', file_id: part.file_id } };
            }
            throw new ModelRequestError('Anthropic 兼容协议的文件块需通过 file_id 引用已上传文档', 400);
          }
          if (part.type === 'input_file') {
            throw new ModelRequestError('Anthropic 兼容协议请使用 document/file 内容块，不支持 input_file', 400);
          }
          return null;
        })
        .filter((block): block is NonNullable<typeof block> => Boolean(block));
      return { role: message.role, content: blocks };
    });
  return {
    model: config.model,
    max_tokens: maxTokens,
    ...(isDeepSeekEndpoint(config.baseUrl) ? { safety_check: { level: 'high' } } : {}),
    ...thinkingDisabledBody(config, options),
    ...(system ? { system } : {}),
    messages: converted,
    temperature: config.temperature
  };
}

function requestHeaders(config: TranslationModelConfig, apiKey?: string): Record<string, string> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    ...(config.apiType === 'anthropic' ? { 'anthropic-version': '2023-06-01' } : {}),
    ...(config.headers ?? {})
  };
  if (!apiKey) return headers;
  // MiMo 官方支持 api-key 与 Bearer；统一用 api-key（含 Anthropic Messages，官方未列 x-api-key）。
  if (config.authType === 'plan' || isMiMoEndpoint(config.baseUrl)) headers['api-key'] = apiKey;
  else if (config.apiType === 'anthropic') headers['x-api-key'] = apiKey;
  else headers.authorization = 'Bearer ' + apiKey;
  return headers;
}

function responsesContent(
  parts: ChatContentPart[],
  role: 'user' | 'assistant',
  config: TranslationModelConfig
): ResponsesContentPart[] {
  return parts.map((part) => {
    if (part.type === 'text') return { type: role === 'assistant' ? 'output_text' : 'input_text', text: part.text };
    if (part.type === 'image_url') {
      if (role === 'assistant') throw new ModelRequestError('OpenAI Responses 的 assistant 历史不支持图片输入');
      return {
        type: 'input_image',
        image_url: part.image_url.url,
        ...(part.image_url.detail ? { detail: part.image_url.detail } : {})
      };
    }
    if (role === 'assistant') throw new ModelRequestError('OpenAI Responses 的 assistant 历史不支持文件输入');
    if (part.type !== 'input_file' && part.type !== 'file') {
      throw new ModelRequestError('OpenAI Responses 不支持该内容块类型（仅支持文本、图片、input_file/file）');
    }
    const fileUrl = part.type === 'input_file' ? part.file_url : undefined;
    if (part.file_id && (part.file_data || fileUrl)) {
      throw new ModelRequestError('文件输入不能同时提供 file_id 与 file_data/file_url', 400);
    }
    if (!part.file_id && !part.file_data && !fileUrl) {
      throw new ModelRequestError('文件输入必须提供 file_id、file_data（base64 data URL）或 file_url');
    }
    if (isDeepSeekEndpoint(config.baseUrl) && !part.file_id) {
      throw new ModelRequestError('DeepSeek Responses 的 input_file 仅支持 file_id；文档需先通过 Files API 上传', 400);
    }
    return {
      type: 'input_file',
      ...(part.file_id ? { file_id: part.file_id } : {}),
      ...(part.file_data ? { file_data: part.file_data } : {}),
      ...(part.filename ? { filename: part.filename } : {}),
      ...(fileUrl ? { file_url: fileUrl } : {})
    };
  });
}

function responsesBody(
  config: TranslationModelConfig,
  messages: ChatCompletionMessage[],
  maxTokens: number,
  includeMaxTokens: boolean,
  options: ChatRequestOptions
): Record<string, unknown> {
  const system = messages
    .filter((message) => message.role === 'system')
    .map((message) => (typeof message.content === 'string' ? message.content : message.content.filter((p) => p.type === 'text').map((p) => (p as { text: string }).text).join('\n')))
    .join('\n');
  const input: ResponsesInputMessage[] = messages
    .filter((message) => message.role !== 'system')
    .map((message) => ({
      role: message.role === 'assistant' ? 'assistant' : 'user',
      content:
        typeof message.content === 'string'
          ? message.content
          : responsesContent(message.content, message.role === 'assistant' ? 'assistant' : 'user', config)
    }));
  return {
    model: config.model,
    input,
    // DeepSeek 的内容安全扩展字段在 Responses 协议同样受支持（官方安全指南）。
    ...(isDeepSeekEndpoint(config.baseUrl) ? { safety_check: { level: 'high' } } : {}),
    ...(system ? { instructions: system } : {}),
    ...(includeMaxTokens ? { max_output_tokens: maxTokens } : {}),
    // 与 Chat Completions 相同：DeepSeek-flash 当前不支持把 json_object 输出格式与 safety_check 同用。
    // 仅对能力允许的端点发送 text.format；其余依赖提示词 JSON + 调用方解析/重试。
    ...(options.jsonObject && supportsResponsesJsonFormat(config.baseUrl, config.model)
      ? { text: { format: { type: 'json_object' } } }
      : {}),
    stream: false
  };
}

function extractResponsesContent(payload: Record<string, unknown>): string {
  if (typeof payload['output_text'] === 'string') return payload['output_text'];
  const output = payload['output'];
  if (!Array.isArray(output)) return '';
  const chunks: string[] = [];
  for (const item of output) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    if (record['type'] === 'output_text' && typeof record['text'] === 'string') {
      chunks.push(record['text']);
      continue;
    }
    if (!Array.isArray(record['content'])) continue;
    for (const part of record['content']) {
      if (!part || typeof part !== 'object') continue;
      const p = part as Record<string, unknown>;
      if (p['type'] === 'output_text' && typeof p['text'] === 'string') chunks.push(p['text']);
      if (p['type'] === 'refusal') {
        throw new ModelRequestError('模型服务商内容安全审核拒绝了本次生成（refusal）');
      }
    }
  }
  return chunks.join('');
}

function responsesUsage(payload: Record<string, unknown>): ModelUsage | undefined {
  const usage = recordOf(payload['usage']);
  if (!usage) return undefined;
  const inputDetails = recordOf(usage['input_tokens_details']);
  const outputDetails = recordOf(usage['output_tokens_details']);
  const input = tokenCount(usage['input_tokens']);
  const output = tokenCount(usage['output_tokens']);
  const cacheHit = tokenCount(inputDetails?.['cached_tokens']);
  const reasoning = tokenCount(outputDetails?.['reasoning_tokens']);
  const result: ModelUsage = {};
  if (input !== undefined) result.inputTokens = input;
  if (output !== undefined) result.outputTokens = output;
  if (cacheHit !== undefined) result.cacheHitTokens = cacheHit;
  if (input !== undefined && cacheHit !== undefined) result.cacheMissTokens = Math.max(0, input - cacheHit);
  if (reasoning !== undefined) result.reasoningTokens = reasoning;
  return finishUsage(result);
}

function assertNoFilePartsForUnsupportedProtocol(
  messages: ChatCompletionMessage[],
  apiType: ModelApiType,
  baseUrl: string
): void {
  if (apiType === 'openai-responses') return;
  for (const message of messages) {
    if (typeof message.content === 'string') continue;
    for (const part of message.content) {
      if (part.type === 'input_file') {
        throw new ModelRequestError('当前服务商协议不支持 input_file；请改用 OpenAI Responses 协议，或对 DeepSeek Chat 使用 file 内容块引用 file_id', 400);
      }
      if (part.type === 'document' && apiType !== 'anthropic') {
        throw new ModelRequestError('document 内容块仅用于 Anthropic 兼容协议', 400);
      }
      if (part.type === 'file' && apiType === 'openai' && !isDeepSeekEndpoint(baseUrl)) {
        throw new ModelRequestError('file 内容块仅支持 DeepSeek 的 OpenAI 兼容 Chat Completions 或 OpenAI Responses', 400);
      }
    }
  }
}

function hasAnthropicFileSource(messages: ChatCompletionMessage[]): boolean {
  return messages.some(
    (message) =>
      typeof message.content !== 'string' &&
      message.content.some(
        (part) =>
          (part.type === 'document' || part.type === 'file') && Boolean(part.file_id)
      )
  );
}

function deleteJsonContentType(headers: Record<string, string>): Record<string, string> {
  const next = { ...headers };
  for (const key of Object.keys(next)) {
    if (key.toLowerCase() === 'content-type') delete next[key];
  }
  return next;
}

function isDeepSeekDocumentFile(file: { filename: string; mimeType?: string }): boolean {
  const mime = (file.mimeType ?? '').toLowerCase();
  if (
    mime === 'application/pdf' ||
    mime.includes('word') ||
    mime.includes('powerpoint') ||
    mime.includes('presentation') ||
    mime === 'application/msword'
  ) {
    return true;
  }
  return /\.(pdf|docx?|pptx?)$/i.test(file.filename);
}

function fileUploadAuthHeaders(
  config: TranslationModelConfig,
  apiKey: string | undefined
): Record<string, string> {
  const headers = deleteJsonContentType(requestHeaders(config, apiKey));
  if (isDeepSeekEndpoint(config.baseUrl) && config.apiType === 'anthropic') {
    headers['anthropic-beta'] = 'files-api-2025-04-14';
  }
  return headers;
}

function supportsFileApi(config: TranslationModelConfig): boolean {
  return config.apiType === 'openai-responses' || isDeepSeekEndpoint(config.baseUrl);
}

/** OpenAI Files API 上传；供 Responses 的 input_file.file_id 引用。仅支持 openai-responses 协议。 */
export async function uploadModelFile(
  config: TranslationModelConfig,
  apiKey: string | undefined,
  file: { data: Uint8Array; filename: string; mimeType?: string; purpose?: string },
  signal?: AbortSignal
): Promise<{ id: string; filename?: string; bytes?: number; purpose?: string; createdAt?: number | string }> {
  if (!supportsFileApi(config)) {
    throw new ModelRequestError('文件上传仅支持 OpenAI Responses 协议或 DeepSeek Files API 兼容端点', 400);
  }
  const endpoint = modelFilesUrl(config.baseUrl, config.apiType);
  try {
    assertEndpointTransport(endpoint, '模型文件地址');
    assertPlainEndpointUrl(new URL(endpoint), '模型文件地址');
  } catch (error) {
    throw new ModelRequestError(error instanceof Error ? error.message : '模型文件地址不正确', 400);
  }
  const form = new FormData();
  const purpose =
    file.purpose ??
    (isDeepSeekEndpoint(config.baseUrl) && isDeepSeekDocumentFile(file) ? 'text_recognition' : 'user_data');
  // 官方要求 purpose 字段出现在 file 之前（multipart 顺序）。
  form.append('purpose', purpose);
  form.append(
    'file',
    new Blob([new Uint8Array(file.data)], { type: file.mimeType ?? 'application/octet-stream' }),
    file.filename
  );
  const timeout = AbortSignal.timeout(Math.max(5_000, config.timeoutMs));
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: fileUploadAuthHeaders(config, apiKey),
      body: form,
      signal: combined
    });
  } catch (error) {
    if (signal?.aborted) throw new ModelRequestError('请求已停止');
    const name = error instanceof Error ? error.name : '';
    if (name === 'TimeoutError' || name === 'AbortError') {
      throw new ModelRequestError(`模型文件上传超时（${Math.round(config.timeoutMs / 1000)} 秒没有响应）`);
    }
    throw new ModelRequestError(`上传模型文件失败：${error instanceof Error ? error.message : String(error)}`);
  }
  const raw = await response.text();
  let payload: Record<string, unknown> = {};
  try {
    payload = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
  } catch {
    if (!response.ok) throw new ModelRequestError(`模型文件服务返回 HTTP ${response.status}`, response.status);
    throw new ModelRequestError('模型文件服务返回的不是 JSON');
  }
  if (!response.ok) {
    const detail = errorDetail(payload);
    throw new ModelRequestError(
      `模型文件服务返回 HTTP ${response.status}${detail ? `：${detail.slice(0, 300)}` : ''}`,
      response.status
    );
  }
  const id = typeof payload['id'] === 'string' ? payload['id'] : '';
  if (!id) throw new ModelRequestError('模型文件服务未返回文件 id');
  return {
    id,
    ...(typeof payload['filename'] === 'string' ? { filename: payload['filename'] } : {}),
    ...(typeof payload['bytes'] === 'number'
      ? { bytes: payload['bytes'] }
      : typeof payload['size_bytes'] === 'number'
        ? { bytes: payload['size_bytes'] }
        : {}),
    ...(typeof payload['purpose'] === 'string' ? { purpose: payload['purpose'] } : {}),
    ...(typeof payload['created_at'] === 'number' || typeof payload['created_at'] === 'string'
      ? { createdAt: payload['created_at'] }
      : {})
  };
}

/** 删除通过 Files API 上传的文件（尽力清理；错误交给调用方决定是否忽略）。 */
export async function deleteModelFile(
  config: TranslationModelConfig,
  apiKey: string | undefined,
  fileId: string,
  signal?: AbortSignal
): Promise<boolean> {
  if (!supportsFileApi(config)) {
    throw new ModelRequestError('文件删除仅支持 OpenAI Responses 协议或 DeepSeek Files API 兼容端点', 400);
  }
  if (!fileId) throw new ModelRequestError('缺少要删除的 fileId', 400);
  const endpoint = modelFileUrl(config.baseUrl, fileId, config.apiType);
  try {
    assertEndpointTransport(endpoint, '模型文件地址');
    assertPlainEndpointUrl(new URL(endpoint), '模型文件地址');
  } catch (error) {
    throw new ModelRequestError(error instanceof Error ? error.message : '模型文件地址不正确', 400);
  }
  const timeout = AbortSignal.timeout(Math.max(5_000, config.timeoutMs));
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const response = await fetch(endpoint, {
    method: 'DELETE',
    headers: fileUploadAuthHeaders(config, apiKey),
    signal: combined
  });
  if (!response.ok) {
    const raw = await response.text();
    let detail = '';
    try {
      const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      detail = errorDetail(parsed);
    } catch {
      detail = '';
    }
    throw new ModelRequestError(
      `删除模型文件返回 HTTP ${response.status}${detail ? `：${detail.slice(0, 300)}` : ''}`,
      response.status
    );
  }
  return true;
}

export async function requestChatCompletion(
  config: TranslationModelConfig,
  apiKey: string | undefined,
  messages: ChatCompletionMessage[],
  signal?: AbortSignal,
  options: ChatRequestOptions = {}
): Promise<{ text: string; latencyMs: number; endpoint: string; usage?: ModelUsage }> {
  if (!config.baseUrl) throw new ModelRequestError('尚未配置模型地址');
  if (!config.model) throw new ModelRequestError('尚未配置模型名称');
  const apiType: ModelApiType =
    config.apiType === 'anthropic'
      ? 'anthropic'
      : config.apiType === 'openai-responses'
        ? 'openai-responses'
        : 'openai';
  assertNoFilePartsForUnsupportedProtocol(messages, apiType, config.baseUrl);
  const endpoint = chatCompletionsUrl(config.baseUrl, apiType);
  // OpenAI 兼容路径只在显式传入时写输出预算；Anthropic 协议必须带（默认 4096）。
  const maxTokens = resolveMaxTokens(options.maxTokens);
  const includeMaxTokens = apiType === 'anthropic' || options.maxTokens !== undefined;
  // MiMo 的 OpenAI 兼容文档用 max_completion_tokens；仅当显式传入预算时切换，
  // 其它 OpenAI 兼容端点（DeepSeek 等）继续用 max_tokens。Anthropic 路径仍用 max_tokens。
  const openAiMaxTokensField =
    isMiMoEndpoint(config.baseUrl) && options.maxTokens !== undefined ? 'max_completion_tokens' : 'max_tokens';
  try {
    assertEndpointTransport(endpoint, '模型地址');
    assertPlainEndpointUrl(new URL(endpoint), '模型地址');
  } catch (error) {
    throw new ModelRequestError(error instanceof Error ? error.message : '模型地址不正确');
  }
  const startedAt = Date.now();
  const body = JSON.stringify(
    apiType === 'anthropic'
      ? anthropicBody(config, messages, maxTokens, options)
      : apiType === 'openai-responses'
        ? responsesBody(config, messages, maxTokens, includeMaxTokens, options)
        : {
          model: config.model,
          ...(isDeepSeekEndpoint(config.baseUrl) ? { safety_check: { level: 'high' } } : {}),
          ...thinkingDisabledBody(config, options),
          ...(includeMaxTokens ? { [openAiMaxTokensField]: maxTokens } : {}),
          ...(options.jsonObject && supportsJsonObject(config.baseUrl, config.model)
            ? { response_format: { type: 'json_object' } }
            : {}),
          messages,
          temperature: config.temperature,
          stream: false
        }
  );
  const headers = requestHeaders(config, apiKey);
  if (apiType === 'anthropic' && hasAnthropicFileSource(messages)) {
    headers['anthropic-beta'] = 'files-api-2025-04-14';
  }
  let response: Response | undefined;
  let retryIndex = 0;
  for (;;) {
    // 每次尝试都用新的超时信号：重试不能沿用已经过去的时间预算。
    const timeout = AbortSignal.timeout(Math.max(5_000, config.timeoutMs));
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers,
        body,
        signal: combined
      });
    } catch (error) {
      if (signal?.aborted) throw new ModelRequestError('请求已停止');
      const name = error instanceof Error ? error.name : '';
      const timedOut = name === 'TimeoutError' || name === 'AbortError';
      // 超时已经等满预算，再叠加退避没有意义；连接类网络错误值得再试。
      if (!timedOut && retryIndex < MODEL_RETRY_DELAYS_MS.length) {
        await waitMs(MODEL_RETRY_DELAYS_MS[retryIndex]!);
        retryIndex += 1;
        continue;
      }
      if (timedOut) {
        throw new ModelRequestError(
          `模型请求超时（${Math.round(config.timeoutMs / 1000)} 秒没有响应）`
        );
      }
      throw new ModelRequestError(
        `请求模型失败：${error instanceof Error ? error.message : String(error)}`
      );
    }
    // 限流 / 服务端临时错误：退避后重试；配置类错误（4xx）保持原样立即抛出。
    if (!response.ok && isRetryableStatus(response.status) && retryIndex < MODEL_RETRY_DELAYS_MS.length) {
      await waitMs(MODEL_RETRY_DELAYS_MS[retryIndex]!);
      retryIndex += 1;
      continue;
    }
    break;
  }
  if (!response) throw new ModelRequestError('请求模型失败：没有拿到响应');
  const raw = await response.text();
  let payload: Record<string, unknown> = {};
  try {
    payload = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
  } catch {
    if (!response.ok) {
      throw new ModelRequestError(`模型返回 HTTP ${response.status}`, response.status);
    }
    throw new ModelRequestError('模型返回的不是 JSON（可能不是兼容端点）');
  }
  if (!response.ok) {
    const detail = errorDetail(payload);
    throw new ModelRequestError(
      `模型返回 HTTP ${response.status}${detail ? `：${detail.slice(0, 300)}` : ''}`,
      response.status
    );
  }
  let responsesFinish: unknown;
  if (apiType === 'openai-responses') {
    const rp = payload as unknown as ResponsesResponse;
    if (rp.error) {
      const message = typeof rp.error.message === 'string' ? rp.error.message : '未知错误';
      throw new ModelRequestError(`模型返回错误：${message.slice(0, 300)}`, 400);
    }
    if (rp.status === 'failed') {
      throw new ModelRequestError('模型响应状态为 failed（未返回可用文本）');
    }
    responsesFinish = rp.incomplete_details?.reason ?? rp.status;
  } else if (apiType === 'anthropic') {
    // 服务商内容安全审核拒答：常见于开启 safety_check 后的输出审核。
    if ((payload as AnthropicResponse).stop_reason === 'refusal') {
      throw new ModelRequestError('模型服务商内容安全审核拒绝了本次生成（refusal）');
    }
  } else if ((payload as OpenAiResponse).choices?.[0]?.finish_reason === 'content_filter') {
    throw new ModelRequestError('模型服务商内容安全审核拒绝了本次生成（content_filter）');
  }
  if (
    apiType === 'openai' &&
    typeof (payload as OpenAiResponse).choices?.[0]?.message?.refusal === 'string' &&
    String((payload as OpenAiResponse).choices?.[0]?.message?.refusal).trim()
  ) {
    throw new ModelRequestError('模型服务商内容安全审核拒绝了本次生成（refusal）');
  }
  const text = (
    apiType === 'anthropic'
      ? extractAnthropicContent(payload as AnthropicResponse)
      : apiType === 'openai-responses'
        ? extractResponsesContent(payload)
        : extractOpenAiContent(payload as OpenAiResponse)
  ).trim();
  if (!text) {
    // 文本为空时，结束原因比笼统的“空内容”更能说明问题（MiMo 资源不足 / 生成被中断）。
    const finishReason =
      apiType === 'anthropic'
        ? (payload as AnthropicResponse).stop_reason
        : apiType === 'openai-responses'
          ? responsesFinish
          : (payload as OpenAiResponse).choices?.[0]?.finish_reason;
    if (apiType === 'openai-responses' && finishReason === 'max_output_tokens') {
      throw new ModelRequestError('模型输出达到 max_output_tokens 上限而截断，没有返回完整文本');
    }
    if (apiType === 'openai-responses' && finishReason === 'content_filter') {
      throw new ModelRequestError('模型服务商内容安全审核拒绝了本次生成（content_filter）');
    }
    throw new ModelRequestError(emptyContentError(finishReason) ?? '模型返回了空内容');
  }
  // 回读服务商 usage（含缓存命中与推理 token）：不改变回答内容，只写本地内存记账，
  // 供诊断包/后续预算校准使用；协议差异在 openAiUsage/anthropicUsage 里归一化。
  const usage =
    apiType === 'anthropic'
      ? anthropicUsage(payload)
      : apiType === 'openai-responses'
        ? responsesUsage(payload)
        : openAiUsage(payload);
  const latencyMs = Date.now() - startedAt;
  if (usage) recordModelUsage({ task: options.task ?? 'model.call', latencyMs, usage });
  return { text, latencyMs, endpoint, ...(usage ? { usage } : {}) };
}
