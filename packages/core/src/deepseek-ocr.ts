/**
 * DeepSeek OCR（`POST https://api.deepseek.com/v1/tools/ocr`）的共享客户端。
 *
 * 两种用法共用同一条请求/清洗/错误映射链路：
 * - **单页/选区**（`callDeepSeekOcr`）：上传渲染好的单页 PNG（官方接受图片）；
 * - **整本/多页文件级**（`callDeepSeekOcrFile`）：上传按页范围抽出的 PDF 分片（保留原文本层），
 *   一次拿回 `pages[].text`，由 `deepseek-ocr-file.ts` 按分片内页序映射回原始页码。
 *
 * 复用「设置 → 模型服务」里已配置的 DeepSeek 服务商 API Key，不新增密钥输入；
 * 只接受 Base URL 指向 deepseek.com 的服务商（`isDeepSeekEndpoint`），避免把页面内容
 * 发到不相干的服务商。
 *
 * 关键取舍：
 * - 返回 `pages[].text` 带 `<|ref|>`/`<|box|>` 标记与 `[[x1,y1,x2,y2]]`（0–1000）坐标，
 *   落库前必须剥掉，否则会污染检索、引用与页文字；这里集中清洗。
 * - 失败不静默：HTTP 状态、服务端 `error` 文本与网络/超时原因都转成中文错误抛给调用方，
 *   再由调用方写进现有错误日志并返回给界面；HTTP status / 可重试分类保留在错误对象上，
 *   供文件级分片识别决定「拆小重试」。
 */
import type { ModelProviderRecord } from '@studianda/shared';
import { isDeepSeekEndpoint } from './model-client.js';
import { PROVIDERS_SETTINGS_KEY, parseProviders, providerApiKey } from './model-providers.js';
import type { SecretStore } from './secrets.js';
import type { Store } from './store.js';

/** DeepSeek OCR 接口路径（与模型服务商 Base URL 的 origin 拼接）。 */
export const DEEPSEEK_OCR_PATH = '/v1/tools/ocr';
/** 单页图像请求超时：单页远低于官方单请求总时长上限。 */
export const DEEPSEEK_OCR_TIMEOUT_MS = 120_000;
/** 文件级分片请求超时：官方单请求总时长上限 180 秒，留一点余量以优先拿到官方 504/错误。 */
export const DEEPSEEK_OCR_FILE_TIMEOUT_MS = 190_000;
/** 只做纯文字识别：不接 rich_layout_recognition（返回结构更复杂，且拿不到裁图）。 */
export type DeepSeekOcrPurpose = 'text_recognition' | 'rich_layout_recognition';

export interface DeepSeekOcrProvider {
  providerId: string;
  providerName: string;
  baseUrl: string;
  apiKey: string;
  /** 实际请求地址，例如 https://api.deepseek.com/v1/tools/ocr。 */
  endpoint: string;
  authType: 'api_key' | 'plan';
}

export interface DeepSeekOcrResult {
  /** 已剥掉 `<|ref|>`/`<|box|>` 标记与 0–1000 坐标的逐行文字。 */
  text: string;
  /** 官方返回的 finish_reason；`length` 表示该页输出被截断。 */
  finishReason: string;
}

/** 文件级识别返回的一页文字（index 是该分片内的页序，0 起）。 */
export interface DeepSeekOcrPageText {
  index: number;
  text: string;
  finishReason: string;
}

export interface DeepSeekOcrFileResult {
  pages: DeepSeekOcrPageText[];
}

/** 注入点：测试可替换 fetch（不真的联网），生产默认用全局 fetch（Node 内置）。 */
export type DeepSeekOcrFetch = (url: string, init: RequestInit) => Promise<Response>;

function endpointOf(baseUrl: string): string | null {
  try {
    const origin = new URL(baseUrl).origin;
    return origin && origin !== 'null' ? origin + DEEPSEEK_OCR_PATH : null;
  } catch {
    return null;
  }
}

/**
 * 找到可用于 DeepSeek OCR 的服务商：Base URL 指向 deepseek.com、且本机已保存 API Key。
 * 优先 id = deepseek 的服务商（用户按官方模板添加的那条），其次其它 deepseek.com 端点。
 * 找不到返回 null；调用方负责给出可操作的错误提示。
 */
