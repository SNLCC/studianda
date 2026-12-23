import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { createCanvas } from '@napi-rs/canvas';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ModelProviderRecord } from '@studianda/shared';
import { Store } from '../src/store.js';
import { SecretStore } from '../src/secrets.js';
import { recognizePage, recognizeRegion } from '../src/ocr.js';
import {
  checkParsingService,
  getParsingConfig,
  saveParsingConfig
} from '../src/parsing-config.js';
import { findDeepSeekOcrProvider, stripDeepSeekOcrMarkers } from '../src/deepseek-ocr.js';
import { PROVIDERS_SETTINGS_KEY, providerSecretName } from '../src/model-providers.js';

const originalFetch = globalThis.fetch;
const dirs: string[] = [];

function makeStore(): Store {
  const dir = mkdtempSync(path.join(tmpdir(), 'studianda-deepseek-ocr-'));
  dirs.push(dir);
  return new Store(dir);
}

afterEach(() => {
  vi.stubGlobal('fetch', originalFetch);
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

/** 写入一条 DeepSeek 服务商配置与密钥（与「设置 → 模型服务」落盘后的形态一致）。 */
function configureDeepSeek(
  store: Store,
  secrets: SecretStore,
  options: { baseUrl?: string; key?: string | null } = {}
): void {
  const provider: ModelProviderRecord = {
    ...deepseekProvider,
    base_url: options.baseUrl ?? deepseekProvider.base_url
  };
  store.updateSettings({ [PROVIDERS_SETTINGS_KEY]: JSON.stringify([provider]) });
  if (options.key !== null) {
    secrets.set(providerSecretName('deepseek'), options.key ?? 'sk-deepseek-ocr');
  }
}

/** 数字版 PDF：有文本层，用于确认文本层仍优先、不发生上传。 */
async function makeDigitalPdf(store: Store): Promise<string> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const page = pdf.addPage([400, 600]);
  page.drawText('The library is open to all readers.', { x: 40, y: 520, size: 11, font });
  const file = path.join(
    tmpdir(),
    'studianda-deepseek-ocr-digital-' + Date.now() + '-' + Math.random() + '.pdf'
  );
  writeFileSync(file, await pdf.save());
  const imported = await store.importDocument(file);
  return imported.id;
}

/** 扫描件 PDF：整页只有一张图、没有文本层，确保走 OCR 而不是文本层。 */
async function makeScannedPdf(store: Store): Promise<string> {
  const pdf = await PDFDocument.create();
  const canvas = createCanvas(400, 600);
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, 400, 600);
  context.fillStyle = '#111';
  context.font = '18px sans-serif';
  context.fillText('Scanned region text', 40, 120);
  const image = await pdf.embedPng(await canvas.encode('png'));
  const page = pdf.addPage([400, 600]);
  page.drawImage(image, { x: 0, y: 0, width: 400, height: 600 });
  const file = path.join(
    tmpdir(),
    'studianda-deepseek-ocr-scan-' + Date.now() + '-' + Math.random() + '.pdf'
  );
  writeFileSync(file, await pdf.save());
  const imported = await store.importDocument(file);
  return imported.id;
}

