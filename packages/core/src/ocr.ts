import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { createWorker } from 'tesseract.js';
import type { OcrLine, OcrPageResult } from '@studianda/shared';
import type { Store } from './store.js';
import { OCR_LANGUAGE_MIN_BYTES, selectedOcrLanguages } from './ocr-languages.js';
import { reflowLines } from './structure.js';
import { unzipSync, strFromU8 } from 'fflate';
import { PDFDocument } from 'pdf-lib';
import { appendErrorLog } from './error-log.js';
import {
  MINERU_AGENT_BASE,
  MINERU_ONLINE_BASE,
  getParsingConfig,
  parsingConfigForUse
} from './parsing-config.js';
import {
  callDeepSeekOcr,
  deepSeekOcrMissingKeyMessage,
  findDeepSeekOcrProvider
} from './deepseek-ocr.js';
import { requestChatCompletion } from './model-client.js';
import { resolveTaskModel } from './model-providers.js';
import { isLocalOrLanHost } from './net-policy.js';
import { findMineruMiddleJson, parseMineruMiddleJson } from './mineru-layout.js';
import { pdfDocumentOptions } from './pdf-layout.js';
import type { SecretStore } from './secrets.js';
import {
  cropRegionOffMainThread,
  ocrWorkerConcurrency,
  OcrCancelledError,
  renderPageOffMainThread,
  type RenderTaskOptions
} from './ocr-worker.js';

interface RenderedPage {
  png: Buffer;
  width: number;
  height: number;
}

/** 渲染用途：页面图/缩略图、整页 OCR、区域 OCR 的上限不同。 */
export type RenderPurpose = 'page' | 'ocr' | 'region';

/**
 * 长边像素上限与最大放大倍数：
 * - `page`：`min(3.0, 3600/长边)`；
 * - `ocr`：`min(2, 2400/长边)`；
 * - `region`：`min(2, 2600/长边)`。
 * 超大页允许 scale<1（下限 0.05），避免 6000pt 页面仍按 1 倍渲染撑爆内存。
 */
export const RENDER_LIMITS: Record<RenderPurpose, { maxScale: number; maxLongEdge: number }> = {
  page: { maxScale: 3, maxLongEdge: 3600 },
  ocr: { maxScale: 2, maxLongEdge: 2400 },
  region: { maxScale: 2, maxLongEdge: 2600 }
};

/** 超大页缩小的下限：再低就识别不出内容，宁可略超像素上限也不无限缩小。 */
const MIN_RENDER_SCALE = 0.05;

export async function renderPdfPage(
  documentId: string,
  page: number,
  store: Store,
  scale = 2,
  purpose: RenderPurpose = 'page'
): Promise<RenderedPage> {
  const documentPath = store.getDocumentPath(documentId);
  if (!documentPath) throw new Error('PDF 副本不存在');
  // 必须走统一的 PDF.js 资源参数：缺少 wasmUrl 时 JBIG2/JPEG2000 扫描页会
  // 渲染成全白（Tesseract/视觉模型都识别不到）；缺少 CMap 时中文会拆字。
  const loadingTask = getDocument(
    pdfDocumentOptions(new Uint8Array(readFileSync(documentPath)))
  );
  const pdf = await loadingTask.promise;
  try {
    if (!Number.isInteger(page) || page < 1 || page > pdf.numPages) {
      throw new Error('页码超出范围');
    }
    const pdfPage = await pdf.getPage(page);
    // 按用途取上限（见 RENDER_LIMITS 注释）：长边超过上限时允许 scale<1，
    // 避免超大页按 1 倍渲染导致内存翻倍。
    const limits = RENDER_LIMITS[purpose];
    const baseViewport = pdfPage.getViewport({ scale: 1 });
    const longest = Math.max(baseViewport.width, baseViewport.height) || 1;
    // 乘 1-1e-9 让 cap 限定的边缘页在 Math.ceil 后仍不超过上限（浮点 0.4 可能得 2400.0000005）。
    const edgeScale = (limits.maxLongEdge / longest) * (1 - 1e-9);
    const effectiveScale = Math.max(
      MIN_RENDER_SCALE,
      Math.min(scale, limits.maxScale, edgeScale)
    );
    const viewport = pdfPage.getViewport({ scale: effectiveScale });
    const width = Math.max(1, Math.ceil(viewport.width));
    const height = Math.max(1, Math.ceil(viewport.height));
    const canvas = createCanvas(width, height);
    const context = canvas.getContext('2d');
    await pdfPage.render({
      canvasContext: context as never,
      canvas: canvas as never,
      viewport
    }).promise;
    return { png: await canvas.encode('png'), width, height };
  } finally {
    await loadingTask.destroy();
  }
}

/**
 * 本机 OCR 引擎（tesseract.js）。
 *
 * 三条纪律：
 * 1. **语言数据绝不自动下载**（用户已决定）：只有用户在设置里点「下载语言包」才联网，
 *    见 `ocr-languages.ts`。这里只检查本地数据；缺失就抛中文错误引导去下载，
 *    不偷偷发外部请求。
 * 2. 语言数据缺失/加载失败绝不能让核心进程崩掉：tesseract 的 worker 在没有
 *    errorHandler 时会直接 `throw` 未捕获异常；这里必须给 errorHandler 并把 createWorker
 *    的 reject 转成中文错误，失败后清空缓存以便下次重试。
 * 3. 语言由用户设置（`parsing.ocr_langs`）决定；`STUDIANDA_OCR_LANG_PATH` 仍可指向本机
 *    已有的 tessdata 目录（高级/离线用法），但不再支持从 URL 自动下载。
 */

/**
 * 本机 OCR 语言（设置优先、`STUDIANDA_OCR_LANGS` 兜底、最后默认 eng+chi_sim）。
 * 保留此包装名是为了让调用点读起来仍然明确「这是本机 OCR 的语言」。
 */
function ocrLanguages(store: Store): string[] {
  return selectedOcrLanguages(store);
}

/**
 * 本机 OCR 语言数据目录（**不下载**）。
 *
 * 依次检查：`STUDIANDA_OCR_LANG_PATH`（本机目录）→ `<dataDir>/ocr-tessdata/langs`。
 * 选定的每个语言都必须有不少于 100,000 字节的 `<code>.traineddata`；缺任何一个就抛出中文错误，
 * 引导用户去设置里下载（或指向本机 tessdata）。返回的是 worker 读取的本地目录。
 */
export async function ensureOcrLanguageData(store: Store): Promise<string> {
  const langs = ocrLanguages(store);
  const configured = process.env.STUDIANDA_OCR_LANG_PATH?.trim();
  const hasLang = (dir: string, lang: string): boolean => {
    const target = path.join(dir, `${lang}.traineddata`);
    try {
      return existsSync(target) && statSync(target).size >= OCR_LANGUAGE_MIN_BYTES;
    } catch {
      return false;
    }
  };
  if (configured && !/^https?:\/\//i.test(configured)) {
    // 允许用户直接指向本机已有的 tessdata 目录（例如系统 Tesseract 的数据）。
    if (langs.every((lang) => hasLang(configured, lang))) return configured;
  }
  const dir = path.join(store.dataDir, 'ocr-tessdata', 'langs');
  const missing = langs.filter((lang) => !hasLang(dir, lang));
  if (missing.length > 0) {
    throw new Error(
      `本机 OCR 缺少语言数据：${missing.join('、')}；` +
        '请在「设置 → PDF 与文字识别 → 识别方式（选本机 Tesseract）→ 本机 OCR 语言包」里选择并下载语言包，' +
        '或用 STUDIANDA_OCR_LANG_PATH 指向本机 tessdata。'
    );
  }
  return dir;
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === 'string' ? message : String(error);
}

/** 失败话术只包一层：初始化阶段已经写过中文原因就直接用，避免"识别失败：初始化失败：…"。 */
function ocrFailureMessage(error: unknown, hint: string): string {
  const message = errorText(error);
  if (message.startsWith('本机 OCR 初始化失败')) return message;
  return `本机 OCR 识别失败：${message}。${hint}`;
}
type OcrEngine = Awaited<ReturnType<typeof createWorker>>;

interface OcrEngineSlot {
  engine: OcrEngine;
  busy: boolean;
}

