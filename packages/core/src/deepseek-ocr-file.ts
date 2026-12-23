/**
 * DeepSeek OCR 文件级（整本/多页）识别编排。
 *
 * 为什么不逐页渲染 PNG：官方 OCR 接口接受 PDF 并返回逐页文本，整本几百页时逐页渲染上传
 * 既慢又浪费（且单请求总时长 180 秒的约束下，逐页请求虽然就不会超时，但页面级请求数太多）。
 * 这里用 pdf-lib 按页范围从原 PDF 抽出分片（保留原文本层），一次请求拿回 `pages[].text`。
 *
 * 分片策略（保守，给官方 1000 页/100 MiB/上传 120 秒/总时长 180 秒留余量）：
 * - 每片最多 100 页、80 MiB（默认值；测试可覆盖）；超限自动再对半切。
 * - 单片请求失败且错误可重试（413/429/5xx/504/网络/超时）时，把该片拆成两半分片重试**一次**；
 *   仍失败则把该片所有页记为失败（带原始错误），由调用方按现有错误语义回报，不静默。
 * - 401/402/403/400 等鉴权/余额/格式错误不拆小重试，直接报失败。
 *
 * 进度/暂停/停止：本模块不直接碰任务记录，而是通过 `beforeRequest` / `onBatch` 回调让
 * 整本任务在**每次真实请求前**做暂停/停止检查、在**每片返回后**落库并推进进度；
 * 停止时调用方把 AbortSignal 传进来，在途 fetch 会被真正中止。
 */
import { readFile } from 'node:fs/promises';
import { PDFDocument } from 'pdf-lib';
import {
  callDeepSeekOcrFile,
  deepSeekOcrMissingKeyMessage,
  findDeepSeekOcrProvider,
  isDeepSeekOcrRetryableError,
  type DeepSeekOcrFetch
} from './deepseek-ocr.js';
import { appendErrorLog } from './error-log.js';
import type { SecretStore } from './secrets.js';
import type { Store } from './store.js';

/** 每片最多页数：官方上限 1000 页，这里取 100 页留上传/识别时长余量。 */
export const DEEPSEEK_OCR_MAX_PAGES_PER_SLICE = 100;
/** 每片最大字节：官方 100 MiB，这里取 80 MiB 留 multipart/网关开销余量。 */
export const DEEPSEEK_OCR_MAX_BYTES_PER_SLICE = 80 * 1024 * 1024;
/** 文本层「够用」的非空白字符数下限：低于此值（如只有页码/页眉）仍视为需要 OCR。 */
export const MIN_USABLE_TEXT_LAYER_CHARS = 60;
/** 文本层里替换符/控制符/私用区字符比例上限：超过视为乱码/字体缺失。 */
export const MAX_TEXT_LAYER_BAD_RATIO = 0.05;
/** 文本层里 `?`、`□`、`�` 等可疑字符比例上限：扫描件「缺字体」文本层常见。 */
export const MAX_TEXT_LAYER_SUSPECT_RATIO = 0.3;

type PdfSource = Awaited<ReturnType<typeof PDFDocument.load>>;

/**
 * 判断一页原生文本层是否「够用」，够用就跳过 OCR、不发给 DeepSeek。
 *
 * 启发式（纯函数，可单测）：
 * - 去掉空白后至少 {@link MIN_USABLE_TEXT_LAYER_CHARS} 个字符（排除只有页码/页眉的页）；
 * - 替换符/控制符/私用区字符占比 ≤ {@link MAX_TEXT_LAYER_BAD_RATIO}（排除乱码）；
 * - `?`/`□` 等缺字符号占比 ≤ {@link MAX_TEXT_LAYER_SUSPECT_RATIO}（排除字体缺失的扫描件文本层）。
 * 阈值偏保守：宁可多识别一页，也不要把可用文本层误判成乱码后重复上传。
 */
