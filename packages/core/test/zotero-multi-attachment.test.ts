import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { afterAll, describe, expect, it } from 'vitest';
import { DuplicateImportError } from '../src/store.js';
import { SecretStore } from '../src/secrets.js';
import { Store } from '../src/store.js';
import { importZoteroAnnotations, listZoteroPdfAttachments } from '../src/zotero.js';

/**
 * P2-1 / P2-3：同一 Zotero 条目下的多份 PDF。
 *
 * 验收点：
 * - 能列出父条目下全部 PDF 附件（顺序即 Zotero 顺序，第一条为默认）；打开附件本身时只返回它；
 * - 用户显式打开「第二份附件」时按新条目导入（不是覆盖同一附件），可经三选一归组；
 * - 批注按各自的 attachmentKey 落到各自文献，互不串。
 */

const root = mkdtempSync(path.join(tmpdir(), 'studianda-zotero-multi-attach-'));
const TEST_PDF = path.resolve(import.meta.dirname, 'fixtures/sample-paper.pdf');

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

async function makePdf(text: string): Promise<string> {
  const pdf = await PDFDocument.create();
  pdf.addPage([320, 420]).drawText(text, { x: 40, y: 360, size: 14 });
  const file = path.join(root, `pdf-${Math.random().toString(36).slice(2)}.pdf`);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, await pdf.save());
  return file;
}

function storeAt(name: string): Store {
  const dir = path.join(root, name);
  mkdirSync(dir, { recursive: true });
  return new Store(dir);
}

interface MockAttachment {
  key: string;
  title: string;
  filename: string;
}

/** 只读 mock：父条目 children 返回两份 PDF + 一条笔记；批注按附件 key 返回不同条目。 */
function createMock(input: {
  parentKey: string;
  attachments: MockAttachment[];
  annotationsByAttachment: Record<string, Array<Record<string, unknown>>>;
}) {
  return createServer((request, response) => {
    const url = request.url ?? '';
    const sendJson = (value: unknown): void => {
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify(value));
    };
    if (url.includes(`/items/${input.parentKey}?`)) {
      sendJson({ data: { itemType: 'book', title: '多附件著作', creators: [] } });
      return;
    }
    if (url.includes(`/items/${input.parentKey}/children`)) {
      sendJson([
        ...input.attachments.map((attachment) => ({
          key: attachment.key,
          data: {
            itemType: 'attachment',
            contentType: 'application/pdf',
            filename: attachment.filename,
            title: attachment.title,
            parentItem: input.parentKey,
            size: 1024
          }
        })),
        { key: 'NOTE0001', data: { itemType: 'note', note: '<p>笔记</p>' } }
      ]);
      return;
    }
    const children = /\/items\/([A-Z0-9]{8})\/children/.exec(url);
    if (children) {
      sendJson(input.annotationsByAttachment[children[1]!] ?? []);
      return;
    }
    const one = /\/items\/([A-Z0-9]{8})(?:\?|$)/.exec(url);
    if (one) {
      const attachment = input.attachments.find((item) => item.key === one[1]);
      if (!attachment) {
        sendJson({ data: { itemType: 'book', title: '多附件著作' } });
        return;
      }
      sendJson({
        data: {
          itemType: 'attachment',
          contentType: 'application/pdf',
          filename: attachment.filename,
          title: attachment.title,
          parentItem: input.parentKey
        }
      });
      return;
    }
    sendJson({});
  });
}

async function withMock<T>(
  server: ReturnType<typeof createMock>,
  run: (base: string) => Promise<T>
): Promise<T> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address == null || typeof address === 'string') throw new Error('mock address');
  try {
    return await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
  }
}

const ATTACHMENTS: MockAttachment[] = [
  { key: 'ATTACH01', title: '正文', filename: 'body.pdf' },
  { key: 'ATTACH02', title: '附录', filename: 'appendix.pdf' }
];