/**
 * tesseract 实例池（每实例自带一条 worker 线程，识别 CPU 不在主线程）。
 *
 * 池大小与取图 worker 共用 `STUDIANDA_OCR_WORKERS`（默认 2，硬上限 4）：
 * 多页 OCR 时 N 页并行进入 N 个 tesseract 实例；单页请求只按需创建 1 个实例。
 * 内存实测见 ocr-worker.ts 顶部注释与报告：tesseract 核心（无语言数据）约 23 MB/实例，
 * 语言数据另计；默认 2 是在「并行收益」与「多实例内存」之间的折中。
 */
const ocrEngineSlots: OcrEngineSlot[] = [];
const ocrEngineWakers = new Set<() => void>();
let ocrEngineCreating = 0;

function wakeOcrEngineWaiters(): void {
  const wakers = [...ocrEngineWakers];
  ocrEngineWakers.clear();
  for (const wake of wakers) wake();
}

/** 等一个空闲槽：被唤醒后重新竞争（唤醒只是让循环再看一眼状态）。 */
function waitForOcrEngine(signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = (): void => {
      ocrEngineWakers.delete(wake);
      signal?.removeEventListener('abort', onAbort);
    };
    const wake = (): void => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };
    const onAbort = (): void => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new OcrCancelledError());
    };
    ocrEngineWakers.add(wake);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** 建实例：语言数据先在主线程准备好，worker 只读本地文件（worker 内网络在真实环境不可靠）。 */
async function createOcrEngine(store: Store): Promise<OcrEngine> {
  const langPath = await ensureOcrLanguageData(store);
  const languages = ocrLanguages(store).join('+');
  try {
    return await createWorker(languages, 1, {
      cachePath: path.join(store.dataDir, 'ocr-tessdata'),
      langPath,
      gzip: false,
      // 没有它时 tesseract 在 worker 加载失败时 throw 未捕获异常，整个核心进程退出。
      errorHandler: () => {
        // 具体原因由 createWorker 的 reject 返回；这里只负责阻止未捕获异常。
      }
    });
  } catch (error) {
    // 失败不缓存坏实例：下次识别可以重试（换语言数据后能恢复）。
    throw new Error(
      ocrFailureMessage(error, '可改用云端识别，或检查语言数据（STUDIANDA_OCR_LANG_PATH）。')
    );
  }
}

async function acquireOcrEngine(store: Store, signal?: AbortSignal): Promise<OcrEngineSlot> {
  for (;;) {
    if (signal?.aborted) throw new OcrCancelledError();
    const free = ocrEngineSlots.find((slot) => !slot.busy);
    if (free) {
      free.busy = true;
      return free;
    }
    if (ocrEngineSlots.length + ocrEngineCreating < ocrWorkerConcurrency()) {
      ocrEngineCreating += 1;
      try {
        const engine = await createOcrEngine(store);
        const slot: OcrEngineSlot = { engine, busy: true };
        ocrEngineSlots.push(slot);
        if (signal?.aborted) {
          await disposeOcrEngine(slot);
          throw new OcrCancelledError();
        }
        return slot;
      } finally {
        ocrEngineCreating -= 1;
        wakeOcrEngineWaiters();
      }
    }
    await waitForOcrEngine(signal);
  }
}

function releaseOcrEngine(slot: OcrEngineSlot): void {
  slot.busy = false;
  wakeOcrEngineWaiters();
}

/** 取消或引擎出错后销毁实例：terminate 会强制结束 tesseract 的 worker 线程，不留后台线程。 */
async function disposeOcrEngine(slot: OcrEngineSlot): Promise<void> {
  const index = ocrEngineSlots.indexOf(slot);
  if (index >= 0) ocrEngineSlots.splice(index, 1);
  wakeOcrEngineWaiters();
  try {
    await slot.engine.terminate();
  } catch {
    // 实例可能已崩溃；terminate 失败不影响后续重建。
  }
}

/** 取消信号与识别 promise 的竞速：取消时立刻返回，不等 tesseract 把这一页跑完。 */
function withAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(new OcrCancelledError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(new OcrCancelledError());
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    );
  });
}

/** 用池里的实例识别已渲染好的 PNG；失败/取消都销毁实例，下次重建。 */
async function recognizePngLocal(
  store: Store,
  png: Buffer,
  signal?: AbortSignal
): Promise<Awaited<ReturnType<OcrEngine['recognize']>>> {
  const slot = await acquireOcrEngine(store, signal);
  try {
    const result = await withAbort(
      slot.engine.recognize(png, {}, { blocks: true }) as Promise<
        Awaited<ReturnType<OcrEngine['recognize']>>
      >,
      signal
    );
    releaseOcrEngine(slot);
    return result;
  } catch (error) {
    await disposeOcrEngine(slot);
    throw error;
  }
}

/**
 * 供聊天附件 OCR 使用：直接识别一张已渲染的图片，不需要文献库 documentId。
 * 语言数据必须已就绪（调用方先 ensureOcrLanguageData，缺包时给用户可操作的提示）。
 */
export async function recognizeAttachmentImage(
  store: Store,
  png: Buffer,
  signal?: AbortSignal
): Promise<{ text: string; engine: string }> {
  const result = await recognizePngLocal(store, png, signal);
  const data = (result as { data?: { text?: unknown } }).data;
  const text = typeof data?.text === 'string' ? data.text : '';
  return { text, engine: `tesseract.js:${ocrLanguages(store).join('+')}` };
}

/** 测试/诊断用：tesseract 实例池状态。 */
export function ocrEnginePoolStats(): { instances: number; busy: number; creating: number } {
  return {
    instances: ocrEngineSlots.length,
    busy: ocrEngineSlots.filter((slot) => slot.busy).length,
    creating: ocrEngineCreating
  };
}

/** 关闭 tesseract 实例池（测试收尾/应用退出）。 */
export async function shutdownOcrEnginePool(): Promise<void> {
  const idle = ocrEngineSlots.splice(0, ocrEngineSlots.length);
  wakeOcrEngineWaiters();
  await Promise.all(
    idle.map(async (slot) => {
      try {
        await slot.engine.terminate();
      } catch {
        // 已退出/崩溃的实例忽略。
      }
    })
  );
}
function normalizeTesseractPage(
  store: Store,
  documentId: string,
  page: number,
  result: Awaited<ReturnType<OcrEngine['recognize']>>,
  image: { width: number; height: number }
): { text: string; lines: OcrLine[]; visibleLines: OcrLine[]; fullText: string } {
  const lines: OcrLine[] = [];
  for (const block of result.data.blocks ?? []) {
    for (const paragraph of block.paragraphs ?? []) {
      for (const line of paragraph.lines ?? []) {
        const box = line.bbox;
        const bbox: [number, number, number, number] = [
          Math.max(0, Math.min(1, box.x0 / image.width)),
          Math.max(0, Math.min(1, box.y0 / image.height)),
          Math.max(0, Math.min(1, box.x1 / image.width)),
          Math.max(0, Math.min(1, box.y1 / image.height))
        ];
        const words = (line.words ?? [])
          .map((word) => {
            const wordBox = word.bbox;
            return {
              text: word.text.trim(),
              bbox: [
                Math.max(0, Math.min(1, wordBox.x0 / image.width)),
                Math.max(0, Math.min(1, wordBox.y0 / image.height)),
                Math.max(0, Math.min(1, wordBox.x1 / image.width)),
                Math.max(0, Math.min(1, wordBox.y1 / image.height))
              ] as [number, number, number, number]
            };
          })
          .filter((word) => word.text.length > 0);
        lines.push({
          text: line.text.trim(),
          confidence: Math.max(0, Math.min(1, line.confidence / 100)),
          bbox,
          ...(words.length > 0 ? { words } : {})
        });
      }
    }
  }
  const masks = store
    .listPageMasks(documentId)
    .filter((mask) => mask.page === 0 || mask.page === page);
  const visibleLines =
    masks.length === 0
      ? lines
      : lines.filter((line) => {
          const [x0, y0, x1, y1] = line.bbox;
          return !masks.some(
            (mask) => x0 < mask.x1 && x1 > mask.x0 && y0 < mask.y1 && y1 > mask.y0
          );
        });
  const text =
    visibleLines.map((line) => line.text).filter(Boolean).join('\n') ||
    (masks.length === 0 ? result.data.text.trim() : '');
  // 落库的是**未裁剪**的整页行与文本；读取时再按当前遮罩过滤（可逆）。
  // 如果把裁过的文本写进 page_edits，删除遮罩规则后页眉/页脚就再也回不来了。
  const fullText =
    lines.map((line) => line.text).filter(Boolean).join('\n') || result.data.text.trim();
  return { text, lines, visibleLines, fullText };
}

