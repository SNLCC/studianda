import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { createCanvas } from '@napi-rs/canvas';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ModelProviderRecord } from '@studianda/shared';
import { Store } from '../src/store.js';
import { SecretStore } from '../src/secrets.js';
import { TranslationService } from '../src/translation-service.js';
import { recognizePage, recognizeRegion } from '../src/ocr.js';
import { saveParsingConfig } from '../src/parsing-config.js';
import {
  MODEL_TASKS_SETTINGS_KEY,
  PROVIDERS_SETTINGS_KEY,
  providerSecretName
} from '../src/model-providers.js';

const dirs: string[] = [];
function makeStore(): Store {
  const dir = mkdtempSync(path.join(tmpdir(), 'studianda-model-bindings-'));
  dirs.push(dir);
  return new Store(dir);
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // 清理失败不影响断言。
    }
  }
});

const provider: ModelProviderRecord = {
  id: 'deepseek',
  name: 'DeepSeek',
  base_url: 'https://api.deepseek.com',
  api_type: 'openai',
  auth_type: 'api_key',
  headers: {},
  models: [
    { id: 'deepseek-flash', name: 'DeepSeek Flash', capabilities: ['chat', 'vision'] }
  ]
};

function bind(store: Store, settings: Record<string, string>): void {
  store.updateSettings({
    [PROVIDERS_SETTINGS_KEY]: JSON.stringify([provider]),
    [MODEL_TASKS_SETTINGS_KEY]: JSON.stringify(settings)
  });
}

async function makePdf(store: Store): Promise<string> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const page = pdf.addPage([400, 600]);
  page.drawText('The library is open to all readers.', { x: 40, y: 520, size: 11, font });
  const file = path.join(tmpdir(), 'studianda-model-binding-' + Date.now() + '-' + Math.random() + '.pdf');
  writeFileSync(file, await pdf.save());
  const imported = await store.importDocument(file);
  return imported.id;
}

describe('model task bindings', () => {
  it('uses the provider model bound to translation instead of the legacy endpoint', async () => {
    const store = makeStore();
    const secrets = new SecretStore();
    const documentId = await makePdf(store);
    secrets.set(providerSecretName('deepseek'), 'sk-test');
    bind(store, { translation: 'deepseek|deepseek-flash' });

    const originalFetch = globalThis.fetch;
    const requests: Array<{ url: string; headers: Record<string, string> }> = [];
    vi.stubGlobal('fetch', async (url: string | URL | Request, init?: RequestInit) => {
      requests.push({
        url: String(url),
        headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>))
      });
      const user = JSON.parse(String(init?.body ?? '{}')) as {
        messages?: Array<{ content?: string }>;
      };
      const content = user.messages?.[1]?.content ?? '';
      const start = content.indexOf('[');
      const items = JSON.parse(content.slice(start)) as Array<{ id: string; text: string }>;
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify(items.map((item) => ({ id: item.id, text: '译：' + item.text })))
              }
            }
          ]
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    });
    try {
      const service = new TranslationService(store, secrets);
      service.start(documentId, { page: 1 });
      let state = service.getJob(documentId);
      for (let index = 0; index < 80; index += 1) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        state = service.getJob(documentId);
        if (state.status !== 'running') break;
      }
      expect(state.status).toBe('done');
      expect(requests[0]?.url).toBe('https://api.deepseek.com/chat/completions');
      expect(requests[0]?.headers.authorization).toBe('Bearer sk-test');
      expect(store.listTranslationSegments(documentId, 1).length).toBeGreaterThan(0);
    } finally {
      vi.stubGlobal('fetch', originalFetch);
    }
  });

  it('recognizes a page with the bound vision model and sends the page image', async () => {
    const store = makeStore();
    const secrets = new SecretStore();
    const documentId = await makePdf(store);
    secrets.set(providerSecretName('deepseek'), 'sk-vision');
    bind(store, { vision: 'deepseek|deepseek-flash' });
    saveParsingConfig(store, secrets, { mode: 'provider_vision' });

    const originalFetch = globalThis.fetch;
    const requests: Array<{ url: string; body: string; headers: Record<string, string> }> = [];
    vi.stubGlobal('fetch', async (url: string | URL | Request, init?: RequestInit) => {
      requests.push({
        url: String(url),
        body: String(init?.body ?? ''),
        headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>))
      });
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: 'The library is open.\nA second line.' } }]
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    });
    try {
      const result = await recognizePage(store, secrets, documentId, 1, 2);
      expect(result.text).toContain('The library is open.');
      expect(result.engine).toBe('provider_vision:deepseek-flash');
      expect(result.image.width).toBeGreaterThan(0);
      expect(requests[0]?.url).toBe('https://api.deepseek.com/chat/completions');
      expect(requests[0]?.headers.authorization).toBe('Bearer sk-vision');
      expect(requests[0]?.body).toContain('data:image/png;base64,');
    } finally {
      vi.stubGlobal('fetch', originalFetch);
    }
  });
});

describe('region recognition binding', () => {
  it('uses the selection recognition model for cropped regions', async () => {
    const store = makeStore();
    const secrets = new SecretStore();
    // 扫描件：页面只有图像、没有文本层，确保走模型视觉而不是文本层。
    const pdf = await PDFDocument.create();
    const canvas = createCanvas(400, 600);
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, 400, 600);
    context.fillStyle = '#111';
    context.font = '18px sans-serif';
    context.fillText('Scanned region text', 40, 120);
    const png = await canvas.encode('png');
    const image = await pdf.embedPng(png);
    const page = pdf.addPage([400, 600]);
    page.drawImage(image, { x: 0, y: 0, width: 400, height: 600 });
    const file = path.join(tmpdir(), 'studianda-region-binding-' + Date.now() + '.pdf');
    writeFileSync(file, await pdf.save());
    const imported = await store.importDocument(file);
    secrets.set(providerSecretName('deepseek'), 'sk-region');
    bind(store, { region: 'deepseek|deepseek-flash' });

    const originalFetch = globalThis.fetch;
    const requests: string[] = [];
    vi.stubGlobal('fetch', async (_url: string | URL | Request, init?: RequestInit) => {
      requests.push(String(init?.body ?? ''));
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'Scanned region text' } }] }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    });
    try {
      const result = await recognizeRegion(
        store,
        imported.id,
        1,
        { x0: 0.05, y0: 0.1, x1: 0.9, y1: 0.3 },
        undefined,
        secrets
      );
      expect(result.text).toBe('Scanned region text');
      expect(result.engine).toBe('provider_vision:deepseek-flash');
      expect(requests[0]).toContain('data:image/png;base64,');
    } finally {
      vi.stubGlobal('fetch', originalFetch);
    }
  });
});
