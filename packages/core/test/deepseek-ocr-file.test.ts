import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { createCanvas } from '@napi-rs/canvas';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BookOcrJobRecord, ModelProviderRecord } from '@studianda/shared';
import { Store } from '../src/store.js';
import { SecretStore } from '../src/secrets.js';
import { saveParsingConfig } from '../src/parsing-config.js';
import { PROVIDERS_SETTINGS_KEY, providerSecretName } from '../src/model-providers.js';
import { extractPdfLayout } from '../src/pdf-layout.js';
import {
  buildPageSlicePdf,
  isUsableTextLayer,
  loadSourcePdf,
  planPageSlices,
  runDeepSeekFileOcrPages,
  selectPagesNeedingOcr,
  type DeepSeekFileOcrBatch
} from '../src/deepseek-ocr-file.js';

const originalFetch = globalThis.fetch;
const dirs: string[] = [];
const stores: Store[] = [];

function makeStore(): Store {
  const dir = mkdtempSync(path.join(tmpdir(), 'studianda-deepseek-file-'));
  dirs.push(dir);
  const store = new Store(dir);
  stores.push(store);
  return store;
}

afterEach(async () => {
  vi.stubGlobal('fetch', originalFetch);
  for (const store of stores.splice(0)) {
    try {
      store.close();
    } catch {
      // 已关闭/清理失败不影响断言。
    }
  }
  for (const dir of dirs.splice(0)) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // 清理失败不影响断言。
    }
  }
});

const deepseekProvider: ModelProviderRecord = {
  id: 'deepseek',
  name: 'DeepSeek',
  base_url: 'https://api.deepseek.com',
  api_type: 'openai',
  auth_type: 'api_key',
  headers: {},
  models: []
};

function configureDeepSeek(store: Store, secrets: SecretStore): void {
  store.updateSettings({ [PROVIDERS_SETTINGS_KEY]: JSON.stringify([deepseekProvider]) });
  secrets.set(providerSecretName('deepseek'), 'sk-deepseek-ocr');
}

interface CapturedRequest {
  url: string;
  body: FormData;
}

/** 记录每次文件级请求的 URL 与 multipart 字段，便于断言分片页数与文件类型。 */
function captureFileFetch(
  handler: (call: number) => Response | Promise<Response>
): { requests: CapturedRequest[]; calls: () => number } {
  let calls = 0;
  const requests: CapturedRequest[] = [];
  vi.stubGlobal('fetch', async (url: string | URL | Request, init?: RequestInit) => {
    calls += 1;
    requests.push({ url: String(url), body: init?.body as FormData });
    return handler(calls);
  });
  return { requests, calls: () => calls };
}

function pagesResponse(texts: string[], finishReason = 'stop'): Response {
  return new Response(
    JSON.stringify({
      pages: texts.map((text, index) => ({ index, text, finish_reason: finishReason })),
      usage: {}
    }),
    { status: 200, headers: { 'content-type': 'application/json' } }
  );
}

/** 生成 n 页带原生文本层的数字版 PDF（文本层足够长，可判为「无需 OCR」）。 */
async function makeDigitalPdf(file: string, pageCount = 3): Promise<void> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const line = 'The library is open to all readers and every shelf is full of books. ';
  for (let index = 0; index < pageCount; index += 1) {
    const page = pdf.addPage([400, 600]);
    page.drawText(`${line}${line}`.slice(0, 140), { x: 30, y: 540, size: 10, font });
  }
  writeFileSync(file, await pdf.save());
}

/** 生成 n 页纯图扫描件（没有文本层）。 */
async function makeScannedPdf(file: string, pageCount = 2): Promise<void> {
  const pdf = await PDFDocument.create();
  const canvas = createCanvas(400, 600);
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, 400, 600);
  context.fillStyle = '#111';
  context.font = '18px sans-serif';
  context.fillText('Scanned page text', 40, 120);
  const image = await pdf.embedPng(await canvas.encode('png'));
  for (let index = 0; index < pageCount; index += 1) {
    const page = pdf.addPage([400, 600]);
    page.drawImage(image, { x: 0, y: 0, width: 400, height: 600 });
  }
  writeFileSync(file, await pdf.save());
}

