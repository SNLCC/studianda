import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { PDFDocument } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SecretStore } from '../src/secrets.js';
import { Store } from '../src/store.js';
import { syncZoteroCollection } from '../src/zotero.js';

/**
 * P0-1：Zotero collection 同步遇到「同一著作的多条 Zotero 条目」时，旧行为一律
 * skippedDuplicates 静默丢弃。验收：
 *
 * - 不同 zotero_item_key、题录高度相似 → 作为新条目导入，报告带 variantOf；
 * - 命中非 Zotero 来源（手动导入）的候选 → 仍跳过，且 message 如实写明原因；
 * - 同一条目二次同步仍就地更新（不新增、不触发 variant 分支）。
 */

const root = mkdtempSync(path.join(tmpdir(), 'studianda-zotero-variants-'));
const COLLECTION_KEY = 'COLL0001';

const pdfPath = {
  variantA: path.join(root, 'variant-a.pdf'),
  variantB: path.join(root, 'variant-b.pdf'),
  manual: path.join(root, 'manual.pdf')
};

async function makePdf(target: string, text: string): Promise<void> {
  const pdf = await PDFDocument.create();
  pdf.addPage([300, 400]).drawText(text, { x: 40, y: 350, size: 14 });
  writeFileSync(target, await pdf.save());
}

beforeAll(async () => {
  await makePdf(pdfPath.variantA, 'VARIANT A BODY');
  await makePdf(pdfPath.variantB, 'VARIANT B BODY');
  await makePdf(pdfPath.manual, 'MANUAL COPY BODY');
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

function storeAt(name: string): Store {
  const dir = path.join(root, name);
  mkdirSync(dir, { recursive: true });
  return new Store(dir);
}

function rawDb(store: Store): DatabaseSync {
  return (store as unknown as { db: DatabaseSync }).db;
}

interface MockItem {
  key: string;
  title: string;
  author: string;
  publication: string;
  doi: string;
  attachmentKey: string;
  pdfPath: string;
  deleted: boolean;
}

function itemData(item: MockItem): Record<string, unknown> {
  return {
    itemType: 'book',
    title: item.title,
    creators: [{ creatorType: 'author', lastName: item.author }],
    publisher: item.publication,
    DOI: item.doi
  };
}

function createZoteroMock(state: { items: MockItem[]; collectionKeys: string[] }) {
  return createServer((request, response) => {
    const url = request.url ?? '';
    const sendJson = (status: number, value: unknown): void => {
      response.statusCode = status;
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify(value));
    };
    if (url.includes(`/collections/${COLLECTION_KEY}/items/top`)) {
      const parsed = new URL(url, 'http://127.0.0.1');
      const start = Number(parsed.searchParams.get('start') ?? '0');
      const limit = Number(parsed.searchParams.get('limit') ?? '100');
      const rows = state.collectionKeys.slice(start, start + limit).flatMap((key) => {
        const item = state.items.find((candidate) => candidate.key === key);
        return item ? [{ key: item.key, data: itemData(item) }] : [];
      });
      sendJson(200, rows);
      return;
    }
    if (url.includes(`/collections/${COLLECTION_KEY}?`)) {
      sendJson(200, { key: COLLECTION_KEY, data: { name: 'Variants' } });
      return;
    }
    const children = /\/items\/([A-Z0-9]{8})\/children/.exec(url);
    if (children) {
      const item = state.items.find((candidate) => candidate.key === children[1]);
      if (!item) {
        sendJson(404, {});
        return;
      }
      sendJson(200, [
        {
          key: item.attachmentKey,
          data: {
            itemType: 'attachment',
            contentType: 'application/pdf',
            parentItem: item.key
          }
        }
      ]);
      return;
    }
    const file = /\/items\/([A-Z0-9]{8})\/file/.exec(url);
    if (file) {
      const item = state.items.find((candidate) => candidate.attachmentKey === file[1]);
      if (!item) {
        sendJson(404, {});
        return;
      }
      response.statusCode = 302;
      response.setHeader('location', pathToFileURL(item.pdfPath).href);
      response.end();
      return;
    }
    const one = /\/items\/([A-Z0-9]{8})(?:\?|$)/.exec(url);
    if (one) {
      const item = state.items.find((candidate) => candidate.key === one[1]);
      if (!item || item.deleted) {
        sendJson(404, {});
        return;
      }
      sendJson(200, { key: item.key, data: itemData(item) });
      return;
    }
    sendJson(404, { error: 'unexpected mock request', url });
  });
}

async function withMockZotero(
  state: { items: MockItem[]; collectionKeys: string[] },
  run: (base: string) => Promise<void>
): Promise<void> {
  const mock = createZoteroMock(state);
  await new Promise<void>((resolve) => mock.listen(0, '127.0.0.1', resolve));
  const address = mock.address();
  if (address == null || typeof address === 'string') throw new Error('mock address');
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      mock.close((error) => (error ? reject(error) : resolve()))
    );
  }
}