export function findDeepSeekOcrProvider(
  store: Store,
  secrets: SecretStore
): DeepSeekOcrProvider | null {
  const providers = parseProviders(store.getSettings()[PROVIDERS_SETTINGS_KEY]);
  const candidates = providers
    .filter((provider: ModelProviderRecord) => isDeepSeekEndpoint(provider.base_url))
    .sort(
      (left: ModelProviderRecord, right: ModelProviderRecord) =>
        Number(right.id === 'deepseek') - Number(left.id === 'deepseek')
    );
  for (const provider of candidates) {
    const apiKey = providerApiKey(secrets, provider.id);
    if (!apiKey) continue;
    const endpoint = endpointOf(provider.base_url);
    if (!endpoint) continue;
    return {
      providerId: provider.id,
      providerName: provider.name,
      baseUrl: provider.base_url,
      apiKey,
      endpoint,
      authType: provider.auth_type
    };
  }
  return null;
}

/** 缺少 DeepSeek API Key 时的统一提示（整页/选区/整本共用，不误导用户去另填密钥）。 */
export function deepSeekOcrMissingKeyMessage(): string {
  return [
    'DeepSeek OCR 需要 DeepSeek API Key：请先到「设置 → 模型服务」添加 DeepSeek 服务商',
    '（Base URL 指向 api.deepseek.com）并填写 API Key。DeepSeek OCR 复用该密钥，不需要另外填写。'
  ].join('');
}

/** 官方 OCR 输出里的控制标记（`<|ref|>`、`<|/ref|>`、`<|box|>`…；文档也出现全角竖线写法）。 */
const OCR_MARKER_PATTERN = /<[|｜][^<>\n]*?[|｜]>/g;
/** 标记后残留的 0–1000 归一化坐标 `[[x1,y1,x2,y2]]`（四位整数才按坐标处理）。 */
const OCR_BOX_COORDINATE_PATTERN = /\[\[\s*\d{1,4}(?:\s*,\s*\d{1,4}){3}\s*\]\]/g;

/**
 * 把 DeepSeek OCR 的模型原始输出清洗成可落库的正文：
 * - 删除 `<|ref|>` / `<|box|>` 一类控制标记（含全角竖线写法）；
 * - 删除标记后残留的 `[[x1,y1,x2,y2]]` 坐标（只匹配 4 个 0–1000 整数的形态，
 *   普通 `[[1,2]]` 引用不会被误删）；
 * - 去掉行尾空白与多余空行，保留段落换行。
 *
 * 纯函数，便于单测覆盖各种脏输出。
 */
export function stripDeepSeekOcrMarkers(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(OCR_MARKER_PATTERN, '')
    .replace(OCR_BOX_COORDINATE_PATTERN, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .trim();
}

/** 从错误响应体里取可读 message（DeepSeek 可能返回 `{error:{message}}`、`{error:'...'}`）。 */
function responseErrorDetail(raw: string): string {
  const text = raw.trim();
  if (!text) return '';
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    const error = parsed['error'];
    if (typeof error === 'string' && error.trim()) return error.trim().slice(0, 300);
    if (error && typeof error === 'object') {
      const message = (error as Record<string, unknown>)['message'];
      if (typeof message === 'string' && message.trim()) return message.trim().slice(0, 300);
    }
    for (const key of ['message', 'msg', 'detail']) {
      const value = parsed[key];
      if (typeof value === 'string' && value.trim()) return value.trim().slice(0, 300);
    }
  } catch {
    // 不是 JSON：按原文截断
  }
  return text.replace(/\s+/g, ' ').slice(0, 300);
}

/** HTTP 非 2xx：带状态码、服务端 message 与可操作提示（不猜测、不吞信息）。 */
export function deepSeekOcrHttpErrorMessage(status: number, detail: string): string {
  const hint =
    status === 401 || status === 403
      ? '（DeepSeek API Key 无效或没有权限：请到「设置 → 模型服务」检查）'
      : status === 402
        ? '（DeepSeek 账户余额不足：请到 DeepSeek 控制台充值后重试）'
        : status === 413
          ? '（上传内容过大：整页图像或 PDF 分片超出限制，请稍后由分片机制自动拆小重试）'
          : status === 429
            ? '（DeepSeek OCR 并发数已达上限：请稍后重试）'
            : status === 504
              ? '（DeepSeek OCR 超时：可稍后重试或改用其它识别方式）'
              : status >= 500
                ? '（DeepSeek 服务端错误：可稍后重试）'
                : '';
  return `DeepSeek OCR 识别失败：HTTP ${status}${detail ? `：${detail}` : ''}${hint}`;
}

