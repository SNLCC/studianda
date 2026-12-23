import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PDFDocument, PDFName } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer } from '../src/server.js';
import { SecretStore } from '../src/secrets.js';
import { Store } from '../src/store.js';

const token = 'test-token';
const dataDir = mkdtempSync(path.join(tmpdir(), 'studianda-core-'));
const TEST_PDF =
  process.env.STUDIANDA_TEST_PDF ??
  path.resolve(import.meta.dirname, 'fixtures/sample-paper.pdf');
const store = new Store(dataDir);
const secrets = new SecretStore();
const server = buildServer({ token, version: 'test-version', store, secrets });

afterAll(async () => {
  await server.close();
  store.close();
  rmSync(dataDir, { recursive: true, force: true });
});

async function makePdf(text = 'Hello'): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([300, 400]);
  page.drawText(text, { x: 50, y: 350, size: 24 });
  return pdf.save();
}

async function makeMultiPagePdf(texts: string[]): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  for (const text of texts) {
    const page = pdf.addPage([300, 400]);
    page.drawText(text, { x: 40, y: 340, size: 14 });
  }
  return pdf.save();
}

async function makeTextHeavyPdf(texts: string[]): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  for (const text of texts) {
    const page = pdf.addPage([420, 594]);
    const words = text.split(/\s+/);
    let line = '';
    let y = 560;
    for (const word of words) {
      if (`${line} ${word}`.length > 70) {
        page.drawText(line, { x: 30, y, size: 10 });
        y -= 12;
        line = word;
      } else {
        line = line ? `${line} ${word}` : word;
      }
      if (y < 30) break;
    }
    if (line && y >= 30) page.drawText(line, { x: 30, y, size: 10 });
  }
  return pdf.save();
}

function headers(): Record<string, string> {
  return { 'x-studianda-token': token };
}