function variantState(): { items: MockItem[]; collectionKeys: string[] } {
  return {
    collectionKeys: ['ITEM0001'],
    items: [
      {
        key: 'ITEM0001',
        title: '同一部著作',
        author: 'Same Author',
        publication: '同一出版社',
        doi: '10.5555/same.work',
        attachmentKey: 'ATTACH01',
        pdfPath: pdfPath.variantA,
        deleted: false
      }
    ]
  };
}

function secondEdition(state: { items: MockItem[]; collectionKeys: string[] }): void {
  state.collectionKeys = ['ITEM0001', 'ITEM0002'];
  state.items.push({
    key: 'ITEM0002',
    title: '同一部著作',
    author: 'Same Author',
    publication: '同一出版社',
    doi: '10.5555/same.work',
    attachmentKey: 'ATTACH02',
    pdfPath: pdfPath.variantB,
    deleted: false
  });
}

describe('Zotero 同步：同一著作的多条条目不再静默丢弃', () => {
  it('不同 item key、题录相似 → 作为新条目导入，并标注 variantOf', async () => {
    const store = storeAt('variant-import');
    const secrets = new SecretStore();
    const state = variantState();
    try {
      await withMockZotero(state, async (base) => {
        const first = await syncZoteroCollection(store, secrets, COLLECTION_KEY, base);
        expect(first.inserted).toBe(1);
        expect(first.skippedDuplicates).toBe(0);
        const existing = store.listDocuments();
        expect(existing).toHaveLength(1);
        const original = existing[0]!;

        secondEdition(state);
        const second = await syncZoteroCollection(store, secrets, COLLECTION_KEY, base);
        expect(second.fetched).toBe(2);
        expect(second.inserted).toBe(1);
        expect(second.skippedDuplicates).toBe(0);
        expect(second.failed).toBe(0);
        expect(store.listDocuments()).toHaveLength(2);

        const reportItem = second.items.find((row) => row.itemKey === 'ITEM0002')!;
        expect(reportItem.action).toBe('inserted');
        expect(reportItem.variantOf).toBe(original.id);
        expect(reportItem.message).toContain('另一版本');

        // 题录没有被合并：两行各自保有 Zotero 条目 key。同步没有用户交互，
        // 因此**不自动归组**（独立条目 + 报告 variantOf），归组只由用户在导入弹窗里选择。
        const docs = store.listDocuments();
        const keys = rawDb(store)
          .prepare('SELECT zotero_item_key FROM documents ORDER BY zotero_item_key')
          .all() as unknown as Array<{ zotero_item_key: string }>;
        expect(keys.map((row) => row.zotero_item_key)).toEqual(['ITEM0001', 'ITEM0002']);
        expect(docs).toHaveLength(2);
        expect(docs.every((row) => (row.workId ?? '') === '')).toBe(true);
      });
    } finally {
      store.close();
    }
  });

  it('命中非 Zotero 来源的候选 → 仍跳过，message 如实写明原因', async () => {
    const store = storeAt('variant-manual');
    const secrets = new SecretStore();
    const manual = await store.importDocument(pdfPath.manual, '同一部著作', true);
    rawDb(store).prepare('UPDATE documents SET doi = ? WHERE id = ?').run('10.5555/same.work', manual.id);
    const state = variantState();
    try {
      await withMockZotero(state, async (base) => {
        const report = await syncZoteroCollection(store, secrets, COLLECTION_KEY, base);
        expect(report.inserted).toBe(0);
        expect(report.skippedDuplicates).toBe(1);
        expect(store.listDocuments()).toHaveLength(1);
        const reportItem = report.items.find((row) => row.itemKey === 'ITEM0001')!;
        expect(reportItem.action).toBe('skippedDuplicate');
        expect(reportItem.message).toContain('非 Zotero 来源');
      });
    } finally {
      store.close();
    }
  });

  it('同一条目二次同步仍就地更新，不新增也不进 variant 分支', async () => {
    const store = storeAt('variant-same-item');
    const secrets = new SecretStore();
    const state = variantState();
    try {
      await withMockZotero(state, async (base) => {
        await syncZoteroCollection(store, secrets, COLLECTION_KEY, base);
        const second = await syncZoteroCollection(store, secrets, COLLECTION_KEY, base);
        expect(second.inserted).toBe(0);
        expect(second.updated).toBe(1);
        expect(second.skippedDuplicates).toBe(0);
        expect(second.items[0]?.variantOf).toBeUndefined();
        expect(store.listDocuments()).toHaveLength(1);
      });
    } finally {
      store.close();
    }
  });
});