/** 错误对象上的分类标记：HTTP status 与网络/超时 code（供文件级分片决定拆小重试）。 */
export interface DeepSeekOcrErrorInfo {
  status?: number;
  code?: 'DEEPSEEK_OCR_NETWORK' | 'DEEPSEEK_OCR_TIMEOUT';
}

function taggedError(message: string, info: DeepSeekOcrErrorInfo = {}): Error {
  const error = new Error(message);
  Object.assign(error as Error & DeepSeekOcrErrorInfo, info);
  return error;
}

function httpError(message: string, status: number): Error {
  return taggedError(message, { status });
}

/**
 * 可重试错误：文件级分片可以「拆小重试一次」的错误类别。
 * 4xx 里只有 408/409/413/425/429 属于可能随体积/时机改善的；401/402/403/400 等
 * 是鉴权/余额/请求格式问题，拆小无意义，直接按失败回报。
 */
export function isDeepSeekOcrRetryableError(error: unknown): boolean {
  const record = (error ?? {}) as DeepSeekOcrErrorInfo;
  if (typeof record.status === 'number') {
    const status = record.status;
    return status === 408 || status === 409 || status === 413 || status === 425 || status === 429 || status >= 500;
  }
  return record.code === 'DEEPSEEK_OCR_NETWORK' || record.code === 'DEEPSEEK_OCR_TIMEOUT';
}

interface UploadFile {
  bytes: Uint8Array;
  fileName: string;
  mimeType: string;
}

interface RequestOcrPagesInput {
  store: Store;
  secrets: SecretStore;
  file: UploadFile;
  purpose: DeepSeekOcrPurpose;
  signal?: AbortSignal;
  fetchImpl?: DeepSeekOcrFetch;
  timeoutMs: number;
}

/** 发一次 multipart 请求，返回服务端 `pages` 原始条目（未清洗）。 */
async function requestOcrPages(input: RequestOcrPagesInput): Promise<Array<Record<string, unknown>>> {
  const provider = findDeepSeekOcrProvider(input.store, input.secrets);
  if (!provider) throw new Error(deepSeekOcrMissingKeyMessage());
  if (input.signal?.aborted) {
    throw Object.assign(new Error('DeepSeek OCR 已取消'), { name: 'AbortError' });
  }
  const bytes = new Uint8Array(input.file.bytes);
  const form = new FormData();
  form.append('purpose', input.purpose);
  form.append('file', new Blob([bytes], { type: input.file.mimeType }), input.file.fileName);
  const headers: Record<string, string> =
    provider.authType === 'plan'
      ? { 'api-key': provider.apiKey }
      : { authorization: 'Bearer ' + provider.apiKey };
  const timeoutMs = Math.max(1_000, input.timeoutMs);
  const controller = new AbortController();
  const onAbort = (): void => controller.abort();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  input.signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const fetchImpl = input.fetchImpl ?? ((url, init) => globalThis.fetch(url, init));
    let response: Response;
    try {
      response = await fetchImpl(provider.endpoint, {
        method: 'POST',
        headers,
        body: form,
        signal: controller.signal
      });
    } catch (error) {
      // 调用方取消：交给上层转成取消语义，不包装成网络失败。
      if (input.signal?.aborted) throw error;
      if (controller.signal.aborted) {
        throw taggedError(
          `DeepSeek OCR 请求超时（${Math.round(timeoutMs / 1000)} 秒没有响应）：` +
            '可稍后重试，或改用其它识别方式。',
          { code: 'DEEPSEEK_OCR_TIMEOUT' }
        );
      }
      throw taggedError(
        'DeepSeek OCR 网络请求失败：' +
          (error instanceof Error ? error.message : String(error)) +
          '。请检查网络后重试；若持续失败可改用其它识别方式。',
        { code: 'DEEPSEEK_OCR_NETWORK' }
      );
    }
    const raw = await response.text();
    if (!response.ok) {
      throw httpError(
        deepSeekOcrHttpErrorMessage(response.status, responseErrorDetail(raw)),
        response.status
      );
    }
    let body: unknown;
    try {
      body = JSON.parse(raw) as unknown;
    } catch {
      throw new Error(
        `DeepSeek OCR 返回的不是 JSON（HTTP ${response.status}）：` +
          (responseErrorDetail(raw) || '空响应')
      );
    }
    const record = (body ?? {}) as Record<string, unknown>;
    if (record['error']) {
      throw new Error('DeepSeek OCR 识别失败：' + (responseErrorDetail(raw) || '服务端返回 error'));
    }
    const pages = record['pages'];
    if (!Array.isArray(pages) || pages.length === 0) {
      throw new Error(
        'DeepSeek OCR 返回的 JSON 中没有 pages 数组（可能是接口变更或网关错误页）：' +
          (responseErrorDetail(raw) || '空响应')
      );
    }
    return pages.map((item) => (item ?? {}) as Record<string, unknown>);
  } finally {
    clearTimeout(timer);
    input.signal?.removeEventListener('abort', onAbort);
  }
}

