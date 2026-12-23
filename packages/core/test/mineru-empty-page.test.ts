import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { afterAll, describe, expect, it } from 'vitest';
import { acceptEmptyMineruPage } from '../src/ocr.js';
import { ocrOverview } from '../src/ocr-status.js';
import { Store } from '../src/store.js';

/**
 * MinerU 对空白页 / 纯图版页返回空 Markdown 不是「识别失败」。
 * 这里锁住两条口径：
 * - 页本来没有文字：按空页记一次识别（计入覆盖），否则整本 OCR 会反复重试、永远差几页；
 * - 页本来有文字（文本层/此前结果）：保留原文，不用空结果把它遮住。
 */
const dataDir = mkdtempSync(path.join(tmpdir(), 'studianda-mineru-empty-'));
const store = new Store(dataDir);
const rendered = { width: 800, height: 1200 };

async function makeBlankPdf(name: string, pageCount: number): Promise<string> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`mineru-empty-${name}`);
  for (let index = 0; index < pageCount; index += 1) pdf.addPage([400, 600]);
  const file = path.join(dataDir, name);
  writeFileSync(file, await pdf.save());
  return file;
}

afterAll(() => {
  store.close();
  rmSync(dataDir, { recursive: true, force: true });
});

describe('MinerU 空结果', () => {
  it('空白页：按「识别过、没有文字」落库并计入覆盖', async () => {
    const document = await store.importDocument(await makeBlankPdf('blank.pdf', 2));

    const result = acceptEmptyMineruPage(store, document.id, 1, rendered, 'mineru_agent');
    expect(result.engine).toBe('mineru_agent:empty');
    expect(result.text).toBe('');
    expect(store.getPageEdit(document.id, 1)?.origin).toBe('ocr');
    expect(store.getPageText(document.id, 1)).toBe('');

    const [status] = ocrOverview(store, [document.id]);
    expect(status).toMatchObject({ totalPages: 2, ocrPages: 1, blankPages: 1, pendingPages: 1 });
  });

  it('页本来有文字：保留原文，不写空结果遮住它', async () => {
    const document = await store.importDocument(await makeBlankPdf('native.pdf', 1));
    store.cacheOcrPage(document.id, 1, '文本层原本的文字', []);

    const result = acceptEmptyMineruPage(store, document.id, 1, rendered, 'mineru_online');
    expect(result.engine).toBe('text_layer');
    expect(result.text).toBe('文本层原本的文字');
    expect(store.getPageText(document.id, 1)).toBe('文本层原本的文字');

    const [status] = ocrOverview(store, [document.id]);
    expect(status).toMatchObject({ ocrPages: 1, blankPages: 0, status: 'complete' });
  });
});