/**
 * 本机 Tesseract 整页识别：取图（渲染 + PNG 编码）在 worker 线程，识别在 tesseract 自己的
 * worker 线程（N 个实例池），主线程只做后处理（行框归一化，实测 ~0.5 ms/页）与落库。
 *
 * `storeMode='boxes'`：只把行框存成**补充定位行框**（不动正文/来源），用于给
 * 只有整页文字、没有坐标的扫描页补定位；OCR 文字本身不写进 page_edits。
 */
async function recognizeLocalPage(
  store: Store,
  documentId: string,
  page: number,
  scale: number,
  options?: RenderTaskOptions,
  storeMode: 'text' | 'boxes' = 'text'
): Promise<OcrPageResult> {
  const documentPath = store.getDocumentPath(documentId);
  if (!documentPath) throw new Error('PDF 副本不存在');
  // 语言数据缺失要尽早报（与旧行为同一句中文提示），不要先白渲染一页。
  await ensureOcrLanguageData(store);
  const languages = ocrLanguages(store).join('+');
  const rendered = await renderPageOffMainThread(
    {
      pdfPath: documentPath,
      page,
      scale,
      maxScale: RENDER_LIMITS.ocr.maxScale,
      maxLongEdge: RENDER_LIMITS.ocr.maxLongEdge,
      minScale: MIN_RENDER_SCALE
    },
    options
  );
  let result: Awaited<ReturnType<OcrEngine['recognize']>>;
  try {
    result = await recognizePngLocal(store, rendered.png, options?.signal);
  } catch (error) {
    // 取消是正常收尾，不包装成「识别失败」；实例已在 recognizePngLocal 里销毁。
    if (error instanceof OcrCancelledError) throw error;
    throw new Error(ocrFailureMessage(error, '请检查语言数据（STUDIANDA_OCR_LANG_PATH）。'));
  }
  const normalized = normalizeTesseractPage(store, documentId, page, result, rendered);
  if (storeMode === 'boxes') {
    // 只补定位行框：正文仍以原有整页文字（例如外部解析结果）为准。
    store.savePageLineBoxes(documentId, page, normalized.lines);
  } else {
    store.cacheOcrPage(documentId, page, normalized.fullText, normalized.lines);
  }
  return {
    page,
    text: normalized.text,
    lines: normalized.visibleLines,
    image: { width: rendered.width, height: rendered.height },
    engine: `tesseract.js:${languages}`
  };
}
/** 把渲染后的页面图包成单页 PDF，供 MinerU 上传。 */
async function singlePagePdf(
  rendered: Awaited<ReturnType<typeof renderPdfPage>>
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const image = await pdf.embedPng(new Uint8Array(rendered.png));
  const sheet = pdf.addPage([rendered.width, rendered.height]);
  sheet.drawImage(image, { x: 0, y: 0, width: rendered.width, height: rendered.height });
  return pdf.save();
}

/** MinerU 单步请求超时（与既有 120 秒一致）。 */
const MINERU_STEP_TIMEOUT_MS = 120_000;
/** MinerU 轮询次数上限：100 次 × 3 秒 ≈ 5 分钟。 */
const MINERU_POLL_MAX_ATTEMPTS = 100;

/** MinerU 轮询间隔：测试/调试可用环境变量缩短（默认 3 秒；未设置时不能用 Number('')=0）。 */
function mineruPollIntervalMs(): number {
  const raw = (process.env.STUDIANDA_MINERU_POLL_INTERVAL_MS ?? '').trim();
  if (!raw) return 3000;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : 3000;
}

/** 从响应文本里提取可读 message（JSON msg/message/detail/error/err_msg，或原始文本片段）。 */
function errorBodyDetail(raw: string): string {
  const text = raw.trim();
  if (!text) return '';
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    for (const key of ['msg', 'message', 'detail', 'error', 'err_msg']) {
      const value = parsed[key];
      if (typeof value === 'string' && value.trim()) return value.trim().slice(0, 300);
    }
  } catch {
    // 不是 JSON：按原文截断
  }
  return text.replace(/\s+/g, ' ').slice(0, 300);
}

function isTimeoutError(error: unknown): boolean {
  const name = (error as { name?: unknown } | null)?.name;
  return name === 'TimeoutError' || name === 'AbortError';
}

/**
 * MinerU 请求统一出口：把超时/网络失败、HTTP 状态 + 返回 message 转成用户能核对、
 * 能据此处理的错误（Token 无效 / 限频 / 服务端错误 / 超时），不吞原始信息。
 */
async function mineruFetch(
  label: string,
  step: string,
  url: string,
  init: RequestInit = {}
): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(MINERU_STEP_TIMEOUT_MS) });
  } catch (error) {
    if (isTimeoutError(error)) {
      throw new Error(
        `${label}${step}超时（${MINERU_STEP_TIMEOUT_MS / 1000} 秒没有响应）：可能是网络不可达或被 MinerU 限频，请稍后重试。`
      );
    }
    throw new Error(
      `${label}${step}网络请求失败：${error instanceof Error ? error.message : String(error)}`
    );
  }
}

/** HTTP 非 2xx：带上状态码、MinerU 返回的 message 与可操作的提示。 */
async function mineruHttpError(
  label: string,
  step: string,
  response: Response
): Promise<Error> {
  let detail = '';
  try {
    detail = errorBodyDetail(await response.text());
  } catch {
    detail = '';
  }
  const status = response.status;
  const hint =
    status === 401 || status === 403
      ? '（MinerU Token 无效或没有权限：请到「设置 → 识别方式」检查 Token）'
      : status === 429
        ? '（请求被 MinerU 限频：请稍后重试）'
        : status >= 500
          ? '（MinerU 服务端错误：可稍后重试）'
          : '';
  return new Error(
    `${label}${step}失败：HTTP ${status}${detail ? `：${detail}` : ''}${hint}`
  );
}

/** 读 MinerU 的 JSON 响应；返回非 JSON（网关错误页等）时保留原文片段。 */
async function readMineruJson<T>(
  label: string,
  step: string,
  response: Response
): Promise<T> {
  const raw = await response.text();
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new Error(
      `${label}${step}返回的不是 JSON（HTTP ${response.status}）：${errorBodyDetail(raw) || '空响应'}`
    );
  }
}

/**
 * MinerU 的 code 字段：0 = 成功，缺失视为成功（老代理/测试桩可能不返回 code），
 * 其它值视为被拒绝并带上它给的 message。
 */
function mineruCodeRejected(body: { code?: unknown }): boolean {
  if (body.code === undefined || body.code === null) return false;
  return Number(body.code) !== 0;
}

/** MinerU 返回 code != 0：把 code 与它给的 message 原样带给用户。 */
function mineruRejected(
  label: string,
  step: string,
  body: { code?: unknown; msg?: unknown; message?: unknown }
): Error {
  const code = body.code ?? '';
  const message =
    typeof body.msg === 'string' && body.msg.trim()
      ? body.msg.trim().slice(0, 300)
      : typeof body.message === 'string' && body.message.trim()
        ? body.message.trim().slice(0, 300)
        : '';
  const hint = label.includes('在线')
    ? '（若与 Token/权限有关，请到「设置 → 识别方式」检查 MinerU Token）'
    : '';
  return new Error(
    `${label}${step}被拒绝：code=${String(code)}${message ? `，${message}` : ''}${hint}`
  );
}

