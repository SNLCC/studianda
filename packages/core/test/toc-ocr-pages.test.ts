import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Store } from '../src/store.js';

/**
 * 扫描版 + 纯文本 OCR（没有 OCR 行框）也能按目录页生成目录。
 *
 * 现场问题：整本 OCR 过的扫描书，目录页预览仍显示「条目 0」。
 * 根因有两层：
 * 1. 版面合并只认 OCR 行框；MinerU / 视觉模型只写文本、不写 bbox，版面仍为空；
 * 2. 页码偏移只认「正文标题块」；扫描件没有文本层时标题块为空。
 * 这里用空白 PDF（模拟扫描件）验证纯文本兜底：目录页按行解析、正文按文本对标题。
 */
const dataDir = mkdtempSync(path.join(tmpdir(), 'studianda-toc-ocr-'));
const store = new Store(dataDir);
let documentId = '';

beforeAll(async () => {
  const pdf = await PDFDocument.create();
  for (let index = 0; index < 20; index += 1) pdf.addPage([300, 400]);
  const file = path.join(dataDir, 'scanned.pdf');
  writeFileSync(file, await pdf.save());
  documentId = (await store.importDocument(file)).id;

  // 模拟 MinerU / 外部解析器：只有逐页文字，没有任何行框。
  store.cacheOcrPage(
    documentId,
    1,
    '# 目录\n# 第一章 导论 …… 1\n第二章 方法 …… 15',
    []
  );
  store.cacheOcrPage(documentId, 3, '第一章 导论\n这是第一章的正文。', []);
  store.cacheOcrPage(documentId, 17, '第二章 方法\n这是第二章的正文。', []);
});

afterAll(() => {
  store.close();
  rmSync(dataDir, { recursive: true, force: true });
});

describe('扫描版目录生成（纯文本 OCR）', () => {
  it('目录页能从 OCR 文本解析条目，并用正文文本对齐物理页码', async () => {
    const preview = await store.previewTocNavigation(documentId, [1]);

    expect(preview.entries.map((entry) => entry.title)).toEqual([
      '第一章 导论',
      '第二章 方法'
    ]);
    // 印刷页 1/15 在物理页 3/17：偏移 +2，来自正文 OCR 文本，而不是标题块。
    expect(preview.stats.offset).toBe(2);
    expect(preview.stats.offsetConfidence).toBe(1);
    expect(preview.nodes.map((node) => node.page)).toEqual([3, 17]);
    expect(preview.warnings.join(' ')).not.toContain('没有识别到');
  });

  it('没有 OCR 文本的目录页仍然给出明确警告', async () => {
    const preview = await store.previewTocNavigation(documentId, [2]);
    expect(preview.entries).toEqual([]);
    expect(preview.warnings.join(' ')).toContain('目录页里没有识别到');
  });
});