export function isUsableTextLayer(text: string): boolean {
  if (!text) return false;
  const compact = text.replace(/\s+/g, '');
  if (compact.length < MIN_USABLE_TEXT_LAYER_CHARS) return false;
  let bad = 0;
  let suspect = 0;
  for (const char of compact) {
    const code = char.codePointAt(0) ?? 0;
    const isControl = code < 0x20 || (code >= 0x7f && code <= 0x9f);
    const isPrivateUse = code >= 0xe000 && code <= 0xf8ff;
    if (char === '\uFFFD' || isControl || isPrivateUse) {
      bad += 1;
      suspect += 1;
      continue;
    }
    if (char === '?' || char === '□') suspect += 1;
  }
  const total = compact.length;
  if (bad / total > MAX_TEXT_LAYER_BAD_RATIO) return false;
  if (suspect / total > MAX_TEXT_LAYER_SUSPECT_RATIO) return false;
  return true;
}

export interface OcrPageSelection {
  /** 需要发到 DeepSeek（或其它引擎）识别的页。 */
  ocrPages: number[];
  /** 已有 OCR/校订文字的页（不重复识别）。 */
  cachedPages: number[];
  /** 原生文本层已够用的页（不进入待识别集合、不发给 DeepSeek）。 */
  textLayerPages: number[];
}

/**
 * 把待处理页分成「已识别」「文本层够用」「仍需 OCR」三类。
 *
 * 文本层文字直接取存储层已抽取的页文本（导入时 PDF.js 文本层已落 chunks），
 * 不在这里重新跑一遍 PDF 解析，避免整本任务阻塞主线程。
 */
export function selectPagesNeedingOcr(
  store: Store,
  documentId: string,
  pages: readonly number[]
): OcrPageSelection {
  const selection: OcrPageSelection = { ocrPages: [], cachedPages: [], textLayerPages: [] };
  for (const page of pages) {
    const edit = store.getPageEdit(documentId, page);
    if (edit?.origin === 'ocr' && edit.text.trim()) {
      selection.cachedPages.push(page);
      continue;
    }
    if (isUsableTextLayer(store.getPageText(documentId, page))) {
      selection.textLayerPages.push(page);
      continue;
    }
    selection.ocrPages.push(page);
  }
  return selection;
}

/** 按页数上限把有序页号切成若干片（字节上限在构建 PDF 时再处理）。 */
export function planPageSlices(
  pages: readonly number[],
  maxPagesPerSlice = DEEPSEEK_OCR_MAX_PAGES_PER_SLICE
): number[][] {
  const size = Math.max(1, Math.trunc(maxPagesPerSlice));
  const slices: number[][] = [];
  for (let index = 0; index < pages.length; index += size) {
    slices.push(pages.slice(index, index + size));
  }
  return slices;
}

/** 读取原 PDF（只读一次，多个分片共用同一份 pdf-lib 文档）。 */
export async function loadSourcePdf(documentPath: string): Promise<PdfSource> {
  const bytes = await readFile(documentPath);
  try {
    return await PDFDocument.load(new Uint8Array(bytes), {
      ignoreEncryption: true,
      updateMetadata: false
    });
  } catch (error) {
    throw new Error(
      '无法读取 PDF 用于 DeepSeek OCR 分片：' +
        (error instanceof Error ? error.message : String(error))
    );
  }
}

/** 按页范围抽出一个只含这些页的新 PDF（copyPages 保留页面内容与原生文本层）。 */
export async function buildPageSlicePdf(
  source: PdfSource,
  pages: readonly number[]
): Promise<Uint8Array> {
  const target = await PDFDocument.create();
  const copied = await target.copyPages(
    source,
    pages.map((page) => Math.max(0, Math.trunc(page) - 1))
  );
  for (const page of copied) target.addPage(page);
  const saved = await target.save();
  return new Uint8Array(saved);
}

export interface DeepSeekFileOcrPageText {
  /** 原始页码（1 起）。 */
  page: number;
  text: string;
  finishReason: string;
}

export interface DeepSeekFileOcrBatch {
  /** 本次真实请求覆盖的原始页码（升序；因字节超限时可能小于计划分片）。 */
  pages: number[];
  /** 成功页的文字（由调用方落库）。 */
  texts: DeepSeekFileOcrPageText[];
  /** 失败页（整片失败时为整片页；返回页数不足时为缺的页）。 */
  failedPages: number[];
  error?: Error;
  /** true = 该片是失败后「拆小重试一次」产生的。 */
  splitRetry: boolean;
}

export interface DeepSeekFileOcrFailure {
  pages: number[];
  error: Error;
}

