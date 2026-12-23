import { describe, expect, it, vi } from 'vitest';
import { recognizeRegion } from '../src/ocr.js';
import type { Store } from '../src/store.js';

/**
 * 区域识别优先复用整页 OCR 结果（v0.1.56）。
 *
 * 整本 OCR 过的扫描页已有行框与文字：框选时不该再发一次截图给视觉模型，
 * 也不该依赖页面渲染是否成功。只选中心落在选区内的行。
 */
function storeWithBoxes(boxes: unknown, origin = 'ocr'): {
  store: Store;
  chunks: Array<{ page: number; text: string }>;
} {
  const chunks: Array<{ page: number; text: string }> = [];
  const store = {
    getDocument: () => ({ id: 'doc-1', pages: 8 }),
    getDocumentPath: () => '',
    getPageEdit: () => ({
      origin,
      text: '整页文字',
      boxes: JSON.stringify(boxes)
    }),
    addVisualChunk: (_documentId: string, page: number, text: string) => {
      chunks.push({ page, text });
    }
  } as unknown as Store;
  return { store, chunks };
}

describe('区域识别复用整页 OCR', () => {
  it('用行框取选区文字，不调用渲染或模型', async () => {
    const { store, chunks } = storeWithBoxes({
      kind: 'line-boxes',
      lines: [
        { text: '选中的第一行', confidence: 90, bbox: [0.1, 0.1, 0.6, 0.15] },
        { text: '选中的第二行', confidence: 90, bbox: [0.1, 0.16, 0.6, 0.21] },
        { text: '选区外', confidence: 90, bbox: [0.1, 0.8, 0.6, 0.85] }
      ]
    });
    const result = await recognizeRegion(store, 'doc-1', 3, {
      x0: 0.05,
      y0: 0.05,
      x1: 0.7,
      y1: 0.3
    });
    expect(result.engine).toBe('page_ocr_cache');
    expect(result.text).toContain('选中的第一行');
    expect(result.text).toContain('选中的第二行');
    expect(result.text).not.toContain('选区外');
    expect(chunks).toHaveLength(1);
  });

  it('用户改过原文的页不复用旧 OCR', async () => {
    const { store } = storeWithBoxes(
      [{ text: '旧识别', confidence: 90, bbox: [0.1, 0.1, 0.5, 0.2] }],
      'user'
    );
    await expect(
      recognizeRegion(store, 'doc-1', 3, { x0: 0.05, y0: 0.05, x1: 0.7, y1: 0.3 })
    ).rejects.toThrow();
  });
});