export interface CallDeepSeekOcrInput {
  store: Store;
  secrets: SecretStore;
  /** 页面渲染图或选区裁图（PNG）。 */
  png: Uint8Array;
  purpose?: DeepSeekOcrPurpose;
  /** 取消信号（整本 OCR 停止/区域识别取消）：中止后抛出 AbortError，由调用方转成取消语义。 */
  signal?: AbortSignal;
  /** 测试注入；默认全局 fetch。 */
  fetchImpl?: DeepSeekOcrFetch;
  timeoutMs?: number;
}

/**
 * 单页图像 / 选区裁图识别：上传 PNG，只取第一页文字。
 *
 * 错误语义：
 * - 未配置 DeepSeek 服务商/Key：中文提示，指向「模型服务」；
 * - 网络失败 / 超时：中文可操作提示，不静默成功；
 * - HTTP 非 2xx / 响应里显式 error / 不是 JSON / 没有 pages：抛出带原因的 `Error`；
 * - 调用方取消（signal aborted）：原样抛 AbortError，由调用方按取消处理，不写错误日志。
 */
export async function callDeepSeekOcr(input: CallDeepSeekOcrInput): Promise<DeepSeekOcrResult> {
  const pages = await requestOcrPages({
    store: input.store,
    secrets: input.secrets,
    file: { bytes: input.png, fileName: 'page.png', mimeType: 'image/png' },
    purpose: input.purpose ?? 'text_recognition',
    signal: input.signal,
    fetchImpl: input.fetchImpl,
    timeoutMs: input.timeoutMs ?? DEEPSEEK_OCR_TIMEOUT_MS
  });
  const first = pages[0] ?? {};
  const text = typeof first['text'] === 'string' ? first['text'] : '';
  const finishReason = typeof first['finish_reason'] === 'string' ? first['finish_reason'] : '';
  return { text: stripDeepSeekOcrMarkers(text), finishReason };
}

export interface CallDeepSeekOcrFileInput {
  store: Store;
  secrets: SecretStore;
  /** 按页范围抽出的 PDF 分片（保留原文本层）。 */
  pdf: Uint8Array;
  fileName?: string;
  purpose?: DeepSeekOcrPurpose;
  signal?: AbortSignal;
  fetchImpl?: DeepSeekOcrFetch;
  timeoutMs?: number;
}

/**
 * 文件级识别：上传 PDF 分片，按分片内页序返回**每页**清洗后的文字。
 * 只由整本/多页文件级流程调用；单页与选区仍走 `callDeepSeekOcr`（图像）。
 */
export async function callDeepSeekOcrFile(
  input: CallDeepSeekOcrFileInput
): Promise<DeepSeekOcrFileResult> {
  const rawPages = await requestOcrPages({
    store: input.store,
    secrets: input.secrets,
    file: {
      bytes: input.pdf,
      fileName: input.fileName ?? 'pages.pdf',
      mimeType: 'application/pdf'
    },
    purpose: input.purpose ?? 'text_recognition',
    signal: input.signal,
    fetchImpl: input.fetchImpl,
    timeoutMs: input.timeoutMs ?? DEEPSEEK_OCR_FILE_TIMEOUT_MS
  });
  return {
    pages: rawPages.map((page, position) => {
      // 服务端每页带 index（分片内 0 起页序）；正常按页序返回时与数组位置一致，
      // 但跳过/缺页时以服务端 index 为准，避免按位置映射错页。缺失或非法时回退位置。
      const rawIndex = page['index'];
      const index =
        typeof rawIndex === 'number' && Number.isInteger(rawIndex) && rawIndex >= 0
          ? rawIndex
          : position;
      return {
        index,
        text: stripDeepSeekOcrMarkers(typeof page['text'] === 'string' ? page['text'] : ''),
        finishReason: typeof page['finish_reason'] === 'string' ? page['finish_reason'] : ''
      };
    })
  };
}