function multipartPdf(
  bytes: Uint8Array,
  filename = 'upload.pdf'
): { payload: Buffer; contentType: string } {
  const boundary = '----studianda-test-boundary';
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\n` +
      'Content-Type: application/pdf\r\n\r\n',
    'utf8'
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
  return {
    payload: Buffer.concat([head, Buffer.from(bytes), tail]),
    contentType: `multipart/form-data; boundary=${boundary}`
  };
}

describe('core health endpoint', () => {
  it('rejects requests without the launch token', async () => {
    const response = await server.inject({ method: 'GET', url: '/api/v1/health' });
    expect(response.statusCode).toBe(401);
  });

  it('returns the health payload with the launch token', async () => {
    const response = await server.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: headers()
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      application: 'studianda',
      version: 'test-version',
      api_version: 1,
      closing: false
    });
  });

  it('rejects a foreign Host header', async () => {
    const response = await server.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { ...headers(), host: 'evil.test' }
    });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: 'forbidden', message: 'Invalid host' });
  });

  it('rejects a foreign Origin', async () => {
    const response = await server.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { ...headers(), origin: 'https://evil.test' }
    });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: 'forbidden', message: 'Invalid origin' });
  });

  it('echoes a valid localhost origin instead of *', async () => {
    const response = await server.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { ...headers(), origin: 'http://localhost:5173' }
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers['access-control-allow-origin']).toBe(
      'http://localhost:5173'
    );
    expect(String(response.headers.vary ?? '')).toContain('origin');
  });

  it('accepts the Electron file origin (null) and echoes it', async () => {
    const response = await server.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { ...headers(), origin: 'null' }
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers['access-control-allow-origin']).toBe('null');
  });

  it('answers an OPTIONS preflight for an allowed origin without a token', async () => {
    const response = await server.inject({
      method: 'OPTIONS',
      url: '/api/v1/documents',
      headers: { origin: 'http://127.0.0.1:5173' }
    });
    expect(response.statusCode).toBe(204);
    expect(response.headers['access-control-allow-origin']).toBe(
      'http://127.0.0.1:5173'
    );
  });

  it('answers an OPTIONS preflight for the Electron null origin', async () => {
    const response = await server.inject({
      method: 'OPTIONS',
      url: '/api/v1/documents',
      headers: { origin: 'null' }
    });
    expect(response.statusCode).toBe(204);
    expect(response.headers['access-control-allow-origin']).toBe('null');
    expect(String(response.headers['access-control-allow-headers'] ?? '')).toContain(
      'x-studianda-token'
    );
  });

  it('rejects an OPTIONS preflight from a foreign origin', async () => {
    const response = await server.inject({
      method: 'OPTIONS',
      url: '/api/v1/documents',
      headers: { origin: 'https://evil.test' }
    });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: 'forbidden', message: 'Invalid origin' });
  });

  it('keeps accepting requests without Origin (inject / native clients)', async () => {
    const response = await server.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: headers()
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('documents and annotations', () => {
  it('imports a PDF, lists it and streams its file', async () => {
    const pdfPath = path.join(dataDir, 'sample.pdf');
    writeFileSync(pdfPath, await makePdf());

    const imported = await server.inject({
      method: 'POST',
      url: '/api/v1/documents/import',
      headers: headers(),
      payload: { path: pdfPath }
    });
    expect(imported.statusCode).toBe(200);
    const document = imported.json() as { id: string; pages: number; name: string };
    expect(document.pages).toBe(1);
    expect(document.name).toBe('sample.pdf');

    const list = await server.inject({
      method: 'GET',
      url: '/api/v1/documents',
      headers: headers()
    });
    expect(list.statusCode).toBe(200);
    expect(list.json()).toHaveLength(1);

    const file = await server.inject({
      method: 'GET',
      url: `/api/v1/documents/${document.id}/file`,
      headers: headers()
    });
    expect(file.statusCode).toBe(200);
    expect(file.headers['content-type']).toContain('application/pdf');

  });

  it('stores, updates and soft-deletes page annotations', async () => {
    const list = await server.inject({
      method: 'GET',
      url: '/api/v1/documents',
      headers: headers()
    });
    const documentId = (list.json() as Array<{ id: string }>)[0]?.id;
    expect(documentId).toBeTruthy();

    const created = await server.inject({
      method: 'POST',
      url: '/api/v1/annotations',
      headers: headers(),
      payload: {
        documentId,
        page: 1,
        quote: 'Hello',
        content: '第一条批注',
        color: 'yellow'
      }
    });
    expect(created.statusCode).toBe(200);
    const annotation = created.json() as { id: string; content: string };
    expect(annotation.content).toBe('第一条批注');

    const updated = await server.inject({
      method: 'PATCH',
      url: `/api/v1/annotations/${annotation.id}`,
      headers: headers(),
      payload: { content: '改过的批注' }
    });
    expect(updated.json()).toMatchObject({ content: '改过的批注' });

    const listed = await server.inject({
      method: 'GET',
      url: `/api/v1/documents/${documentId}/annotations`,
      headers: headers()
    });
    expect(listed.json()).toHaveLength(1);

    const invalidSelection = await server.inject({
      method: 'POST',
      url: '/api/v1/annotations',
      headers: headers(),
      payload: {
        documentId,
        page: 1,
        quote: 'bad rect',
        rects: JSON.stringify([[0, 0, 1.2, 0.5]])
      }
    });
    expect(invalidSelection.statusCode).toBe(400);

    const selection = await server.inject({
      method: 'POST',
      url: '/api/v1/annotations',
      headers: headers(),
      payload: {
        documentId,
        page: 1,
        quote: '选中原文',
        content: '选中批注',
        rects: JSON.stringify([[0.1, 0.2, 0.3, 0.4]]),
        color: 'green',
        style: 'underline'
      }
    });
    expect(selection.statusCode).toBe(200);
    expect(selection.json()).toMatchObject({ color: 'green', style: 'underline' });

    const exported = await server.inject({
      method: 'GET',
      url: `/api/v1/documents/${documentId}/export`,
      headers: headers()
    });
    expect(exported.statusCode).toBe(200);
    // 导出是「单文件阅读笔记 HTML」（图片内联），不是 Markdown：此处锁定真实契约，
    // 避免文档/测试与路由实现再次漂移（README「支持哪些文件格式」同步说明）。
    expect(exported.headers['content-type']).toContain('text/html');
    expect(exported.headers['content-disposition']).toContain('reading-notes.html');
    expect(exported.body).toContain('选中原文');
    expect(exported.body).toContain('选中批注');

    const annotated = await server.inject({
      method: 'GET',
      url: `/api/v1/documents/${documentId}/annotated.pdf`,
      headers: headers()
    });
    expect(annotated.statusCode).toBe(200);
    expect(annotated.headers['content-type']).toContain('application/pdf');
    expect(Number(annotated.headers['x-studianda-placed'])).toBeGreaterThan(0);
    const payload = (annotated as unknown as { rawPayload: Buffer }).rawPayload;
    const outputPdf = await PDFDocument.load(payload);
    expect(outputPdf.getPage(0).node.lookup(PDFName.of('Annots'))).toBeTruthy();
    expect(payload.subarray(0, 5).toString('latin1')).toBe('%PDF-');

    const removed = await server.inject({
      method: 'DELETE',
      url: `/api/v1/annotations/${annotation.id}`,
      headers: headers()
    });
    expect(removed.statusCode).toBe(204);

    const afterDelete = await server.inject({
      method: 'GET',
      url: `/api/v1/documents/${documentId}/annotations`,
      headers: headers()
    });
    expect(afterDelete.json()).toHaveLength(1);
    expect(afterDelete.json()).toMatchObject([{ quote: '选中原文' }]);
  });
});

describe('generated navigation', () => {
  it('builds navigation, reports stale state after mask changes, and locates quotes', async () => {
    const list = await server.inject({
      method: 'GET',
      url: '/api/v1/documents',
      headers: headers()
    });
    const documentId = (list.json() as Array<{ id: string }>)[0]?.id;
    expect(documentId).toBeTruthy();

    const initial = await server.inject({
      method: 'GET',
      url: `/api/v1/documents/${documentId}/navigation/status`,
      headers: headers()
    });
    expect(initial.json()).toMatchObject({ state: 'missing' });

    const built = await server.inject({
      method: 'POST',
      url: `/api/v1/documents/${documentId}/navigation`,
      headers: headers()
    });
    expect(built.statusCode).toBe(200);
    expect(built.json()).toMatchObject({ state: 'ready' });
    expect((built.json() as { nodeCount: number }).nodeCount).toBeGreaterThan(0);

    const nodes = (
      await server.inject({
        method: 'GET',
        url: `/api/v1/documents/${documentId}/navigation`,
        headers: headers()
      })
    ).json() as Array<{ page: number; kind: string; label: string }>;
    expect(nodes[0]).toMatchObject({ page: 1 });
    expect(nodes[0]?.label).toBeTruthy();

    const structure = await server.inject({
      method: 'GET',
      url: `/api/v1/documents/${documentId}/structure`,
      headers: headers()
    });
    expect(structure.statusCode).toBe(200);

    const located = await server.inject({
      method: 'POST',
      url: `/api/v1/documents/${documentId}/quote-locate`,
      headers: headers(),
      payload: { page: 1, quote: 'Hello' }
    });
    expect(located.statusCode).toBe(200);
    const location = located.json() as {
      boxes: Array<{ bbox: number[]; text: string }>;
      page: number;
      method: string;
      corrected: boolean;
      message: string;
    };
    expect(location.boxes.length).toBeGreaterThan(0);
    expect(location.boxes[0]?.bbox.every((value) => value >= 0 && value <= 1)).toBe(
      true
    );

    const mask = await server.inject({
      method: 'POST',
      url: `/api/v1/documents/${documentId}/masks`,
      headers: headers(),
      payload: { page: 0, x0: 0, y0: 0, x1: 1, y1: 0.08 }
    });
    expect(mask.statusCode).toBe(200);
    expect((mask.json() as { page: number }).page).toBe(0);

    const stale = await server.inject({
      method: 'GET',
      url: `/api/v1/documents/${documentId}/navigation/status`,
      headers: headers()
    });
    expect(stale.json()).toMatchObject({ state: 'stale' });

    // 这条遮罩把全文都盖住了：按标题规则没有可用行时必须明确报错，
    // 不能以 0 条目录"生成成功"（用户报告 5：弹窗关闭、没有任何反馈）。
    const rebuilt = await server.inject({
      method: 'POST',
      url: `/api/v1/documents/${documentId}/navigation`,
      headers: headers()
    });
    expect(rebuilt.statusCode).toBe(400);
    expect(rebuilt.json()).toMatchObject({ error: 'bad_request' });
    expect((rebuilt.json() as { message: string }).message).toContain('按标题规则没有识别到任何目录条目');
    // 失败时不能覆盖已有目录：原节点仍在，状态是 failed（带错误原因）。
    expect(
      ((
        await server.inject({
          method: 'GET',
          url: `/api/v1/documents/${documentId}/navigation`,
          headers: headers()
        })
      ).json() as Array<unknown>).length
    ).toBeGreaterThan(0);

    const removed = await server.inject({
      method: 'DELETE',
      url: `/api/v1/documents/${documentId}/masks/${(mask.json() as { id: string }).id}`,
      headers: headers()
    });
    expect(removed.statusCode).toBe(204);

    process.env.STUDIANDA_NAV_SYNC_LIMIT = '0';
    try {
      const background = await server.inject({
        method: 'POST',
        url: `/api/v1/documents/${documentId}/navigation`,
        headers: headers()
      });
      expect(background.statusCode).toBe(200);
      expect(['building', 'ready']).toContain(
        (background.json() as { state: string }).state
      );
      let status = background.json() as { state: string };
      for (let attempt = 0; attempt < 30 && status.state === 'building'; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 20));
        const polled = await server.inject({
          method: 'GET',
          url: `/api/v1/documents/${documentId}/navigation/status`,
          headers: headers()
        });
        status = polled.json() as { state: string };
      }
      expect(status.state).toBe('ready');
    } finally {
      delete process.env.STUDIANDA_NAV_SYNC_LIMIT;
    }
  });
});

describe('notes', () => {
  it('creates, edits, exports, deletes and restores document notes', async () => {
    const list = await server.inject({
      method: 'GET',
      url: '/api/v1/documents',
      headers: headers()
    });
    const documentId = (list.json() as Array<{ id: string }>)[0]?.id;
    expect(documentId).toBeTruthy();

    const invalid = await server.inject({
      method: 'POST',
      url: '/api/v1/notes',
      headers: headers(),
      payload: { documentId, page: 99, content: '超范围' }
    });
    expect(invalid.statusCode).toBe(400);

    const created = await server.inject({
      method: 'POST',
      url: '/api/v1/notes',
      headers: headers(),
      payload: { documentId, page: 1, content: '第一条笔记' }
    });
    expect(created.statusCode).toBe(200);
    const note = created.json() as { id: string; page: number; content: string };
    expect(note).toMatchObject({ page: 1, content: '第一条笔记' });

    const updated = await server.inject({
      method: 'PATCH',
      url: `/api/v1/notes/${note.id}`,
      headers: headers(),
      payload: { page: 0, content: '改过的整篇笔记' }
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({ page: 0, content: '改过的整篇笔记' });

    const listed = await server.inject({
      method: 'GET',
      url: `/api/v1/documents/${documentId}/notes`,
      headers: headers()
    });
    expect(listed.json()).toHaveLength(1);

    const exported = await server.inject({
      method: 'GET',
      url: `/api/v1/documents/${documentId}/export`,
      headers: headers()
    });
    expect(exported.body).toContain('改过的整篇笔记');

    const removed = await server.inject({
      method: 'DELETE',
      url: `/api/v1/notes/${note.id}`,
      headers: headers()
    });
    expect(removed.statusCode).toBe(204);

    const afterDelete = await server.inject({
      method: 'GET',
      url: `/api/v1/documents/${documentId}/notes`,
      headers: headers()
    });
    expect(afterDelete.json()).toHaveLength(0);

    const restored = await server.inject({
      method: 'POST',
      url: `/api/v1/notes/${note.id}/restore`,
      headers: headers()
    });
    expect(restored.json()).toEqual({ ok: true });
  });
});

describe('settings', () => {
  it('merges string settings and persists them', async () => {
    const initial = await server.inject({
      method: 'GET',
      url: '/api/v1/settings',
      headers: headers()
    });
    // 迁移会写入资源索引统计（note_assets.*），其余设置初始为空。
    const before = initial.json() as Record<string, string>;
    expect(before.theme).toBeUndefined();
    expect(before.language).toBeUndefined();
    expect(before['note_assets.indexed_files']).toBe('0');

    const saved = await server.inject({
      method: 'PUT',
      url: '/api/v1/settings',
      headers: headers(),
      payload: { theme: 'dark', language: 'zh-CN' }
    });
    const expected = { ...before, language: 'zh-CN', theme: 'dark' };
    expect(saved.json()).toEqual(expected);

    const reloaded = await server.inject({
      method: 'GET',
      url: '/api/v1/settings',
      headers: headers()
    });
    expect(reloaded.json()).toEqual(expected);
  });

  it('accepts whitelisted UI preference keys written by the settings page', async () => {
    const saved = await server.inject({
      method: 'PUT',
      url: '/api/v1/settings',
      headers: headers(),
      payload: {
        'ui.fontSize': '15',
        'shortcut.nextPage': 'PageDown',
        'note_image.max_mb': '8'
      }
    });
    expect(saved.statusCode).toBe(200);
    const settings = saved.json() as Record<string, string>;
    expect(settings['ui.fontSize']).toBe('15');
    expect(settings['shortcut.nextPage']).toBe('PageDown');
    expect(settings['note_image.max_mb']).toBe('8');
  });

  it('rejects keys outside the whitelist with a clear Chinese error and writes nothing', async () => {
    const before = (
      await server.inject({ method: 'GET', url: '/api/v1/settings', headers: headers() })
    ).json() as Record<string, string>;
    const rejected = await server.inject({
      method: 'PUT',
      url: '/api/v1/settings',
      headers: headers(),
      payload: {
        // 凭据类键是这次白名单要挡住的主要目标。
        'platform.evil.api_key': 'sk-should-not-be-written',
        // 同一次请求里的合法键也不能被部分写入：整单拒绝。
        'ui.answerFontSize': '18'
      }
    });
    expect(rejected.statusCode).toBe(400);
    expect(String((rejected.json() as { message?: string }).message)).toContain(
      '不允许通过 /settings 写入设置项'
    );
    const after = (
      await server.inject({ method: 'GET', url: '/api/v1/settings', headers: headers() })
    ).json() as Record<string, string>;
    expect(after['platform.evil.api_key']).toBeUndefined();
    expect(after['ui.answerFontSize']).toBe(before['ui.answerFontSize']);
    expect(JSON.stringify(after)).not.toContain('sk-should-not-be-written');
  });
});

describe('large file confirmation', () => {
  it('warns instead of hard-rejecting, and imports after confirmation', async () => {
    const pdfPath = path.join(dataDir, 'large-warning.pdf');
    writeFileSync(pdfPath, await makePdf('Large file confirmation test'));
    process.env.STUDIANDA_LARGE_FILE_WARN_BYTES = '100';
    try {
      const pending = await server.inject({
        method: 'POST',
        url: '/api/v1/documents/import',
        headers: headers(),
        payload: { path: pdfPath }
      });
      expect(pending.statusCode).toBe(409);
      expect(pending.json()).toMatchObject({ error: 'confirmation_required' });
      expect((pending.json() as { details: { sizeBytes: number } }).details.sizeBytes).toBeGreaterThan(
        100
      );

      const confirmed = await server.inject({
        method: 'POST',
        url: '/api/v1/documents/import',
        headers: headers(),
        payload: { path: pdfPath, confirmLarge: true }
      });
      expect(confirmed.statusCode).toBe(200);
    } finally {
      delete process.env.STUDIANDA_LARGE_FILE_WARN_BYTES;
    }
  });
});

describe('multipart upload', () => {
  it('uploads a PDF with multipart and keeps the original filename', async () => {
    const pdf = await makePdf('Multipart upload text');
    const body = multipartPdf(pdf, '原始文件名.pdf');
    const response = await server.inject({
      method: 'POST',
      url: '/api/v1/documents',
      headers: { ...headers(), 'content-type': body.contentType },
      payload: body.payload
    });
    expect(response.statusCode).toBe(200);
    const document = response.json() as { name: string; id: string; chunks?: number };
    expect(document.name).toBe('原始文件名.pdf');
    expect(document.chunks).toBeGreaterThan(0);
  });

  it('requires confirmation for a large multipart upload and accepts it after confirmation', async () => {
    const pdf = await makePdf('Large multipart confirmation');
    const body = multipartPdf(pdf);
    process.env.STUDIANDA_LARGE_FILE_WARN_BYTES = '100';
    try {
      const pending = await server.inject({
        method: 'POST',
        url: '/api/v1/documents',
        headers: { ...headers(), 'content-type': body.contentType },
        payload: body.payload
      });
      expect(pending.statusCode).toBe(409);
      expect(pending.json()).toMatchObject({ error: 'confirmation_required' });

      const confirmed = await server.inject({
        method: 'POST',
        url: '/api/v1/documents',
        headers: {
          ...headers(),
          'content-type': body.contentType,
          'x-studianda-confirm-large': 'true'
        },
        payload: body.payload
      });
      expect(confirmed.statusCode).toBe(200);
    } finally {
      delete process.env.STUDIANDA_LARGE_FILE_WARN_BYTES;
    }
  });
});

describe('relink and span chunking', () => {
  it('replaces the PDF, rebuilds chunks, and keeps annotations', async () => {
    const oldPath = path.join(dataDir, 'relink-old.pdf');
    writeFileSync(oldPath, await makePdf('Old retrieval text'));
    const imported = await server.inject({
      method: 'POST',
      url: '/api/v1/documents/import',
      headers: headers(),
      payload: { path: oldPath }
    });
    const document = imported.json() as { id: string };
    expect(imported.statusCode).toBe(200);

    const annotation = await server.inject({
      method: 'POST',
      url: '/api/v1/annotations',
      headers: headers(),
      payload: { documentId: document.id, page: 1, content: '保留的批注' }
    });
    expect(annotation.statusCode).toBe(200);

    const newPath = path.join(dataDir, 'relink-new.pdf');
    writeFileSync(
      newPath,
      await makeMultiPagePdf([
        'New page one with retrieval and evidence.',
        'New page two with annotations and notes.'
      ])
    );
    const relinked = await server.inject({
      method: 'POST',
      url: `/api/v1/documents/${document.id}/relink`,
      headers: headers(),
      payload: { path: newPath }
    });
    expect(relinked.statusCode).toBe(200);
    expect(relinked.json()).toMatchObject({ pages: 2 });

    const annotations = await server.inject({
      method: 'GET',
      url: `/api/v1/documents/${document.id}/annotations`,
      headers: headers()
    });
    expect(annotations.json()).toHaveLength(1);

  });

  it('splits a long span into 1000-step / 1200-window chunks', async () => {
    const longText = 'retrieval '.repeat(220).trim();
    const pdf = await PDFDocument.create();
    const page = pdf.addPage([12000, 500]);
    page.drawText(longText, { x: 20, y: 240, size: 5 });
    const pdfPath = path.join(dataDir, 'long-chunks.pdf');
    writeFileSync(pdfPath, await pdf.save());
    const imported = await server.inject({
      method: 'POST',
      url: '/api/v1/documents/import',
      headers: headers(),
      payload: { path: pdfPath, confirmLarge: true }
    });
    const document = imported.json() as { id: string };
    expect(imported.statusCode).toBe(200);
    const chunks = store.listChunks(document.id);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((chunk) => chunk.text.length <= 1200)).toBe(true);
  });
});

describe('document lifecycle', () => {  it('renames, tags, trashes, restores and purges a document', async () => {
    const pdfPath = path.join(dataDir, 'lifecycle.pdf');
    writeFileSync(pdfPath, await makePdf('Lifecycle document'));

    const imported = await server.inject({
      method: 'POST',
      url: '/api/v1/documents/import',
      headers: headers(),
      payload: { path: pdfPath }
    });
    const document = imported.json() as { id: string; name: string };
    expect(imported.statusCode).toBe(200);
    expect(document.name).toBe('lifecycle.pdf');

    const renamed = await server.inject({
      method: 'PATCH',
      url: `/api/v1/documents/${document.id}`,
      headers: headers(),
      payload: { name: '重命名后的文献' }
    });
    expect(renamed.json()).toMatchObject({ name: '重命名后的文献' });

    const tagged = await server.inject({
      method: 'PUT',
      url: `/api/v1/documents/${document.id}/tags`,
      headers: headers(),
      payload: { tags: ['文献', '文献', '重要'] }
    });
    expect(tagged.json()).toEqual({ ok: true, tags: ['文献', '重要'] });

    const authored = await server.inject({
      method: 'PUT',
      url: `/api/v1/documents/${document.id}/author`,
      headers: headers(),
      payload: { author: '作者 A' }
    });
    expect(authored.json()).toMatchObject({ author: '作者 A' });

    const removed = await server.inject({
      method: 'DELETE',
      url: `/api/v1/documents/${document.id}`,
      headers: headers()
    });
    expect(removed.json()).toEqual({ ok: true });

    const active = await server.inject({
      method: 'GET',
      url: '/api/v1/documents',
      headers: headers()
    });
    expect((active.json() as Array<{ id: string }>).some((item) => item.id === document.id)).toBe(
      false
    );

    const trash = await server.inject({
      method: 'GET',
      url: '/api/v1/documents?trash=true',
      headers: headers()
    });
    expect((trash.json() as Array<{ id: string }>).some((item) => item.id === document.id)).toBe(
      true
    );

    const restored = await server.inject({
      method: 'POST',
      url: `/api/v1/documents/${document.id}/restore`,
      headers: headers()
    });
    expect(restored.json()).toEqual({ ok: true });

    await server.inject({
      method: 'DELETE',
      url: `/api/v1/documents/${document.id}`,
      headers: headers()
    });
    const mismatch = await server.inject({
      method: 'POST',
      url: `/api/v1/documents/${document.id}/purge`,
      headers: headers(),
      payload: { confirmName: '错误名称' }
    });
    expect(mismatch.statusCode).toBe(400);

    const purged = await server.inject({
      method: 'POST',
      url: `/api/v1/documents/${document.id}/purge`,
      headers: headers(),
      payload: { confirmName: '重命名后的文献' }
    });
    expect(purged.json()).toEqual({ ok: true });
    expect(store.getDocument(document.id)).toBeNull();
  });
});

describe('GET /api/v1/note-assets/:file（始终返回原图，忽略遗留预览）', () => {
  const assetDir = path.join(dataDir, 'note-assets');
  const sha = 'a'.repeat(64);
  const originalPng = Buffer.from('original-png-bytes-for-preview');
  const previewJpeg = Buffer.from('preview-jpeg-bytes');
  const attachmentPdf = Buffer.from('%PDF-1.7\nattachment-bytes');

  beforeAll(() => {
    // 模拟旧版遗留的 .preview.jpg：新路由不得再读取或返回预览。
    mkdirSync(assetDir, { recursive: true });
    writeFileSync(path.join(assetDir, `${sha}.png`), originalPng);
    writeFileSync(path.join(assetDir, `${sha}.preview.jpg`), previewJpeg);
    // 附件不应命中预览：即使存在 <stem>.preview.jpg 也必须返回原文件。
    writeFileSync(path.join(assetDir, 'attachment.pdf'), attachmentPdf);
    writeFileSync(path.join(assetDir, 'attachment.preview.jpg'), previewJpeg);
    // 只有原图、没有预览的旧数据必须能正常回退。
    writeFileSync(path.join(assetDir, 'no-preview.webp'), originalPng);
  });

  it('图片不带 original 时也返回原图字节与原始 image/png，不返回遗留预览', async () => {
    const response = await server.inject({
      method: 'GET',
      url: `/api/v1/note-assets/${sha}.png`,
      headers: headers()
    });
    expect(response.statusCode).toBe(200);
    expect(String(response.headers['content-type'])).toContain('image/png');
    expect(response.rawPayload).toEqual(originalPng);
    expect(response.rawPayload.equals(previewJpeg)).toBe(false);
  });

  it('图片带 original=1 时返回原图字节与原始 content-type', async () => {
    const response = await server.inject({
      method: 'GET',
      url: `/api/v1/note-assets/${sha}.png?original=1`,
      headers: headers()
    });
    expect(response.statusCode).toBe(200);
    expect(String(response.headers['content-type'])).toContain('image/png');
    expect(response.rawPayload).toEqual(originalPng);
  });

  it('没有遗留预览文件时同样返回原图', async () => {
    const response = await server.inject({
      method: 'GET',
      url: '/api/v1/note-assets/no-preview.webp',
      headers: headers()
    });
    expect(response.statusCode).toBe(200);
    expect(String(response.headers['content-type'])).toContain('image/webp');
    expect(response.rawPayload).toEqual(originalPng);
  });

  it('附件（pdf）即使有同名遗留预览也始终返回原文件', async () => {
    const response = await server.inject({
      method: 'GET',
      url: '/api/v1/note-assets/attachment.pdf',
      headers: headers()
    });
    expect(response.statusCode).toBe(200);
    expect(String(response.headers['content-type'])).toContain('application/octet-stream');
    expect(response.rawPayload).toEqual(attachmentPdf);
  });
});

describe('GET /api/v1/note-assets/provenance', () => {
  it('列表路由不被 :file 截获：返回 assets 数组（无带标识资源时为空）', async () => {
    const response = await server.inject({
      method: 'GET',
      url: '/api/v1/note-assets/provenance',
      headers: headers()
    });
    expect(response.statusCode).toBe(200);
    expect(Array.isArray((response.json() as { assets: unknown[] }).assets)).toBe(true);
  });
});

describe('POST /api/v1/note-assets（大图入口）', () => {
  it('bodyLimit 提到约 72MB：40MB data URL 不再 413，而是进入图片校验返回中文 400', async () => {
    // 40MB 字符的 data URL 已超过旧 32MB bodyLimit。新上限按「安全上限 50MB 原图经 base64
    // 约 66.7MB」留到 72MB，因此超大但格式非法的内容应进入业务校验（400）而不是被 413 拒收。
    const payload = `data:image/png;base64,${'A'.repeat(40 * 1024 * 1024)}`;
    const response = await server.inject({
      method: 'POST',
      url: '/api/v1/note-assets',
      headers: headers(),
      payload: { dataUrl: payload }
    });
    expect(response.statusCode).not.toBe(413);
    expect(response.statusCode).toBe(400);
    expect((response.json() as { message: string }).message).toContain('不是有效');
  });
});