export interface RunDeepSeekFileOcrPagesInput {
  store: Store;
  secrets: SecretStore;
  /** 本地 PDF 副本路径。 */
  documentPath: string;
  /** 需要识别的原始页码（1 起，升序或乱序均可，内部去重排序）。 */
  pages: readonly number[];
  signal?: AbortSignal;
  fetchImpl?: DeepSeekOcrFetch;
  maxPagesPerSlice?: number;
  maxBytesPerSlice?: number;
  timeoutMs?: number;
  /** 每次真实请求前 await：整本任务在这里做暂停/停止检查并推进「正在识别第几页」。 */
  beforeRequest?: (pages: number[]) => Promise<void> | void;
  /** 每片请求结束（成功或最终失败）后 await：整本任务在这里落库并推进进度。 */
  onBatch?: (batch: DeepSeekFileOcrBatch) => Promise<void> | void;
}

export interface RunDeepSeekFileOcrPagesResult {
  texts: DeepSeekFileOcrPageText[];
  failures: DeepSeekFileOcrFailure[];
  /** 实际发出的 HTTP 请求数（含拆小重试）。 */
  requestCount: number;
  /** 是否发生过「失败后拆小重试」。 */
  splitRetried: boolean;
}

function splitInHalf<T>(items: readonly T[]): [T[], T[]] {
  const middle = Math.ceil(items.length / 2);
  return [items.slice(0, middle), items.slice(middle)];
}

function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}

function formatBytes(bytes: number): string {
  const mib = bytes / (1024 * 1024);
  return mib >= 1 ? `${mib.toFixed(1)} MiB` : `${Math.ceil(bytes / 1024)} KiB`;
}

interface BuiltSlice {
  pages: number[];
  pdf?: Uint8Array;
  error?: Error;
}

/** 构建分片 PDF；超过字节上限时对半切，单页仍超限则返回该页错误（不静默）。 */
async function buildWithinByteLimit(
  source: PdfSource,
  pages: readonly number[],
  maxBytes: number
): Promise<BuiltSlice[]> {
  let pdf: Uint8Array;
  try {
    pdf = await buildPageSlicePdf(source, pages);
  } catch (error) {
    return [
      {
        pages: [...pages],
        error: new Error(
          '无法从原 PDF 抽取分片：' +
            (error instanceof Error ? error.message : String(error))
        )
      }
    ];
  }
  if (pdf.byteLength <= maxBytes) return [{ pages: [...pages], pdf }];
  if (pages.length <= 1) {
    return [
      {
        pages: [...pages],
        error: new Error(
          `DeepSeek OCR 分片过大：单页 PDF 仍有 ${formatBytes(pdf.byteLength)}，超过 ${formatBytes(maxBytes)} 分片上限。`
        )
      }
    ];
  }
  const [left, right] = splitInHalf(pages);
  return [
    ...(await buildWithinByteLimit(source, left, maxBytes)),
    ...(await buildWithinByteLimit(source, right, maxBytes))
  ];
}

/**
 * 文件级识别主流程：分片 → multipart PDF → 按分片内页序映射回原始页码。
 *
 * 调用方（整本 OCR 任务）通过回调实现：
 * - `beforeRequest(pages)`：每次真实请求前做暂停/停止检查（停止用 AbortSignal 传播）；
 * - `onBatch(batch)`：每片结束后把 `texts` 写进现有 `cacheOcrPage` 路径、更新 done/skipped/failed。
 *
 * 未配置 DeepSeek Key 时在发出任何请求前抛错（指向「模型服务」）。
 */