/** MinerU 官方轻量解析：单文件上传 → 轮询 → 下载 Markdown，无需 Token。 */
async function recognizeMineruAgent(
  store: Store,
  secrets: SecretStore,
  documentId: string,
  page: number,
  rendered: Awaited<ReturnType<typeof renderPdfPage>>,
  baseUrl: string
): Promise<OcrPageResult> {
  const label = 'MinerU 轻量解析';
  const base = baseUrl.replace(/\/+$/, '');
  const created = await mineruFetch(label, '申请上传', `${base}/parse/file`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ file_name: 'page.pdf' })
  });
  if (!created.ok) throw await mineruHttpError(label, '申请上传', created);
  const createdBody = await readMineruJson<{
    code?: number;
    msg?: unknown;
    message?: unknown;
    data?: { task_id?: unknown; file_url?: unknown };
  }>(label, '申请上传', created);
  if (mineruCodeRejected(createdBody)) throw mineruRejected(label, '申请上传', createdBody);
  const taskId = createdBody.data?.task_id;
  const fileUrl = createdBody.data?.file_url;
  if (typeof taskId !== 'string' || typeof fileUrl !== 'string') {
    throw new Error(`${label}返回的上传信息不完整（缺少 task_id 或 file_url）`);
  }
  const singlePage = await singlePagePdf(rendered);
  const uploaded = await mineruFetch(label, '上传文件', fileUrl, {
    method: 'PUT',
    body: new Uint8Array(singlePage)
  });
  if (!uploaded.ok) throw await mineruHttpError(label, '上传文件', uploaded);
  let markdownUrl = '';
  let lastState = '';
  for (let attempt = 0; attempt < MINERU_POLL_MAX_ATTEMPTS; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, mineruPollIntervalMs()));
    const polled = await mineruFetch(
      label,
      '查询任务',
      `${base}/parse/${encodeURIComponent(taskId)}`
    );
    if (!polled.ok) throw await mineruHttpError(label, '查询任务', polled);
    const pollBody = await readMineruJson<{
      code?: number;
      msg?: unknown;
      message?: unknown;
      data?: {
        state?: string;
        markdown_url?: unknown;
        err_msg?: unknown;
        err_code?: unknown;
      };
    }>(label, '查询任务', polled);
    if (mineruCodeRejected(pollBody)) throw mineruRejected(label, '查询任务', pollBody);
    lastState = pollBody.data?.state ?? '';
    if (lastState === 'done') {
      markdownUrl =
        typeof pollBody.data?.markdown_url === 'string' ? pollBody.data.markdown_url : '';
      break;
    }
    if (lastState === 'failed') {
      const message = typeof pollBody.data?.err_msg === 'string' ? pollBody.data.err_msg : '';
      const errCode = pollBody.data?.err_code;
      throw new Error(
        `${label}失败${message ? `：${message.slice(0, 300)}` : ''}` +
          (errCode != null ? `（错误码 ${String(errCode)}）` : '')
      );
    }
  }
  if (!markdownUrl) {
    throw new Error(
      lastState === 'done'
        ? `${label}返回完成但没有 Markdown 地址（task_id=${taskId}）`
        : `${label}轮询超时：${MINERU_POLL_MAX_ATTEMPTS} 次查询内任务仍未完成（最后状态：${lastState || '未知'}，task_id=${taskId}）。MinerU 可能繁忙/限频，请稍后重试或在 MinerU 控制台查看该任务。`
    );
  }
  const downloaded = await mineruFetch(label, '下载 Markdown 文件', markdownUrl);
  if (!downloaded.ok) throw await mineruHttpError(label, '下载 Markdown 文件', downloaded);
  const text = (await downloaded.text()).trim();
  if (!text) return acceptEmptyMineruPage(store, documentId, page, rendered, 'mineru_agent');
  store.cacheOcrPage(documentId, page, text, []);
  return {
    page,
    text,
    lines: [],
    image: { width: rendered.width, height: rendered.height },
    engine: 'mineru_agent'
  };
}

/** MinerU 官方在线精准解析：申请上传 → 上传 → 轮询批次 → 下载结果 zip 的 full.md。 */
async function recognizeMineruOnline(
  store: Store,
  secrets: SecretStore,
  documentId: string,
  page: number,
  rendered: Awaited<ReturnType<typeof renderPdfPage>>,
  baseUrl: string,
  onlineModel: string
): Promise<OcrPageResult> {
  const label = 'MinerU 在线精准解析';
  const base = baseUrl.replace(/\/+$/, '');
  const key = secrets.get('parsing.service_key')?.trim() ?? '';
  if (!key) {
    throw new Error(
      'MinerU 在线服务需要 mineru.net 的 API Token：请到「设置 → 识别方式」填写（Token 只保存在本机并加密）。'
    );
  }
  const auth = { Authorization: `Bearer ${key}` };
  const applied = await mineruFetch(label, '申请上传', `${base}/file-urls/batch`, {
    method: 'POST',
    headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ files: [{ name: 'page.pdf' }], model_version: onlineModel })
  });
  if (!applied.ok) throw await mineruHttpError(label, '申请上传', applied);
  const appliedBody = await readMineruJson<{
    code?: number;
    msg?: unknown;
    message?: unknown;
    data?: { batch_id?: unknown; file_urls?: unknown };
  }>(label, '申请上传', applied);
  if (mineruCodeRejected(appliedBody)) throw mineruRejected(label, '申请上传', appliedBody);
  const batchId = appliedBody.data?.batch_id;
  const urls = appliedBody.data?.file_urls;
  if (typeof batchId !== 'string' || !Array.isArray(urls) || typeof urls[0] !== 'string') {
    throw new Error(`${label}返回的上传信息不完整（缺少 batch_id 或 file_urls）`);
  }
  const singlePage = await singlePagePdf(rendered);
  const uploaded = await mineruFetch(label, '上传文件', urls[0], {
    method: 'PUT',
    body: new Uint8Array(singlePage)
  });
  if (!uploaded.ok) throw await mineruHttpError(label, '上传文件', uploaded);
  type OnlineRow = {
    state?: string;
    full_zip_url?: unknown;
    err_msg?: unknown;
    err_code?: unknown;
  };
  let row: OnlineRow | null = null;
  let lastState = '';
  for (let attempt = 0; attempt < MINERU_POLL_MAX_ATTEMPTS; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, mineruPollIntervalMs()));
    const polled = await mineruFetch(
      label,
      '查询批次',
      `${base}/extract-results/batch/${encodeURIComponent(batchId)}`,
      { headers: auth }
    );
    if (!polled.ok) throw await mineruHttpError(label, '查询批次', polled);
    const body = await readMineruJson<{
      code?: number;
      msg?: unknown;
      message?: unknown;
      data?: { extract_result?: unknown };
    }>(label, '查询批次', polled);
    if (mineruCodeRejected(body)) throw mineruRejected(label, '查询批次', body);
    const rows = body.data?.extract_result as OnlineRow[] | OnlineRow | undefined;
    row = Array.isArray(rows) ? (rows[0] ?? null) : (rows ?? null);
    lastState = row?.state ?? '';
    if (lastState === 'done') break;
    if (lastState === 'failed') {
      const message = typeof row?.err_msg === 'string' ? row.err_msg : '';
      const errCode = row?.err_code;
      throw new Error(
        `${label}失败${message ? `：${message.slice(0, 300)}` : ''}` +
          (errCode != null ? `（错误码 ${String(errCode)}）` : '')
      );
    }
  }
  if (lastState !== 'done') {
    throw new Error(
      `${label}轮询超时：${MINERU_POLL_MAX_ATTEMPTS} 次查询内批次仍未完成（最后状态：${lastState || '未知'}，batch_id=${batchId}）。MinerU 可能繁忙/限频，请稍后重试或在 MinerU 控制台查看该批次。`
    );
  }
  const zipUrl = row?.full_zip_url;
  if (typeof zipUrl !== 'string' || !zipUrl) {
    throw new Error(`${label}返回完成但没有结果包地址（batch_id=${batchId}）`);
  }
  const zipped = await mineruFetch(label, '下载结果包', zipUrl);
  if (!zipped.ok) throw await mineruHttpError(label, '下载结果包', zipped);
  const bytes = new Uint8Array(await zipped.arrayBuffer());
  if (bytes.byteLength > 120 * 1024 * 1024) throw new Error(`${label}结果包超过 120 MB`);
  let archive: Record<string, Uint8Array>;
  try {
    archive = unzipSync(bytes);
  } catch {
    throw new Error(`${label}结果包不是有效 zip（下载可能不完整或被网络拦截）`);
  }
  const entry = Object.entries(archive).find(
    ([name]) => name.split('/').pop() === 'full.md'
  );
  if (!entry) throw new Error(`${label}结果包里没有 full.md`);
  if (entry[1].byteLength > 8 * 1024 * 1024) throw new Error(`${label}full.md 超过 8 MB`);
  const text = strFromU8(entry[1]).trim();
  if (!text) return acceptEmptyMineruPage(store, documentId, page, rendered, 'mineru_online');
  store.cacheOcrPage(documentId, page, text, []);
  // 精准解析结果包里带 `*_middle.json`（逐行 bbox）：存成补充定位行框，
  // 扫描页检索命中就能直接精确到行/词，不需要本机 OCR 再补一次坐标。
  const middleJson = findMineruMiddleJson(Object.entries(archive), (bytes) => strFromU8(bytes));
  if (middleJson) {
    const layoutLines = parseMineruMiddleJson(middleJson, {
      width: rendered.width,
      height: rendered.height
    });
    if (layoutLines.length > 0) store.savePageLineBoxes(documentId, page, layoutLines);
  }
  return {
    page,
    text,
    lines: [],
    image: { width: rendered.width, height: rendered.height },
    engine: 'mineru_online'
  };
}

