import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { searchOrder } from '../src/citation.js';
import { Store } from '../src/store.js';

const dataDir = mkdtempSync(path.join(tmpdir(), 'studianda-citation-locate-'));
const store = new Store(dataDir);
let documentId = '';

const PAGE_TEXTS = [
  'Opening page alpha content only.',
  'Second page beta. Governance improved after reform. Another line.',
  'Third page gamma content only.',
  'Cross page recovery evidence sentence appears here.',
  'Fifth page delta content only.',
  'Sixth page epsilon content only.'
];

beforeAll(async () => {
  const pdf = await PDFDocument.create();
  pdf.setTitle('citation-locate-fixture');
  pdf.setAuthor('Studianda test');
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (const text of PAGE_TEXTS) {
    const page = pdf.addPage([400, 600]);
    page.drawText(text, { x: 30, y: 540, size: 11, font });
  }
  const file = path.join(dataDir, 'fixture.pdf');
  writeFileSync(file, await pdf.save());
  documentId = (await store.importDocument(file)).id;
});

afterAll(() => {
  store.close();
  rmSync(dataDir, { recursive: true, force: true });
});

describe('cross-page quote recovery', () => {
  it('keeps the recorded page when the quote is really on it', async () => {
    const result = await store.locateCitationEx(documentId, 4, 'Cross page recovery');
    expect(result.page).toBe(4);
    expect(result.corrected).toBe(false);
    expect(result.method).toBe('text_layer');
    expect(result.boxes.length).toBeGreaterThan(0);
    expect(result.boxes[0]?.bbox).toHaveLength(4);
    expect(result.message).toContain('文本层');
  });

  it('finds the quote on another page and reports the corrected page', async () => {
    const result = await store.locateCitationEx(documentId, 1, 'Cross page recovery evidence');
    expect(result.corrected).toBe(true);
    expect(result.page).toBe(4);
    expect(result.boxes.length).toBeGreaterThan(0);
    expect(result.message).toContain('第 4 页');
    expect(result.message).toContain('第 1 页');
    // 跨页找回只读已有文本层/OCR 缓存：不得写新的识别结果。
    expect(store.getPageEdit(documentId, 2)).toBeNull();
    expect(store.getPageEdit(documentId, 4)).toBeNull();
  });

  it('reports none honestly when the whole document lacks the quote', async () => {
    const result = await store.locateCitationEx(documentId, 2, 'zzz nothing matches anywhere');
    expect(result.boxes).toEqual([]);
    expect(result.method).toBe('none');
    expect(result.corrected).toBe(false);
    expect(result.page).toBe(2);
    expect(result.message).toContain('没有找到');
  });

  it('个别词语引用：高亮该词所在的整句', async () => {
    const result = await store.locateCitationEx(documentId, 2, 'Governance');
    expect(result.boxes.length).toBeGreaterThan(0);
    // 不是只框一个词：返回的定位文本应是整句。
    expect(result.boxes[0]?.text).toContain('Governance improved after reform');
  });

  it('带内容块 region：只在块范围内定位包含检索词的行', async () => {
    const result = await store.locateCitationEx(documentId, 2, 'Governance', [0, 0, 1, 1]);
    expect(result.boxes.length).toBeGreaterThan(0);
    expect(result.message).toContain('命中块');
    // 行框仍是整行，但已经缩到块内包含检索词的那一行，而不是整块/整页。
    expect(result.boxes[0]?.text).toContain('Governance');
  });

  it('非逐字（概括）引用：按相近程度高亮页内最接近的区域', async () => {
    const result = await store.locateCitationEx(
      documentId,
      2,
      'governance performance got better after reform'
    );
    expect(result.boxes.length).toBeGreaterThan(0);
    expect(result.method).toBe('text_layer');
    expect(result.message).toContain('概括');
  });

  it('keeps the legacy array API for callers that only need boxes', async () => {
    const boxes = await store.locateCitation(documentId, 4, 'Cross page recovery');
    expect(Array.isArray(boxes)).toBe(true);
    expect(boxes.length).toBeGreaterThan(0);
    expect(boxes[0]?.bbox.every((value) => value >= 0 && value <= 1)).toBe(true);
  });

  it('orders candidate pages nearest first, excluding the recorded page', () => {
    expect(searchOrder(5, 8).slice(0, 4)).toEqual([4, 6, 3, 7]);
    expect(searchOrder(1, 90)).toHaveLength(60);
    expect(searchOrder(1, 3)).toEqual([2, 3]);
    expect(searchOrder(1, 1)).toEqual([]);
  });
});