describe('P2-1 列出 Zotero 条目的 PDF 附件', () => {
  it('父条目返回全部 PDF（保持顺序），传附件 key 时只返回它', async () => {
    const store = storeAt('list');
    const secrets = new SecretStore();
    const mock = createMock({
      parentKey: 'PARENT01',
      attachments: ATTACHMENTS,
      annotationsByAttachment: {}
    });
    try {
      await withMock(mock, async (base) => {
        const attachments = await listZoteroPdfAttachments(store, secrets, 'PARENT01', base);
        expect(attachments.map((item) => item.key)).toEqual(['ATTACH01', 'ATTACH02']);
        expect(attachments[0]).toMatchObject({
          title: '正文',
          filename: 'body.pdf',
          parentItemKey: 'PARENT01',
          sizeBytes: 1024
        });
        const single = await listZoteroPdfAttachments(store, secrets, 'ATTACH01', base);
        expect(single).toHaveLength(1);
        expect(single[0]).toMatchObject({ key: 'ATTACH01', parentItemKey: 'PARENT01' });
      });
    } finally {
      store.close();
    }
  });
});

describe('P2-3 多附件导入与批注隔离', () => {
  it('显式打开第二份附件 → 新条目（可经确认归组）；批注各落各自文献', async () => {
    const store = storeAt('isolation');
    const secrets = new SecretStore();
    const appendixFile = await makePdf('APPENDIX BODY');
    const annotation = (quote: string, comment: string): Record<string, unknown> => ({
      key: `ANNOT-${quote}`,
      data: {
        annotationType: 'highlight',
        annotationText: quote,
        annotationComment: comment,
        annotationPageLabel: '1',
        annotationColor: '#ffd400',
        annotationPosition: JSON.stringify({ pageIndex: 0, rects: [[10, 10, 120, 24]] })
      }
    });
    const mock = createMock({
      parentKey: 'PARENT01',
      attachments: ATTACHMENTS,
      annotationsByAttachment: {
        ATTACH01: [annotation('正文批注', 'A-COMMENT')],
        ATTACH02: [annotation('附录批注', 'B-COMMENT')]
      }
    });
    try {
      const first = await store.importZoteroDocument({
        identity: `local:users:0:ATTACH01:${TEST_PDF}`,
        legacyIdentity: 'local:users:0:ATTACH01',
        title: '多附件著作',
        author: 'Author',
        zoteroItemKey: 'PARENT01',
        requestedAsAttachment: true,
        externalPath: TEST_PDF
      });

      // 第二份附件：内容不同 + 显式打开附件 → 按新条目处理（不覆盖第一份）。
      const secondInput = {
        identity: `local:users:0:ATTACH02:${appendixFile}`,
        legacyIdentity: 'local:users:0:ATTACH02',
        title: '多附件著作',
        author: 'Author',
        zoteroItemKey: 'PARENT01',
        requestedAsAttachment: true,
        externalPath: appendixFile
      };
      await expect(store.importZoteroDocument(secondInput)).rejects.toBeInstanceOf(
        DuplicateImportError
      );
      const second = await store.importZoteroDocument({
        ...secondInput,
        confirmDuplicate: true,
        groupAsVersion: true
      });
      expect(second.id).not.toBe(first.id);
      expect(second.workId).toBeTruthy();
      expect(store.getDocument(first.id)?.workId).toBe(second.workId);
      expect(store.getDocument(first.id)?.sha256).not.toBe(second.sha256);

      await withMock(mock, async (base) => {
        const reportA = await importZoteroAnnotations(store, secrets, first.id, true, base);
        const reportB = await importZoteroAnnotations(store, secrets, second.id, true, base);
        expect(reportA.imported).toBe(1);
        expect(reportB.imported).toBe(1);
        const annotationsA = store.listAnnotations(first.id);
        const annotationsB = store.listAnnotations(second.id);
        expect(annotationsA).toHaveLength(1);
        expect(annotationsB).toHaveLength(1);
        expect(annotationsA[0]?.content).toBe('A-COMMENT');
        expect(annotationsB[0]?.content).toBe('B-COMMENT');
      });
    } finally {
      store.close();
    }
  });
});