describe('DeepSeek OCR 文本层可用性判断', () => {
  it('正文足够长且没有乱码时判为可用（跳过 OCR）', () => {
    expect(
      isUsableTextLayer(
        '第一章 绪论。学术阅读需要回到原文核对引用与页码，本页文本层完整可用，不需要再次识别。' +
          '学术写作强调论证与材料互证，引用必须标明出处，读者应自行核对原文。'
      )
    ).toBe(true);
    expect(
      isUsableTextLayer(
        'The library is open to all readers and every shelf is full of books. '.repeat(2)
      )
    ).toBe(true);
  });

  it('只有页码/页眉、乱码或缺字体符号时判为不可用（仍要 OCR）', () => {
    expect(isUsableTextLayer('12')).toBe(false);
    expect(isUsableTextLayer('')).toBe(false);
    expect(isUsableTextLayer('\uFFFD'.repeat(120))).toBe(false);
    expect(isUsableTextLayer('?'.repeat(120))).toBe(false);
    expect(isUsableTextLayer('abc\u0001\u0002def'.repeat(20))).toBe(false);
  });
});

describe('DeepSeek OCR 文件级分片规划', () => {
  it('按每片页数上限切片，顺序不变', () => {
    const pages = Array.from({ length: 205 }, (_value, index) => index + 1);
    const slices = planPageSlices(pages, 100);
    expect(slices.map((slice) => slice.length)).toEqual([100, 100, 5]);
    expect(slices[0]?.[0]).toBe(1);
    expect(slices[1]?.[0]).toBe(101);
    expect(slices[2]?.[0]).toBe(201);
  });

  it('分片 PDF 保留原页面与文本层', async () => {
    const store = makeStore();
    const file = path.join(store.dataDir, 'slice-source.pdf');
    await makeDigitalPdf(file, 3);
    const source = await loadSourcePdf(file);
    const slice = await buildPageSlicePdf(source, [2, 3]);
    expect(slice.byteLength).toBeGreaterThan(0);
    const layout = await extractPdfLayout(slice);
    expect(layout.pages).toHaveLength(2);
    const text = layout.pages.map((page) => page.lines.map((line) => line.text).join(' ')).join(' ');
    expect(text).toContain('The library is open');
  });
});