/**
 * MinerU 对空白页 / 纯图版页会返回空 Markdown。空结果**不是识别失败**：
 * 与本地 OCR 的空结果同一口径，按「识别过、但这页没有文字」落库。
 *
 * 否则整本 OCR 会一遍遍重试这几页（每次都上传、都失败），永远停在「N-1/N」，
 * 用户也分不清是还在跑还是已经结束。
 *
 * 页面本来就有文字（PDF 文本层或此前的识别/区域结果）时保留那段文字，
 * 不用空结果把原文遮住；此时引擎记为 text_layer（不是模型生成）。
 *
 * 导出供测试直接覆盖「空结果」分支（真实调用需要 mock MinerU 的整条 HTTP 流程）。
 */
type EmptyOcrMode = 'mineru_agent' | 'mineru_online' | 'provider_vision' | 'deepseek_ocr';

/**
 * 空白/无文字页的统一落库口径（MinerU、模型视觉、DeepSeek 单页/文件级共用）：
 * 有 OCR/校订文字就保留原文；否则落原生文本层，没有就按「识别过、但这页没有文字」。
 */
function cacheEmptyOcrPage(
  store: Store,
  documentId: string,
  page: number,
  mode: EmptyOcrMode
): { text: string; engine: string } {
  // 已经有 OCR/校订文本：保留原文（连同行框，别把遮罩做成不可逆），也不再计空白页。
  const edit = store.getPageEdit(documentId, page);
  const edited = edit?.text?.trim() ?? '';
  if (edited) return { text: edited, engine: 'text_layer' };
  // 没有 page_edits 时取 PDF 原生文本层/版面文字；没有就按空白页记一次。
  const native = store.getPageText(documentId, page).trim();
  store.cacheOcrPage(documentId, page, native, []);
  return { text: native, engine: native ? 'text_layer' : `${mode}:empty` };
}

export function acceptEmptyMineruPage(
  store: Store,
  documentId: string,
  page: number,
  rendered: { width: number; height: number },
  mode: EmptyOcrMode
): OcrPageResult {
  const cached = cacheEmptyOcrPage(store, documentId, page, mode);
  return {
    page,
    text: cached.text,
    lines: [],
    image: { width: rendered.width, height: rendered.height },
    engine: cached.engine
  };
}

/**
 * DeepSeek 文件级（整本/多页分片）识别的落库入口：
 * 有文字直接写现有 `cacheOcrPage`；空文字复用空白页口径（保留原生文本层/记空白页），
 * 不把「接口成功但没文字」当成识别失败反复重试。返回写入的引擎标签（供任务记录展示）。
 */
export function storeDeepSeekOcrFilePage(
  store: Store,
  documentId: string,
  page: number,
  text: string
): string {
  const cleaned = text.trim();
  if (cleaned) {
    store.cacheOcrPage(documentId, page, cleaned, []);
    return 'deepseek_ocr';
  }
  return cacheEmptyOcrPage(store, documentId, page, 'deepseek_ocr').engine;
}

/**
 * DeepSeek OCR 整页识别：把已渲染好的页面 PNG 上传到用户配置的 DeepSeek 服务
 * （`/v1/tools/ocr`，purpose=text_recognition），取回逐页文字并剥掉模型标记后落库。
 *
 * 与「模型视觉识别」的差别：
 * - 接口是 DeepSeek 的 OCR 工具端点，复用「模型服务」里 DeepSeek 服务商的 API Key，
 *   不需要在识别设置里另填 Token；
 * - 只有整页文字、没有行框（`lines: []`，版式视图退回内容块覆盖），与 provider_vision
 *   同一条降级路径，不伪造坐标；
 * - 按单页请求（整本/整页 OCR 本来就是逐页调用），规避官方「单请求总时长 180 秒」上限。
 *
 * 失败不静默：真实原因写进现有错误日志（诊断可见）后再抛给调用方，
 * 调用方（阅读页/识别页/研究助手）按现有错误路径展示。
 */
async function recognizeDeepSeekOcrPage(
  store: Store,
  secrets: SecretStore,
  documentId: string,
  page: number,
  rendered: RenderedPage,
  signal?: AbortSignal
): Promise<OcrPageResult> {
  try {
    const { text, finishReason } = await callDeepSeekOcr({
      store,
      secrets,
      png: rendered.png,
      purpose: 'text_recognition',
      signal
    });
    const cleaned = text.trim();
    if (!cleaned) {
      // 空白页/纯图版页不是识别失败：与 MinerU / 模型视觉同一口径（见 acceptEmptyMineruPage）。
      return acceptEmptyMineruPage(store, documentId, page, rendered, 'deepseek_ocr');
    }
    store.cacheOcrPage(documentId, page, cleaned, []);
    if (finishReason === 'length') {
      // 该页输出被截断：文字仍可用（比整页失败好），但要留下诊断线索。
      appendErrorLog(
        store.dataDir,
        `ocr:page:deepseek_ocr:truncated:p${page}`,
        new Error('DeepSeek OCR finish_reason=length')
      );
    }
    return {
      page,
      text: cleaned,
      lines: [],
      image: { width: rendered.width, height: rendered.height },
      engine: 'deepseek_ocr'
    };
  } catch (error) {
    if (error instanceof OcrCancelledError) throw error;
    // 用户取消（整本 OCR 停止等）：不当成识别失败写错误日志。
    if (signal?.aborted) throw new OcrCancelledError();
    appendErrorLog(store.dataDir, `ocr:page:deepseek_ocr:p${page}`, error);
    throw error;
  }
}

/**
 * MinerU 整页识别统一包装：失败时把**真实原因**（HTTP 状态/批次状态/返回 message/超时）
 * 原样写进错误日志（诊断可见），再把同一个错误抛给调用方 → OCR 路由 → 阅读页/识别页错误提示。
 * 不吞信息、不笼统报"识别失败"。
 */
async function runMineruPage(
  store: Store,
  mode: 'mineru_agent' | 'mineru_online',
  page: number,
  run: () => Promise<OcrPageResult>
): Promise<OcrPageResult> {
  try {
    return await run();
  } catch (error) {
    appendErrorLog(store.dataDir, `ocr:page:${mode}:p${page}`, error);
    throw error;
  }
}

/**
 * 模型视觉识别：把整页 PNG 发给用户配置的视觉模型，返回纯文本。
 *
 * 与 MinerU 的差别：
 * - 不经过 mineru.net，也不要求 allow_remote；用户选择该方式并绑定模型即为同意把页面图像
 *   发送到该服务商。
 * - 结果只有整页文字、没有行框（与 MinerU 空行框同一条链路）：版式视图退回按内容块覆盖，
 *   检索/引用仍可用；不会伪造坐标。
 */