interface CapturedRequest {
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

function ocrJsonResponse(text: string, finishReason = 'stop'): Response {
  return new Response(
    JSON.stringify({
      pages: [{ index: 0, text, finish_reason: finishReason }],
      usage: {}
    }),
    { status: 200, headers: { 'content-type': 'application/json' } }
  );
}

function captureFetch(requests: CapturedRequest[], response: () => Response): void {
  vi.stubGlobal('fetch', async (url: string | URL | Request, init?: RequestInit) => {
    requests.push({
      url: String(url),
      headers: Object.fromEntries(
        Object.entries((init?.headers ?? {}) as Record<string, string>)
      ),
      body: init?.body
    });
    return response();
  });
}

describe('DeepSeek OCR 标记清理', () => {
  it('剥掉 <|ref|>/<|box|> 标记与残留的 0–1000 坐标', () => {
    const raw =
      '<|ref|>第一章 绪论<|/ref|><|box|>[[12,34,56,78]]<|/box|>\n\n\n' +
      '正文 <|ref|>引文<|/ref|>';
    expect(stripDeepSeekOcrMarkers(raw)).toBe('第一章 绪论\n\n正文 引文');
  });

  it('兼容全角竖线写法，且不误删普通方括号引用', () => {
    expect(stripDeepSeekOcrMarkers('<｜ref｜>全角<｜/ref｜> [1,2] [[1,2]]')).toBe(
      '全角 [1,2] [[1,2]]'
    );
  });

  it('只有标记时清洗为空串（不把标记当成文字落库）', () => {
    expect(stripDeepSeekOcrMarkers('<|ref|><|/ref|><|box|>[[1,2,3,4]]<|/box|>')).toBe('');
  });
});

describe('DeepSeek OCR 识别设置', () => {
  it('默认仍是本机 local，第五种方式与选区开关默认关闭（兼容旧配置）', () => {
    const store = makeStore();
    const secrets = new SecretStore();
    try {
      const config = getParsingConfig(store, secrets);
      expect(config.mode).toBe('local');
      expect(config.region_deepseek_ocr).toBe(false);
      // 旧版本可能留下未知 mode：读取侧按 local 处理，行为与升级前一致。
      store.updateSettings({ 'parsing.mode': 'vision' });
      expect(getParsingConfig(store, secrets).mode).toBe('local');
    } finally {
      store.close();
    }
  });

  it('保存/回读 deepseek_ocr 与选区开关，未填 DeepSeek Key 也能先保存', () => {
    const store = makeStore();
    const secrets = new SecretStore();
    try {
      const saved = saveParsingConfig(store, secrets, { mode: 'deepseek_ocr' });
      expect(saved).toMatchObject({ mode: 'deepseek_ocr', region_deepseek_ocr: false });
      saveParsingConfig(store, secrets, { region_deepseek_ocr: true });
      expect(getParsingConfig(store, secrets)).toMatchObject({
        mode: 'deepseek_ocr',
        region_deepseek_ocr: true
      });
      saveParsingConfig(store, secrets, { region_deepseek_ocr: false });
      expect(getParsingConfig(store, secrets)).toMatchObject({
        mode: 'deepseek_ocr',
        region_deepseek_ocr: false
      });
    } finally {
      store.close();
    }
  });

  it('自检：没有 DeepSeek Key 不可用，配置后指向 /v1/tools/ocr', () => {
    const store = makeStore();
    const secrets = new SecretStore();
    try {
      saveParsingConfig(store, secrets, { mode: 'deepseek_ocr' });
      expect(checkParsingService(store, secrets)).toMatchObject({
        mode: 'deepseek_ocr',
        ok: false
      });
      configureDeepSeek(store, secrets);
      expect(checkParsingService(store, secrets)).toMatchObject({
        mode: 'deepseek_ocr',
        ok: true,
        url: 'https://api.deepseek.com/v1/tools/ocr'
      });
    } finally {
      store.close();
    }
  });
});

describe('DeepSeek 服务商解析（复用模型服务密钥）', () => {
  it('Base URL 指向 deepseek.com 且已保存 Key 时可用，接口由 origin 拼出', () => {
    const store = makeStore();
    const secrets = new SecretStore();
    try {
      configureDeepSeek(store, secrets, { baseUrl: 'https://api.deepseek.com/v1' });
      const provider = findDeepSeekOcrProvider(store, secrets);
      expect(provider).not.toBeNull();
      expect(provider?.providerId).toBe('deepseek');
      expect(provider?.apiKey).toBe('sk-deepseek-ocr');
      expect(provider?.endpoint).toBe('https://api.deepseek.com/v1/tools/ocr');
    } finally {
      store.close();
    }
  });

  it('没有 DeepSeek Key 或服务商不指向 deepseek.com 时返回 null', () => {
    const store = makeStore();
    const secrets = new SecretStore();
    try {
      configureDeepSeek(store, secrets, { key: null });
      expect(findDeepSeekOcrProvider(store, secrets)).toBeNull();
      store.updateSettings({
        [PROVIDERS_SETTINGS_KEY]: JSON.stringify([
          { ...deepseekProvider, id: 'other', base_url: 'https://api.example.com/v1' }
        ])
      });
      secrets.set(providerSecretName('other'), 'sk-other');
      expect(findDeepSeekOcrProvider(store, secrets)).toBeNull();
    } finally {
      store.close();
    }
  });
});

describe('DeepSeek OCR 整页识别', () => {
  it('上传页面 PNG 到 /v1/tools/ocr，清理标记后写入现有页文字缓存', async () => {
    const store = makeStore();
    const secrets = new SecretStore();
    const documentId = await makeDigitalPdf(store);
    configureDeepSeek(store, secrets);
    saveParsingConfig(store, secrets, { mode: 'deepseek_ocr' });
    const requests: CapturedRequest[] = [];
    captureFetch(requests, () =>
      ocrJsonResponse(
        '<|ref|>The library is open<|/ref|><|box|>[[1,2,3,4]]<|/box|>\nto all readers'
      )
    );

    const result = await recognizePage(store, secrets, documentId, 1, 2);

    expect(result.engine).toBe('deepseek_ocr');
    expect(result.text).toBe('The library is open\nto all readers');
    expect(result.lines).toEqual([]);
    expect(result.image.width).toBeGreaterThan(0);
    expect(requests[0]?.url).toBe('https://api.deepseek.com/v1/tools/ocr');
    expect(requests[0]?.headers.authorization).toBe('Bearer sk-deepseek-ocr');
    const form = requests[0]?.body as FormData;
    expect(form).toBeInstanceOf(FormData);
    expect(form.get('purpose')).toBe('text_recognition');
    const file = form.get('file');
    expect(file).toBeInstanceOf(Blob);
    expect((file as Blob).size).toBeGreaterThan(0);
    // 复用现有落库路径：page_edits(origin=ocr)，检索/引用直接可用。
    expect(store.getPageEdit(documentId, 1)?.origin).toBe('ocr');
    expect(store.getPageText(documentId, 1)).toContain('The library is open');
  });

  it('缺少 DeepSeek Key 时给出指向「模型服务」的错误，不静默成功', async () => {
    const store = makeStore();
    const secrets = new SecretStore();
    const documentId = await makeDigitalPdf(store);
    configureDeepSeek(store, secrets, { key: null });
    saveParsingConfig(store, secrets, { mode: 'deepseek_ocr' });
    const fetchSpy = vi.fn(async () => ocrJsonResponse('should not be called'));
    vi.stubGlobal('fetch', fetchSpy);

    await expect(recognizePage(store, secrets, documentId, 1, 2)).rejects.toThrow(
      /DeepSeek API Key/
    );
    expect(fetchSpy).not.toHaveBeenCalled();
    // 没有写 OCR 缓存（页文字仍是 PDF 原生文本层，不是模型结果）。
    expect(store.getPageEdit(documentId, 1)).toBeNull();
  });

  it('HTTP 错误不静默成功：抛错、不落库、把真实原因写进现有错误日志', async () => {
    const store = makeStore();
    const secrets = new SecretStore();
    const documentId = await makeDigitalPdf(store);
    configureDeepSeek(store, secrets);
    saveParsingConfig(store, secrets, { mode: 'deepseek_ocr' });
    captureFetch([], () =>
      new Response(JSON.stringify({ error: { message: 'model overloaded' } }), {
        status: 500,
        headers: { 'content-type': 'application/json' }
      })
    );

    await expect(recognizePage(store, secrets, documentId, 1, 2)).rejects.toThrow(
      /DeepSeek OCR 识别失败：HTTP 500/
    );
    expect(store.getPageEdit(documentId, 1)).toBeNull();
    const log = readFileSync(path.join(store.dataDir, 'application.log'), 'utf8');
    expect(log).toContain('ocr:page:deepseek_ocr');
  });

  it('网络失败给出可操作提示（不当作空页成功）', async () => {
    const store = makeStore();
    const secrets = new SecretStore();
    const documentId = await makeDigitalPdf(store);
    configureDeepSeek(store, secrets);
    saveParsingConfig(store, secrets, { mode: 'deepseek_ocr' });
    vi.stubGlobal('fetch', async () => {
      throw new Error('ECONNREFUSED');
    });

    await expect(recognizePage(store, secrets, documentId, 1, 2)).rejects.toThrow(
      /DeepSeek OCR 网络请求失败/
    );
    expect(store.getPageEdit(documentId, 1)).toBeNull();
  });
});

describe('DeepSeek OCR 选区识别开关', () => {
  it('开启后把选区裁图发给同一 OCR API，并走现有 addVisualChunk 落库', async () => {
    const store = makeStore();
    const secrets = new SecretStore();
    const documentId = await makeScannedPdf(store);
    configureDeepSeek(store, secrets);
    saveParsingConfig(store, secrets, { region_deepseek_ocr: true });
    const requests: CapturedRequest[] = [];
    captureFetch(requests, () => ocrJsonResponse('<|ref|>Scanned region text<|/ref|>'));

    const result = await recognizeRegion(
      store,
      documentId,
      1,
      { x0: 0.05, y0: 0.05, x1: 0.95, y1: 0.5 },
      undefined,
      secrets
    );

    expect(result.text).toBe('Scanned region text');
    expect(result.engine).toBe('deepseek_ocr');
    expect(requests[0]?.url).toBe('https://api.deepseek.com/v1/tools/ocr');
    const form = requests[0]?.body as FormData;
    expect(form).toBeInstanceOf(FormData);
    expect(form.get('purpose')).toBe('text_recognition');
    expect((form.get('file') as Blob).size).toBeGreaterThan(0);
    expect(
      store.listChunks(documentId).some((chunk) => chunk.text === 'Scanned region text')
    ).toBe(true);
  });

  it('默认关闭时不调用 DeepSeek（仍走原路径：语言包缺失时报本机 OCR 错误）', async () => {
    const store = makeStore();
    const secrets = new SecretStore();
    const documentId = await makeScannedPdf(store);
    configureDeepSeek(store, secrets);
    saveParsingConfig(store, secrets, { region_deepseek_ocr: false });
    const fetchSpy = vi.fn(async () => ocrJsonResponse('should not be called'));
    vi.stubGlobal('fetch', fetchSpy);

    await expect(
      recognizeRegion(store, documentId, 1, { x0: 0.05, y0: 0.05, x1: 0.95, y1: 0.5 }, undefined, secrets)
    ).rejects.toThrow(/本机 OCR/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('数字版 PDF 仍优先取文本层：开启开关也不上传选区图像', async () => {
    const store = makeStore();
    const secrets = new SecretStore();
    const documentId = await makeDigitalPdf(store);
    configureDeepSeek(store, secrets);
    saveParsingConfig(store, secrets, { region_deepseek_ocr: true });
    const fetchSpy = vi.fn(async () => ocrJsonResponse('should not be called'));
    vi.stubGlobal('fetch', fetchSpy);

    const result = await recognizeRegion(
      store,
      documentId,
      1,
      { x0: 0, y0: 0, x1: 0.9, y1: 0.3 },
      undefined,
      secrets
    );

    expect(result.engine).toBe('text_layer');
    expect(result.text).toContain('The library is open');
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