describe('DeepSeek OCR 文件级识别（注入 fetch，不联网）', () => {
  it('一次请求取回逐页文字，并按分片内页序映射回原始页码', async () => {
    const store = makeStore();
    const secrets = new SecretStore();
    configureDeepSeek(store, secrets);
    const file = path.join(store.dataDir, 'pages.pdf');
    await makeDigitalPdf(file, 3);
    const { requests, calls } = captureFileFetch(() =>
      pagesResponse(['<|ref|>第一页<|/ref|>', '第二页', '第三页'])
    );

    const result = await runDeepSeekFileOcrPages({
      store,
      secrets,
      documentPath: file,
      pages: [1, 2, 3]
    });

    expect(calls()).toBe(1);
    expect(result.texts.map((item) => [item.page, item.text])).toEqual([
      [1, '第一页'],
      [2, '第二页'],
      [3, '第三页']
    ]);
    expect(result.failures).toHaveLength(0);
    const request = requests[0];
    expect(request?.url).toBe('https://api.deepseek.com/v1/tools/ocr');
    expect(request?.body).toBeInstanceOf(FormData);
    const form = request?.body as FormData;
    expect(form.get('purpose')).toBe('text_recognition');
    const uploaded = form.get('file');
    expect(uploaded).toBeInstanceOf(Blob);
    expect((uploaded as Blob).type).toBe('application/pdf');
  });

  it('服务端 pages[].index 跳页时按 index 映射，缺的页记为失败', async () => {
    const store = makeStore();
    const secrets = new SecretStore();
    configureDeepSeek(store, secrets);
    const file = path.join(store.dataDir, 'pages-index.pdf');
    await makeDigitalPdf(file, 3);
    vi.stubGlobal('fetch', async () =>
      new Response(
        JSON.stringify({
          pages: [
            { index: 0, text: '第一页', finish_reason: 'stop' },
            { index: 2, text: '第三页', finish_reason: 'stop' }
          ]
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );

    const result = await runDeepSeekFileOcrPages({
      store,
      secrets,
      documentPath: file,
      pages: [1, 2, 3]
    });

    // index=1 缺失：第 2 页记失败，不能把 index=2 的文字错配到第 2 页。
    expect(result.texts.map((item) => [item.page, item.text])).toEqual([
      [1, '第一页'],
      [3, '第三页']
    ]);
    expect(result.failures).toHaveLength(1);
    expect(result.failures[0]?.pages).toEqual([2]);
  });

  it('超过每片页数上限时切成多片，跨片页号仍映射正确', async () => {
    const store = makeStore();
    const secrets = new SecretStore();
    configureDeepSeek(store, secrets);
    const file = path.join(store.dataDir, 'pages-max.pdf');
    await makeDigitalPdf(file, 3);
    const { requests, calls } = captureFileFetch((call) =>
      pagesResponse(call === 1 ? ['A1', 'A2'] : ['A3'])
    );

    const result = await runDeepSeekFileOcrPages({
      store,
      secrets,
      documentPath: file,
      pages: [1, 2, 3],
      maxPagesPerSlice: 2
    });

    expect(calls()).toBe(2);
    expect(result.texts.map((item) => [item.page, item.text])).toEqual([
      [1, 'A1'],
      [2, 'A2'],
      [3, 'A3']
    ]);
    expect(requests[1]?.body).toBeInstanceOf(FormData);
  });

  it('超过每片字节上限时继续拆小（单页可放下时）', async () => {
    const store = makeStore();
    const secrets = new SecretStore();
    configureDeepSeek(store, secrets);
    const file = path.join(store.dataDir, 'pages-bytes.pdf');
    await makeDigitalPdf(file, 3);
    const source = await loadSourcePdf(file);
    /*
     * 上限取「两页切片体积的 90%」而不是「一页切片体积」：
     * pdf-lib 保存时带文档元数据/对象流，一页切片的体积会随机抖动到接近两页切片，
     * 用一页体积当阈值时本用例会时好时坏（3 页 → [2,1] 还是 [1,1,1] 取决于抖动）。
     * 取两页体积的 90% 既保证 3 页与 2 页切片都超限，又留出足够余量给单页切片。
     */
    const twoPageBytes = (await buildPageSlicePdf(source, [1, 2])).byteLength;
    const maxBytesPerSlice = Math.max(1, Math.floor(twoPageBytes * 0.9));
    // 第一次切片（3 页）必然超过字节上限，会被一路拆成 3 个单片请求。
    const responses = ['B1', 'B2', 'B3'];
    vi.stubGlobal('fetch', async () => pagesResponse([responses.shift() ?? 'X']));

    const result = await runDeepSeekFileOcrPages({
      store,
      secrets,
      documentPath: file,
      pages: [1, 2, 3],
      maxBytesPerSlice
    });

    expect(result.requestCount).toBe(3);
    expect(result.texts.map((item) => [item.page, item.text])).toEqual([
      [1, 'B1'],
      [2, 'B2'],
      [3, 'B3']
    ]);
  });

  it('可重试错误（504）把该片拆成两半重试一次，成功后页号仍对', async () => {
    const store = makeStore();
    const secrets = new SecretStore();
    configureDeepSeek(store, secrets);
    const file = path.join(store.dataDir, 'pages-retry.pdf');
    await makeDigitalPdf(file, 4);
    const { calls } = captureFileFetch((call) => {
      if (call === 1) {
        return new Response(JSON.stringify({ error: { message: 'gateway timeout' } }), {
          status: 504,
          headers: { 'content-type': 'application/json' }
        });
      }
      return call === 2 ? pagesResponse(['C1', 'C2']) : pagesResponse(['C3', 'C4']);
    });

    const result = await runDeepSeekFileOcrPages({
      store,
      secrets,
      documentPath: file,
      pages: [1, 2, 3, 4],
      maxPagesPerSlice: 4
    });

    expect(calls()).toBe(3);
    expect(result.splitRetried).toBe(true);
    expect(result.failures).toHaveLength(0);
    expect(result.texts.map((item) => [item.page, item.text])).toEqual([
      [1, 'C1'],
      [2, 'C2'],
      [3, 'C3'],
      [4, 'C4']
    ]);
  });

  it('拆小后仍失败：整片页记为失败并带原始错误（不静默）', async () => {
    const store = makeStore();
    const secrets = new SecretStore();
    configureDeepSeek(store, secrets);
    const file = path.join(store.dataDir, 'pages-fail.pdf');
    await makeDigitalPdf(file, 4);
    const { calls } = captureFileFetch(() =>
      new Response(JSON.stringify({ error: { message: 'server error' } }), {
        status: 500,
        headers: { 'content-type': 'application/json' }
      })
    );

    const result = await runDeepSeekFileOcrPages({
      store,
      secrets,
      documentPath: file,
      pages: [1, 2, 3, 4],
      maxPagesPerSlice: 4
    });

    expect(calls()).toBe(3);
    expect(result.splitRetried).toBe(true);
    expect(result.texts).toHaveLength(0);
    const failedPages = result.failures.flatMap((failure) => failure.pages).sort((a, b) => a - b);
    expect(failedPages).toEqual([1, 2, 3, 4]);
    expect(result.failures[0]?.error.message).toMatch(/DeepSeek OCR 识别失败：HTTP 500/);
  });

  it('不可重试错误（401）不拆小、直接按失败回报', async () => {
    const store = makeStore();
    const secrets = new SecretStore();
    configureDeepSeek(store, secrets);
    const file = path.join(store.dataDir, 'pages-auth.pdf');
    await makeDigitalPdf(file, 3);
    const { calls } = captureFileFetch(() =>
      new Response(JSON.stringify({ error: { message: 'invalid api key' } }), {
        status: 401,
        headers: { 'content-type': 'application/json' }
      })
    );

    const result = await runDeepSeekFileOcrPages({
      store,
      secrets,
      documentPath: file,
      pages: [1, 2, 3]
    });

    expect(calls()).toBe(1);
    expect(result.splitRetried).toBe(false);
    expect(result.failures.flatMap((failure) => failure.pages)).toEqual([1, 2, 3]);
  });

  it('每次真实请求前都回调 beforeRequest（暂停/停止的生效粒度），每片结束回调 onBatch', async () => {
    const store = makeStore();
    const secrets = new SecretStore();
    configureDeepSeek(store, secrets);
    const file = path.join(store.dataDir, 'pages-order.pdf');
    await makeDigitalPdf(file, 3);
    const texts = ['D1', 'D2', 'D3'];
    let call = 0;
    vi.stubGlobal('fetch', async () => {
      call += 1;
      return pagesResponse([texts[call - 1] ?? 'X']);
    });
    const order: string[] = [];
    const batches: DeepSeekFileOcrBatch[] = [];

    await runDeepSeekFileOcrPages({
      store,
      secrets,
      documentPath: file,
      pages: [1, 2, 3],
      maxPagesPerSlice: 1,
      beforeRequest: (pages) => {
        order.push('before:' + pages.join(','));
      },
      onBatch: (batch) => {
        batches.push(batch);
        order.push('batch:' + batch.pages.join(','));
      }
    });

    expect(order).toEqual(['before:1', 'batch:1', 'before:2', 'batch:2', 'before:3', 'batch:3']);
    expect(batches).toHaveLength(3);
  });
});

describe('DeepSeek OCR 整本任务（文件级 + 文本层跳过）', () => {
  it('文本层够用的页不发请求；扫描页只把需要识别的页组成分片并落库', async () => {
    const store = makeStore();
    const secrets = new SecretStore();
    configureDeepSeek(store, secrets);
    saveParsingConfig(store, secrets, { mode: 'deepseek_ocr' });
    const { buildServer } = await import('../src/server.js');
    const server = buildServer({ token: 'deepseek-file-token', version: 'test', store, secrets });
    const headers = { 'x-studianda-token': 'deepseek-file-token' };
    const waitForJob = async (documentId: string): Promise<BookOcrJobRecord> => {
      const deadline = Date.now() + 15_000;
      for (;;) {
        const response = await server.inject({
          method: 'GET',
          url: `/api/v1/documents/${documentId}/ocr/book`,
          headers
        });
        const job = response.json() as BookOcrJobRecord;
        if (!['queued', 'running', 'paused', 'cancelling'].includes(job.state)) return job;
        if (Date.now() > deadline) throw new Error('等待整本 OCR 超时：' + job.state);
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    };
    try {
      // 1) 数字版：文本层够用 → 不发任何请求，直接完成。
      const digitalFile = path.join(store.dataDir, 'digital.pdf');
      await makeDigitalPdf(digitalFile, 2);
      const digital = await store.importDocument(digitalFile);
      const digitalFetch = vi.fn(async () => pagesResponse(['should not be called']));
      vi.stubGlobal('fetch', digitalFetch);
      const digitalStart = await server.inject({
        method: 'POST',
        url: `/api/v1/documents/${digital.id}/ocr/book/start`,
        headers,
        payload: {}
      });
      expect(digitalStart.statusCode).toBe(200);
      const digitalDone = await waitForJob(digital.id);
      expect(digitalDone.state).toBe('done');
      expect(digitalDone.done).toBe(0);
      expect(digitalDone.skipped).toBe(2);
      expect(digitalFetch).not.toHaveBeenCalled();

      // 2) 扫描件：一页分片请求，返回文字按分片内页序映射回原始页并落库。
      const scannedFile = path.join(store.dataDir, 'scanned.pdf');
      await makeScannedPdf(scannedFile, 2);
      const scanned = await store.importDocument(scannedFile);
      const { requests, calls } = captureFileFetch(() =>
        pagesResponse(['扫描第一页文字', '扫描第二页文字'])
      );
      const scannedStart = await server.inject({
        method: 'POST',
        url: `/api/v1/documents/${scanned.id}/ocr/book/start`,
        headers,
        payload: {}
      });
      expect(scannedStart.statusCode).toBe(200);
      const scannedDone = await waitForJob(scanned.id);
      expect(scannedDone.state).toBe('done');
      expect(scannedDone.done).toBe(2);
      expect(scannedDone.failed).toBe(0);
      expect(calls()).toBe(1);
      expect(requests[0]?.body.get('purpose')).toBe('text_recognition');
      expect(store.getPageEdit(scanned.id, 1)?.origin).toBe('ocr');
      expect(store.getPageText(scanned.id, 1)).toContain('扫描第一页文字');
      expect(store.getPageText(scanned.id, 2)).toContain('扫描第二页文字');
    } finally {
      await server.close();
    }
  });

  it('停止在途整本任务会中止正在上传的分片请求，任务收尾为已取消', async () => {
    const store = makeStore();
    const secrets = new SecretStore();
    configureDeepSeek(store, secrets);
    saveParsingConfig(store, secrets, { mode: 'deepseek_ocr' });
    const { buildServer } = await import('../src/server.js');
    const server = buildServer({ token: 'deepseek-cancel-token', version: 'test', store, secrets });
    const headers = { 'x-studianda-token': 'deepseek-cancel-token' };
    try {
      const scannedFile = path.join(store.dataDir, 'scanned-cancel.pdf');
      await makeScannedPdf(scannedFile, 1);
      const scanned = await store.importDocument(scannedFile);
      let requestStarted: (() => void) | null = null;
      const started = new Promise<void>((resolve) => {
        requestStarted = resolve;
      });
      vi.stubGlobal('fetch', (_url: string | URL | Request, init?: RequestInit) => {
        requestStarted?.();
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
            { once: true }
          );
        });
      });
      const start = await server.inject({
        method: 'POST',
        url: `/api/v1/documents/${scanned.id}/ocr/book/start`,
        headers,
        payload: {}
      });
      const job = start.json() as BookOcrJobRecord;
      await started;
      const cancel = await server.inject({
        method: 'POST',
        url: `/api/v1/documents/${scanned.id}/ocr/book/${job.id}/cancel`,
        headers
      });
      expect(cancel.statusCode).toBe(200);
      const deadline = Date.now() + 15_000;
      let state = '';
      for (;;) {
        const current = await server.inject({
          method: 'GET',
          url: `/api/v1/documents/${scanned.id}/ocr/book`,
          headers
        });
        state = (current.json() as BookOcrJobRecord).state;
        if (['cancelled', 'failed', 'done'].includes(state)) break;
        if (Date.now() > deadline) throw new Error('等待取消超时：' + state);
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      expect(state).toBe('cancelled');
    } finally {
      await server.close();
    }
  });
});

describe('DeepSeek OCR 文本层选择', () => {
  it('数字版页归入 textLayerPages，扫描页归入 ocrPages', async () => {
    const store = makeStore();
    const digitalFile = path.join(store.dataDir, 'select-digital.pdf');
    await makeDigitalPdf(digitalFile, 1);
    const digital = await store.importDocument(digitalFile);
    const digitalSelection = selectPagesNeedingOcr(store, digital.id, [1]);
    expect(digitalSelection.textLayerPages).toEqual([1]);
    expect(digitalSelection.ocrPages).toEqual([]);

    const scannedFile = path.join(store.dataDir, 'select-scan.pdf');
    await makeScannedPdf(scannedFile, 1);
    const scanned = await store.importDocument(scannedFile);
    const scannedSelection = selectPagesNeedingOcr(store, scanned.id, [1]);
    expect(scannedSelection.ocrPages).toEqual([1]);
    expect(scannedSelection.textLayerPages).toEqual([]);
  });
});
