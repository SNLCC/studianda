import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { PDFDocument } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DocumentOcrStatus } from '@studianda/shared';
import { ocrOverview } from '../src/ocr-status.js';
import { buildServer } from '../src/server.js';
import { SecretStore } from '../src/secrets.js';
import { Store } from '../src/store.js';

/**
 * OCR 覆盖标识（schema 29 的 ocr_pages）：
 * 「这本 OCR 过多少页 / 是否完整」必须在任务结束、重启后仍然说清楚，
 * 而且用户校订正文、替换 PDF 都不能让覆盖数说谎。
 */
const dataDir = mkdtempSync(path.join(tmpdir(), 'studianda-ocr-coverage-'));
const store = new Store(dataDir);
const secrets = new SecretStore();
const server = buildServer({ token: 'ocr-coverage-token', version: 'test', store, secrets });
const headers = { 'x-studianda-token': 'ocr-coverage-token' };
let documentId = '';

async function makePdf(name: string, pageCount: number, dir = dataDir): Promise<string> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`ocr-coverage-${name}`);
  pdf.setAuthor('Studianda test');
  for (let index = 0; index < pageCount; index += 1) pdf.addPage([400, 600]);
  const file = path.join(dir, name);
  writeFileSync(file, await pdf.save());
  return file;
}

async function overview(): Promise<DocumentOcrStatus[]> {
  const response = await server.inject({
    method: 'GET',
    url: `/api/v1/ocr/overview?ids=${encodeURIComponent(documentId)}`,
    headers
  });
  expect(response.statusCode).toBe(200);
  return response.json() as DocumentOcrStatus[];
}

beforeAll(async () => {
  const document = await store.importDocument(await makePdf('coverage.pdf', 4));
  documentId = document.id;
});

afterAll(async () => {
  await server.close();
  store.close();
  rmSync(dataDir, { recursive: true, force: true });
});

describe('OCR 覆盖（持久标识）', () => {
  it('从没识别过：none，未识别页数等于总页数', async () => {
    expect(await overview()).toEqual([
      {
        documentId,
        totalPages: 4,
        ocrPages: 0,
        blankPages: 0,
        pendingPages: 4,
        status: 'none'
      }
    ]);
  });

  it('逐页记录覆盖：空白页也算识别过，范围外的页号不计入', async () => {
    store.cacheOcrPage(documentId, 1, '第一页识别文字', []);
    // 识别成功但没认出文字（空白页/整页图）：这一页仍然「处理过」，不能算未识别。
    store.cacheOcrPage(documentId, 2, '', []);
    // 超出总页数的脏数据不参与覆盖统计。
    store.cacheOcrPage(documentId, 9, '范围外的一页', []);

    expect(await overview()).toEqual([
      {
        documentId,
        totalPages: 4,
        ocrPages: 2,
        blankPages: 1,
        pendingPages: 2,
        status: 'partial'
      }
    ]);
  });

  it('用户校订 OCR 正文不会让覆盖倒退（正文 origin 变 user，识别记录仍在）', async () => {
    await store.savePageTextEdit(documentId, 1, '人工校对后的第一页');
    expect(store.getPageEdit(documentId, 1)?.origin).toBe('user');

    const [status] = await overview();
    expect(status).toMatchObject({ ocrPages: 2, blankPages: 1, pendingPages: 2, status: 'partial' });
  });

  it('全部页识别过后是 complete，空白页单独计数', async () => {
    store.cacheOcrPage(documentId, 3, '', []);
    store.cacheOcrPage(documentId, 4, '最后一页', []);

    expect((await overview())[0]).toMatchObject({
      totalPages: 4,
      ocrPages: 4,
      blankPages: 2,
      pendingPages: 0,
      status: 'complete'
    });
  });

  it('PDF 被替换（sha256 变化）后旧覆盖不再计入', async () => {
    const db = (store as unknown as { db: DatabaseSync }).db;
    db.prepare("UPDATE documents SET sha256 = 'replaced-file' WHERE id = ?").run(documentId);

    expect(await overview()).toEqual([
      {
        documentId,
        totalPages: 4,
        ocrPages: 0,
        blankPages: 0,
        pendingPages: 4,
        status: 'none'
      }
    ]);
  });

  it('未知文献不返回条目，空 ids 返回空数组', () => {
    expect(ocrOverview(store, ['missing-document'])).toEqual([]);
    expect(ocrOverview(store, [])).toEqual([]);
  });
});

describe('升级回填（schema 28 → 29）', () => {
  it('旧库已有 OCR 正文：第一次建立 ocr_pages 时回填，覆盖标识立即可用', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'studianda-ocr-backfill-'));
    try {
      const legacy = new Store(dir);
      let legacyDocumentId = '';
      try {
        const document = await legacy.importDocument(await makePdf('legacy.pdf', 2, dir));
        legacyDocumentId = document.id;
        legacy.cacheOcrPage(document.id, 1, '旧库第一页识别文字', []);
        legacy.cacheOcrPage(document.id, 2, '旧库第二页识别文字', []);
        // 模拟 schema 28 的老库：page_edits 有 OCR 正文，但还没有 ocr_pages 与回填标记。
        const db = (legacy as unknown as { db: DatabaseSync }).db;
        db.exec("DELETE FROM ocr_pages; DELETE FROM schema_meta WHERE key = 'ocr_pages_backfilled'");
      } finally {
        legacy.close();
      }

      const upgraded = new Store(dir);
      try {
        expect(ocrOverview(upgraded, [legacyDocumentId])[0]).toMatchObject({
          totalPages: 2,
          ocrPages: 2,
          blankPages: 0,
          pendingPages: 0,
          status: 'complete'
        });
      } finally {
        upgraded.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