async function recognizeProviderVision(
  store: Store,
  secrets: SecretStore,
  documentId: string,
  page: number,
  rendered: RenderedPage
): Promise<OcrPageResult> {
  const binding = resolveTaskModel(store.getSettings(), secrets, 'vision');
  if (!binding) {
    throw new Error(
      '尚未指定图片识别模型：请到「设置 → 模型服务 → 用途分配」为「图片识别」选择一个支持视觉的模型'
    );
  }
  let local = false;
  try {
    local = isLocalOrLanHost(new URL(binding.baseUrl).hostname);
  } catch {
    local = false;
  }
  if (!binding.apiKey && !local) {
    throw new Error(
      '图片识别模型缺少 API Key：请到「设置 → 模型服务」为 ' + binding.providerName + ' 填写密钥'
    );
  }
  const imageUrl = 'data:image/png;base64,' + rendered.png.toString('base64');
  try {
    const result = await requestChatCompletion(
      {
        baseUrl: binding.baseUrl,
        model: binding.modelId,
        targetLanguage: '',
        systemPrompt: '',
        temperature: 0,
        timeoutMs: 180_000,
        apiKey: binding.apiKey,
        apiType: binding.apiType,
        authType: binding.authType,
        headers: binding.headers
      },
      binding.apiKey,
      [
        {
          role: 'system',
          content:
            '你是严谨的学术文献 OCR 引擎。只输出图片中的文字，按阅读顺序逐行输出；' +
            '保留段落换行；不要解释、不要总结、不要添加原文没有的内容；不要使用 Markdown 代码块。'
        },
        {
          role: 'user',
          content: [
            { type: 'text', text: '识别这一页的全部文字。' },
            { type: 'image_url', image_url: { url: imageUrl } }
          ]
        }
      ],
      undefined,
      { disableThinking: true, task: 'ocr.vision' }
    );
    const text = result.text.trim();
    if (!text) return acceptEmptyMineruPage(store, documentId, page, rendered, 'provider_vision');
    store.cacheOcrPage(documentId, page, text, []);
    return {
      page,
      text,
      lines: [],
      image: { width: rendered.width, height: rendered.height },
      engine: 'provider_vision:' + binding.modelId
    };
  } catch (error) {
    appendErrorLog(store.dataDir, 'ocr:page:provider_vision:p' + page, error);
    throw error;
  }
}

/** 本机 Tesseract OCR + MinerU 外部解析 + 模型视觉识别：按设置里的识别方式选择。 */
export async function recognizePage(
  store: Store,
  secrets: SecretStore | undefined,
  documentId: string,
  page: number,
  scale = 2,
  options?: RenderTaskOptions
): Promise<OcrPageResult> {
  if (!secrets) return recognizeLocalPage(store, documentId, page, scale, options);
  const config = parsingConfigForUse(store, secrets);
  if (config.mode === 'local') {
    return recognizeLocalPage(store, documentId, page, scale, options);
  }
  const rendered = await renderPdfPage(documentId, page, store, scale, 'ocr');
  if (config.mode === 'deepseek_ocr') {
    return recognizeDeepSeekOcrPage(
      store,
      secrets,
      documentId,
      page,
      rendered,
      options?.signal
    );
  }
  if (config.mode === 'provider_vision') {
    return recognizeProviderVision(store, secrets, documentId, page, rendered);
  }
  if (config.mode === 'mineru_agent') {
    return runMineruPage(store, 'mineru_agent', page, () =>
      recognizeMineruAgent(store, secrets, documentId, page, rendered, MINERU_AGENT_BASE)
    );
  }
  return runMineruPage(store, 'mineru_online', page, () =>
    recognizeMineruOnline(
      store,
      secrets,
      documentId,
      page,
      rendered,
      MINERU_ONLINE_BASE,
      config.mineru_online_model
    )
  );
}

export interface RegionRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface RegionRecognition {
  text: string;
  textReflowed: string;
  bbox: [number, number, number, number];
  engine: string;
  /** 来源说明（本机识别/文本层）。 */
  engine_note?: string;
}

/**
 * 把 page_edits.boxes 里的行框解析出来（兼容旧数组与 `{kind:'line-boxes'}` 两种存法）。
 * 解析失败返回空数组：区域识别还能继续走文本层/视觉/本机 OCR。
 */
function storedOcrLines(raw: string): Array<{ text: string; bbox: [number, number, number, number] }> {
  if (!raw || !raw.trim()) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    const list = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { lines?: unknown }).lines)
        ? (parsed as { lines: unknown[] }).lines
        : [];
    return list.flatMap((item) => {
      if (!item || typeof item !== 'object') return [];
      const line = item as { text?: unknown; bbox?: unknown };
      if (typeof line.text !== 'string' || !line.text.trim()) return [];
      if (!Array.isArray(line.bbox) || line.bbox.length !== 4) return [];
      if (!line.bbox.every((value) => typeof value === 'number' && Number.isFinite(value))) return [];
      return [{ text: line.text, bbox: line.bbox as [number, number, number, number] }];
    });
  } catch {
    return [];
  }
}

/**
 * 已经整本/整页 OCR 过的页：直接用落库的行框取选区文字。
 *
 * 比重新裁图识别快得多（离线、不耗模型额度），而且避免「扫描页渲染异常时
 * 明明有识别结果却识别不到」。只认 origin='ocr' 的页：用户改过原文的页
 * （origin='user'）不拿旧识别结果覆盖用户文字。
 */
function regionTextFromOcrCache(
  store: Store,
  documentId: string,
  page: number,
  region: RegionRect
): string {
  const edit = store.getPageEdit(documentId, page);
  if (!edit || edit.origin !== 'ocr' || !edit.text.trim()) return '';
  const lines = storedOcrLines(edit.boxes);
  if (lines.length === 0) return '';
  const picked = lines.filter((line) => {
    const [x0, y0, x1, y1] = line.bbox;
    const centerX = (x0 + x1) / 2;
    const centerY = (y0 + y1) / 2;
    return (
      centerX >= region.x0 &&
      centerX <= region.x1 &&
      centerY >= region.y0 &&
      centerY <= region.y1
    );
  });
  return picked
    .map((line) => line.text.trim())
    .filter(Boolean)
    .join('\n')
    .trim();
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export async function regionTextFromLayer(
  store: Store,
  documentId: string,
  page: number,
  region: RegionRect
): Promise<string> {
  const documentPath = store.getDocumentPath(documentId);
  if (!documentPath) return '';
  const loadingTask = getDocument(
    pdfDocumentOptions(new Uint8Array(readFileSync(documentPath)))
  );
  const pdf = await loadingTask.promise;
  try {
    const pdfPage = await pdf.getPage(page);
    const viewport = pdfPage.getViewport({ scale: 1 });
    const width = viewport.width || 1;
    const height = viewport.height || 1;
    const content = await pdfPage.getTextContent();
    const parts: string[] = [];
    for (const item of content.items) {
      if (!('str' in item) || !item.str.trim()) continue;
      const transform = item.transform as [number, number, number, number, number, number];
      const x = transform[4];
      const y = transform[5];
      const w = item.width ?? 0;
      const h = item.height ?? 0;
      // 把整个 text item 按字符数均分到它的 advance 宽度上，只纳入**字符中心落在选区**的字符
      // 。
      // 已知近似：PDF.js 公开 API 只有 TextItem 总 width、没有逐字符 advance（PyMuPDF get_charbox 才有），
      // 要完全一致需换 PDF 引擎；宽窄字符混排时边界可能差 1-2 个字符。
      // 方向取 transform 的 (a,b) 单位向量，旋转页也沿文字方向推进；再交给 viewport
      // 转成归一化视觉坐标（与页面遮罩/批注坐标同一口径）。
      const chars = [...item.str];
      const count = chars.length;
      const directionLength = Math.hypot(transform[0], transform[1]) || 1;
      const unitX = transform[0] / directionLength;
      const unitY = transform[1] / directionLength;
      // 文字方向的垂直方向（PDF 用户空间）：字形中心在基线上方半个字高。
      const perpX = -unitY;
      const perpY = unitX;
      const advance = w > 0 ? w : count * Math.max(1, h) * 0.5;
      const step = advance / count;
      const halfHeight = h / 2;
      const selected: string[] = [];
      for (let index = 0; index < count; index += 1) {
        const offset = (index + 0.5) * step;
        const point = viewport.convertToViewportPoint(
          x + unitX * offset + perpX * halfHeight,
          y + unitY * offset + perpY * halfHeight
        );
        const centerX = point[0] / width;
        const centerY = point[1] / height;
        if (
          centerX >= region.x0 &&
          centerX <= region.x1 &&
          centerY >= region.y0 &&
          centerY <= region.y1
        ) {
          selected.push(chars[index]!);
        }
      }
      if (selected.length > 0) parts.push(selected.join(''));
    }
    return parts.join(' ').replace(/\s+/g, ' ').trim();
  } finally {
    await loadingTask.destroy();
  }
}

/** 保存的 OCR 行框是否可用（空串、"[]"、坏 JSON 都视为没有行框）。 */
export function hasUsableOcrBoxes(raw: string): boolean {
  if (!raw || !raw.trim()) return false;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.length > 0;
    // 补充定位行框：{kind:'line-boxes',lines:[...]}
    if (parsed && typeof parsed === 'object') {
      const lines = (parsed as { lines?: unknown }).lines;
      return Array.isArray(lines) && lines.length > 0;
    }
    return false;
  } catch {
    return false;
  }
}
/** 每页只补识别一次（按文档版本），避免每翻一页/每点一次都反复识别。 */
const ocrBoxEnsureAttempted = new Set<string>();
/** 同一页并发补行框合并成一次（检索跳转可能连点）。 */
const ocrBoxEnsureInFlight = new Map<string, Promise<void>>();