export async function runDeepSeekFileOcrPages(
  input: RunDeepSeekFileOcrPagesInput
): Promise<RunDeepSeekFileOcrPagesResult> {
  if (!findDeepSeekOcrProvider(input.store, input.secrets)) {
    throw new Error(deepSeekOcrMissingKeyMessage());
  }
  const pages = [
    ...new Set(
      input.pages.filter((page) => Number.isInteger(page) && page >= 1)
    )
  ].sort((left, right) => left - right);
  const result: RunDeepSeekFileOcrPagesResult = {
    texts: [],
    failures: [],
    requestCount: 0,
    splitRetried: false
  };
  if (pages.length === 0) return result;

  const maxPages = Math.max(1, Math.trunc(input.maxPagesPerSlice ?? DEEPSEEK_OCR_MAX_PAGES_PER_SLICE));
  const maxBytes = Math.max(1, Math.trunc(input.maxBytesPerSlice ?? DEEPSEEK_OCR_MAX_BYTES_PER_SLICE));
  const timeoutMs = input.timeoutMs;
  const source = await loadSourcePdf(input.documentPath);

  const ensureNotAborted = (): void => {
    if (input.signal?.aborted) {
      throw Object.assign(new Error('DeepSeek OCR 已取消'), { name: 'AbortError' });
    }
  };

  const emit = async (batch: DeepSeekFileOcrBatch): Promise<void> => {
    for (const item of batch.texts) result.texts.push(item);
    if (batch.failedPages.length > 0) {
      result.failures.push({
        pages: [...batch.failedPages],
        error: batch.error ?? new Error('DeepSeek OCR 分片识别失败')
      });
    }
    await input.onBatch?.(batch);
  };

  const requestOne = async (
    slicePages: number[],
    pdf: Uint8Array,
    splitRetry: boolean
  ): Promise<void> => {
    ensureNotAborted();
    await input.beforeRequest?.(slicePages);
    ensureNotAborted();
    result.requestCount += 1;
    try {
      const response = await callDeepSeekOcrFile({
        store: input.store,
        secrets: input.secrets,
        pdf,
        signal: input.signal,
        fetchImpl: input.fetchImpl,
        timeoutMs
      });
      const texts: DeepSeekFileOcrPageText[] = [];
      const failedPages: number[] = [];
      // 以服务端 pages[].index（分片内 0 起页序）为准映射；缺失/非法时回退数组位置，
      // 正常页序下两种口径等价，跳页或缺页时才体现出差异。
      const byIndex = new Map<number, (typeof response.pages)[number]>();
      for (const item of response.pages) {
        if (!byIndex.has(item.index)) byIndex.set(item.index, item);
      }
      for (let index = 0; index < slicePages.length; index += 1) {
        const page = slicePages[index]!;
        const item = byIndex.get(index);
        if (!item) {
          failedPages.push(page);
          continue;
        }
        texts.push({ page, text: item.text, finishReason: item.finishReason });
      }
      await emit({
        pages: [...slicePages],
        texts,
        failedPages,
        error:
          failedPages.length > 0
            ? new Error(
                `DeepSeek OCR 返回的页数少于分片页数（缺 ${failedPages.length} 页），这些页未识别。`
              )
            : undefined,
        splitRetry
      });
    } catch (error) {
      // 调用方取消：让 AbortError 继续向上抛，由任务收尾为「已取消」。
      if (input.signal?.aborted) throw error;
      appendErrorLog(
        input.store.dataDir,
        splitRetry ? 'ocr:deepseek_ocr:file:retry' : 'ocr:deepseek_ocr:file',
        error
      );
      if (!splitRetry && slicePages.length > 1 && isDeepSeekOcrRetryableError(error)) {
        // 只对可重试错误拆小重试一次：两半各自再请求一次；再失败就按失败回报。
        result.splitRetried = true;
        const [left, right] = splitInHalf(slicePages);
        await requestWithinLimits(left, true);
        await requestWithinLimits(right, true);
        return;
      }
      await emit({
        pages: [...slicePages],
        texts: [],
        failedPages: [...slicePages],
        error: asError(error),
        splitRetry
      });
    }
  };

  /** 在字节上限内构建（可能因体积再被切小）后逐片请求；splitRetry 表示这是重试分片。 */
  const requestWithinLimits = async (
    slicePages: number[],
    splitRetry: boolean
  ): Promise<void> => {
    ensureNotAborted();
    const built = await buildWithinByteLimit(source, slicePages, maxBytes);
    for (const item of built) {
      ensureNotAborted();
      if (!item.pdf) {
        await emit({
          pages: item.pages,
          texts: [],
          failedPages: [...item.pages],
          error: item.error ?? new Error('DeepSeek OCR 分片构建失败'),
          splitRetry
        });
        continue;
      }
      await requestOne(item.pages, item.pdf, splitRetry);
      ensureNotAborted();
    }
  };

  for (const planned of planPageSlices(pages, maxPages)) {
    await requestWithinLimits(planned, false);
  }
  return result;
}