/**
 * 给「只有整页文字、没有行框」的页补定位行框。
 *
 * 关键取舍：**只跑本机 Tesseract，且只写行框**——不管当前「识别方式」是不是 MinerU，
 * 因为 MinerU 轻量解析只回 Markdown、没有坐标，重跑一遍既拿不到行框又白花额度；
 * 而正文仍然是原来的整页文字（`savePageLineBoxes` 不动 text），检索/校对不受影响。
 *
 * 失败时**抛错误**（例如本机 OCR 语言包未安装），由调用方决定怎么提示用户；
 * 成功后才记住「这页补过」，装好语言包后可以重试。
 */
export async function ensureOcrBoxes(
  store: Store,
  _secrets: SecretStore,
  documentId: string,
  page: number
): Promise<void> {
  const edit = store.getPageEdit(documentId, page);
  if (!edit || edit.origin !== 'ocr' || !edit.text.trim()) return;
  if (hasUsableOcrBoxes(edit.boxes)) return;
  const attemptKey = `${documentId}:${page}:${edit.version}`;
  if (ocrBoxEnsureAttempted.has(attemptKey)) return;
  const running = ocrBoxEnsureInFlight.get(attemptKey);
  if (running) {
    await running;
    return;
  }
  const task = (async () => {
    await recognizeLocalPage(store, documentId, page, 2, undefined, 'boxes');
    ocrBoxEnsureAttempted.add(attemptKey);
  })();
  ocrBoxEnsureInFlight.set(attemptKey, task);
  try {
    await task;
  } finally {
    ocrBoxEnsureInFlight.delete(attemptKey);
  }
}

/**
 * 视觉模型有时不返回文字，而返回一句图片描述（例如「图片中没有可识别的文字」）。
 * 这种结果不能当成识别成功，否则会被写进批注引文。
 */
function looksLikeNoTextDescription(text: string): boolean {
  const value = text.trim();
  if (!value) return true;
  return /(图片|图像|照片|截图|画面).{0,12}(没有|未|无法|不含).{0,8}(识别|检测|发现).{0,8}(到)?(任何)?(文字|文本)|(没有|未|无法).{0,8}(识别|检测|发现).{0,8}(到)?(任何)?(可识别|可见|有效)?(文字|文本)|no (recognizable |visible |detectable )?text/i.test(
    value
  );
}

/**
 * 选区截图是否几乎全白。
 *
 * 用途：区分「框到了空白/图片」和「页面图根本没解码出来」。后者在 v0.1.55 及之前
 * 很常见：JBIG2 / JPEG2000 扫描页缺 wasm 解码器，整页渲染成纯白，视觉模型只能说
 * 「图片中没有可识别的文字」，用户看起来就是「识别不到」。修好解码后仍可能遇到
 * 坏文件，所以失败时给一句能区分原因的话。
 */
async function imageMostlyBlank(png: Buffer): Promise<boolean> {
  try {
    const image = await loadImage(png);
    const width = Math.max(1, image.width);
    const height = Math.max(1, image.height);
    const canvas = createCanvas(width, height);
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    const data = context.getImageData(0, 0, width, height).data;
    // 抽样即可：只看「有没有明显墨迹」，不需要精确比例。
    let sampled = 0;
    let ink = 0;
    const stepX = Math.max(1, Math.floor(width / 200));
    const stepY = Math.max(1, Math.floor(height / 200));
    for (let y = 0; y < height; y += stepY) {
      for (let x = 0; x < width; x += stepX) {
        const index = (y * width + x) * 4;
        sampled += 1;
        if (data[index]! < 220 || data[index + 1]! < 220 || data[index + 2]! < 220) {
          ink += 1;
        }
      }
    }
    return sampled === 0 || ink / sampled < 0.001;
  } catch {
    return false;
  }
}

/** 本机 Tesseract 识别一张选区截图；空结果返回空串。语言包不可用时抛错。 */
async function localRegionText(
  store: Store,
  crop: Buffer,
  signal?: AbortSignal
): Promise<string> {
  await ensureOcrLanguageData(store);
  const result = await recognizePngLocal(store, crop, signal);
  const parts: string[] = [];
  for (const block of result.data.blocks ?? []) {
    for (const paragraph of block.paragraphs ?? []) {
      for (const line of paragraph.lines ?? []) {
        const value = line.text.trim();
        if (value) parts.push(value);
      }
    }
  }
  return parts.join('\n').trim();
}

/**
 * 区域 OCR：只对裁出的选区识别（数字版 PDF 优先取文本层；其余按设置走 DeepSeek OCR
 * 优先开关、「选区识别」用途绑定的视觉模型，或本机 Tesseract）。
 *
 * 返回逐行原文 `text` 与整理成段的 `textReflowed`；落库用 addVisualChunk（bbox=选区），
 * 不写 page_edits、不覆盖整页缓存。
 */
export async function recognizeRegion(
  store: Store,
  documentId: string,
  page: number,
  region: RegionRect,
  options?: RenderTaskOptions,
  secrets?: SecretStore
): Promise<RegionRecognition> {
  const document = store.getDocument(documentId);
  if (!document) throw new Error('文档不存在');
  if (!Number.isInteger(page) || page < 1 || page > document.pages) {
    throw new Error('页码超出范围');
  }
  const values = [region.x0, region.y0, region.x1, region.y1];
  if (!values.every((value) => typeof value === 'number' && Number.isFinite(value))) {
    throw new Error('请选择有效区域');
  }
  const normalized: RegionRect = {
    x0: clamp01(region.x0),
    y0: clamp01(region.y0),
    x1: clamp01(region.x1),
    y1: clamp01(region.y1)
  };
  if (normalized.x1 <= normalized.x0 || normalized.y1 <= normalized.y0) {
    throw new Error('请选择有效区域');
  }
  // 数字版 PDF 的框选区域优先直接取文本层。
  const textLayer = await regionTextFromLayer(store, documentId, page, normalized);
  if (textLayer.trim()) {
    if (options?.signal?.aborted) throw new OcrCancelledError('区域识别已取消');
    const bbox: [number, number, number, number] = [
      normalized.x0,
      normalized.y0,
      normalized.x1,
      normalized.y1
    ];
    store.addVisualChunk(documentId, page, textLayer, bbox);
    return {
      text: textLayer,
      textReflowed: reflowLines(textLayer),
      bbox,
      engine: 'text_layer',
      engine_note: '直接取 PDF 文本层：没有调用 OCR/视觉模型，也没有上传页面图像。'
    };
  }
  // 已 OCR 过的页：行框里就有本页文字，直接按选区取，不再重新识别。
  const cachedText = regionTextFromOcrCache(store, documentId, page, normalized);
  if (cachedText) {
    if (options?.signal?.aborted) throw new OcrCancelledError('区域识别已取消');
    const bbox: [number, number, number, number] = [
      normalized.x0,
      normalized.y0,
      normalized.x1,
      normalized.y1
    ];
    store.addVisualChunk(documentId, page, cachedText, bbox);
    return {
      text: cachedText,
      textReflowed: reflowLines(cachedText),
      bbox,
      engine: 'page_ocr_cache',
      engine_note: '这块区域已在本页整页 OCR 结果里，直接复用本机已识别的文字（没有重新识别、也没有上传）。'
    };
  }
  const documentPath = store.getDocumentPath(documentId);
  if (!documentPath) throw new Error('PDF 副本不存在');
  const cropPng = async (): Promise<Buffer> =>
    (
      await cropRegionOffMainThread(
        {
          pdfPath: documentPath,
          page,
          region: normalized,
          maxScale: RENDER_LIMITS.region.maxScale,
          maxLongEdge: RENDER_LIMITS.region.maxLongEdge,
          minScale: MIN_RENDER_SCALE
        },
        options
      )
    ).png;

  // 选区识别优先使用 DeepSeek OCR（识别设置里的开关，默认关闭）：开启且已配置 DeepSeek
  // 服务商时，把裁出的选区图像发给同一个 OCR API；它是「用户自己的服务商」，与模型视觉识别
  // 同一隐私口径。关闭时保持原行为：先看「选区识别」用途绑定，再走本机 Tesseract。
  const regionDeepseekOcr = Boolean(
    secrets && getParsingConfig(store, secrets).region_deepseek_ocr
  );
  if (secrets && regionDeepseekOcr) {
    if (!findDeepSeekOcrProvider(store, secrets)) {
      throw new Error(deepSeekOcrMissingKeyMessage());
    }
    const crop = await cropPng();
    if (options?.signal?.aborted) throw new OcrCancelledError('区域识别已取消');
    let ocrText: string;
    let usedLocalFallback = false;
    try {
      const result = await callDeepSeekOcr({
        store,
        secrets,
        png: crop,
        purpose: 'text_recognition',
        signal: options?.signal
      });
      ocrText = result.text.trim();
    } catch (error) {
      if (error instanceof OcrCancelledError) throw error;
      if (options?.signal?.aborted) throw new OcrCancelledError('区域识别已取消');
      appendErrorLog(store.dataDir, `ocr:region:deepseek_ocr:p${page}`, error);
      throw error;
    }
    /*
     * 服务商可能把选区当成图片来描述（而不是返回文字）。先尝试本机 OCR 兜底；
     * 两者都没有文字时才报错，避免把「图片中没有可识别的文字」写进批注。
     */
    if (looksLikeNoTextDescription(ocrText)) {
      try {
        const local = await localRegionText(store, crop, options?.signal);
        if (local && !looksLikeNoTextDescription(local)) {
          ocrText = local;
          usedLocalFallback = true;
        }
      } catch {
        // 本机语言包不可用：保留原结果，下面统一报错。
      }
    }
    // 空选区不是接口失败：与模型视觉/本机识别的口径一致，提示用户扩大选区。
    if (!ocrText || looksLikeNoTextDescription(ocrText)) {
      const blank = await imageMostlyBlank(crop);
      throw new Error(
        blank
          ? '这块选区渲染出来是空白：页面图像可能没有解码成功（扫描版 PDF 的 JBIG2/JPEG2000 图像），或选区落在空白处。请调整选区重试。'
          : '这个选区没有识别出文字：服务商返回了图片描述，本机 OCR 也没有识别到文字。请调整选区，或到设置下载/更新 OCR 语言包后重试。'
      );
    }
    if (options?.signal?.aborted) throw new OcrCancelledError('区域识别已取消');
    const bbox: [number, number, number, number] = [
      normalized.x0,
      normalized.y0,
      normalized.x1,
      normalized.y1
    ];
    store.addVisualChunk(documentId, page, ocrText, bbox);
    return {
      text: ocrText,
      textReflowed: reflowLines(ocrText),
      bbox,
      engine: usedLocalFallback ? 'local_ocr_fallback' : 'deepseek_ocr',
      engine_note: usedLocalFallback
        ? 'DeepSeek OCR 未返回文字，已改用本机 OCR 识别这块选区。'
        : '框选区域已发送到你配置的 DeepSeek 服务（DeepSeek OCR）识别。'
    };
  }

  // 选区识别单独的用途绑定：框选批注/框选提问可以把裁出的区域发给视觉模型；
  // 未绑定时仍走本机 Tesseract。MinerU 只处理整页，不参与选区识别。
  const regionBinding = secrets
    ? resolveTaskModel(store.getSettings(), secrets, 'region')
    : null;
  if (regionBinding) {
    let local = false;
    try {
      local = isLocalOrLanHost(new URL(regionBinding.baseUrl).hostname);
    } catch {
      local = false;
    }
    if (!regionBinding.apiKey && !local) {
      throw new Error(
        '选区识别模型缺少 API Key：请到「设置 → 模型服务」为 ' +
          regionBinding.providerName +
          ' 填写密钥'
      );
    }
    const crop = await cropPng();
    if (options?.signal?.aborted) throw new OcrCancelledError('区域识别已取消');
    const imageUrl = 'data:image/png;base64,' + crop.toString('base64');
    const result = await requestChatCompletion(
      {
        baseUrl: regionBinding.baseUrl,
        model: regionBinding.modelId,
        targetLanguage: '',
        systemPrompt: '',
        temperature: 0,
        timeoutMs: 120_000,
        apiKey: regionBinding.apiKey,
        apiType: regionBinding.apiType,
        authType: regionBinding.authType,
        headers: regionBinding.headers
      },
      regionBinding.apiKey,
      [
        {
          role: 'system',
          content:
            '你是严谨的文献文字识别引擎。只输出图片中的文字，按阅读顺序保留换行；' +
            '不要解释、不要总结、不要添加原文没有的内容；不要使用 Markdown 代码块；' +
            '如果图片中没有文字，只输出一个空字符串，不要写任何描述。'
        },
        {
          role: 'user',
          content: [
            { type: 'text', text: '识别这块选区里的全部文字。' },
            { type: 'image_url', image_url: { url: imageUrl } }
          ]
        }
      ],
      options?.signal,
      { disableThinking: true, task: 'ocr.region' }
    );
    let text = result.text.trim();
    let usedLocalFallback = false;
    if (looksLikeNoTextDescription(text)) {
      try {
        const local = await localRegionText(store, crop, options?.signal);
        if (local && !looksLikeNoTextDescription(local)) {
          text = local;
          usedLocalFallback = true;
        }
      } catch {
        // 本机语言包不可用：保留原结果，下面统一报错。
      }
    }
    if (!text || looksLikeNoTextDescription(text)) {
      const blank = await imageMostlyBlank(crop);
      throw new Error(
        blank
          ? '这块选区渲染出来是空白：页面图像可能没有解码成功（扫描版 PDF 的 JBIG2/JPEG2000 图像），或选区落在空白处。请调整选区重试。'
          : '这个选区没有识别出文字：视觉模型返回了图片描述，本机 OCR 也没有识别到文字。请调整选区，或到设置下载/更新 OCR 语言包后重试。'
      );
    }
    if (options?.signal?.aborted) throw new OcrCancelledError('区域识别已取消');
    const bbox: [number, number, number, number] = [
      normalized.x0,
      normalized.y0,
      normalized.x1,
      normalized.y1
    ];
    store.addVisualChunk(documentId, page, text, bbox);
    return {
      text,
      textReflowed: reflowLines(text),
      bbox,
      engine: usedLocalFallback
        ? 'local_ocr_fallback'
        : 'provider_vision:' + regionBinding.modelId,
      engine_note: usedLocalFallback
        ? '视觉模型未返回文字，已改用本机 OCR 识别这块选区。'
        : '框选区域已发送给你配置的视觉模型（' + regionBinding.providerName + '）识别。'
    };
  }

  const crop = await cropPng();
  let text = '';
  try {
    text = await localRegionText(store, crop, options?.signal);
  } catch (error) {
    if (error instanceof OcrCancelledError) throw error;
    throw new Error(ocrFailureMessage(error, '请检查语言数据或尝试扩大选区。'));
  }
  if (!text.trim()) {
    const blank = await imageMostlyBlank(crop);
    throw new Error(
      blank
        ? '这块选区渲染出来是空白：页面图像可能没有解码成功（扫描版 PDF 的 JBIG2/JPEG2000 图像），或选区落在空白处。请调整选区重试。'
        : '此区域未识别到文字，请扩大选区重试'
    );
  }
  const bbox: [number, number, number, number] = [
    normalized.x0,
    normalized.y0,
    normalized.x1,
    normalized.y1
  ];
  if (options?.signal?.aborted) throw new OcrCancelledError('区域识别已取消');
  store.addVisualChunk(documentId, page, text, bbox);
  return {
    text,
    textReflowed: reflowLines(text),
    bbox,
    engine: 'tesseract.js',
    engine_note: '区域识别使用本机 Tesseract：页面图像只在本机处理，没有上传。'
  };
}
