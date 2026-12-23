import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { afterAll, describe, expect, it } from 'vitest';
import type { DocumentDetail, WorkDetail } from '@studianda/shared';
import { SecretStore } from '../src/secrets.js';
import { buildServer } from '../src/server.js';
import { Store } from '../src/store.js';

/**
 * 著作分组（schema_version 39）：同一著作的多个版本/译本。
 *
 * 验收点（对应设计稿 P1）：
 * - 分组只存主版本指针：题录/标签/批注仍逐条独立，work_id 只是关系；
 * - 不变量：成员 ≥2、主版本必须是未删除成员；成员不足自动解散（不删文献）；
 * - 成员移入回收站后不再属于分组，恢复后也不会自动回组；
 * - 导入查重命中「疑似同一著作」时，确认导入后高置信自动归组；低置信不硬凑；
 * - 列表 DTO 批量带 workId/workPrimary/workDocumentCount/versionLabel；
 * - HTTP 路由校验与 404/409 语义。
 */

const root = mkdtempSync(path.join(tmpdir(), 'studianda-works-'));
const token = 'works-token';

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

function storeAt(name: string): { store: Store; server: ReturnType<typeof buildServer> } {
  const dir = path.join(root, name);
  mkdirSync(dir, { recursive: true });
  const store = new Store(dir);
  const server = buildServer({ token, version: 'test-version', store, secrets: new SecretStore() });
  return { store, server };
}

let pdfSeq = 0;
async function makePdf(input: {
  text: string;
  title?: string;
  author?: string;
  /** 指定文件名（用于「同名不同文件」的查重用例）。 */
  fileName?: string;
}): Promise<string> {
  pdfSeq += 1;
  const pdf = await PDFDocument.create();
  pdf.addPage([320, 420]).drawText(input.text, { x: 40, y: 360, size: 14 });
  if (input.title) pdf.setTitle(input.title);
  if (input.author) pdf.setAuthor(input.author);
  const file = path.join(root, 'pdfs', input.fileName ?? `${pdfSeq}.pdf`);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, await pdf.save());
  return file;
}

function headers(hasBody = false): Record<string, string> {
  return {
    'x-studianda-token': token,
    ...(hasBody ? { 'content-type': 'application/json' } : {})
  };
}

describe('著作分组：Store 不变量', () => {
  it('建组至少 2 条；主版本默认取创建最早的成员；列表与详情带分组字段', async () => {
    const { store, server } = storeAt('invariants');
    try {
      const first = await store.importDocument(await makePdf({ text: 'FIRST', title: '书 A' }), '书 A');
      const second = await store.importDocument(
        await makePdf({ text: 'SECOND', title: '书 A 第二版' }),
        '书 A 第二版'
      );
      expect(() => store.createWork([first.id])).toThrow('至少需要 2 条');
      const work = store.createWork([first.id, second.id]);
      expect(work.documentCount).toBe(2);
      expect(work.primaryDocumentId).toBe(first.id);
      expect(work.documents.map((document) => document.id).sort()).toEqual(
        [first.id, second.id].sort()
      );
      expect(store.getDocument(second.id)?.workId).toBe(work.id);
      expect(store.getDocument(second.id)?.workPrimary).toBe(false);
      expect(store.getDocument(first.id)?.workPrimary).toBe(true);
      expect(store.getDocument(first.id)?.workDocumentCount).toBe(2);

      // 换主版本只改指针，不改题录。
      store.setWorkPrimary(work.id, second.id);
      expect(store.getWork(work.id)?.primaryDocumentId).toBe(second.id);
      expect(store.getDocument(second.id)?.name).toBe('书 A 第二版');
      expect(store.getDocument(first.id)?.name).toBe('书 A');

      // 已在其它分组的文献不能重复归组。
      const third = await store.importDocument(await makePdf({ text: 'THIRD', title: '书 B' }));
      expect(() => store.createWork([first.id, third.id])).toThrow('已属于其它著作分组');

      // HTTP：GET 详情 / 换主版本 / 成员移出。
      const detailResponse = await server.inject({
        method: 'GET',
        url: `/api/v1/works/${work.id}`,
        headers: headers()
      });
      expect(detailResponse.statusCode).toBe(200);
      const detail = detailResponse.json() as WorkDetail;
      expect(detail.documents).toHaveLength(2);
      expect(detail.primaryDocumentId).toBe(second.id);
    } finally {
      await server.close();
      store.close();
    }
  });

  it('成员降到 1 条自动解散；删除成员后恢复不回组', async () => {
    const { store } = storeAt('dissolve');
    try {
      const first = await store.importDocument(await makePdf({ text: 'A', title: '书 C' }));
      const second = await store.importDocument(await makePdf({ text: 'B', title: '书 C 修订版' }));
      const work = store.createWork([first.id, second.id]);
      store.deleteDocument(first.id);
      // 剩余 1 条 → 解散：剩的成员也失去分组，回收站里的文献不再属于分组。
      expect(store.getWork(work.id)).toBeNull();
      expect(store.getDocument(second.id)?.workId).toBe('');
      expect(store.listDocuments().every((document) => document.workId === '')).toBe(true);
      store.restoreDocument(first.id);
      expect(store.getDocument(first.id)?.workId).toBe('');
    } finally {
      store.close();
    }
  });

  it('移出成员不足 2 条时解散；清空用户数据连 works 一起清', async () => {
    const { store } = storeAt('remove-clear');
    try {
      const first = await store.importDocument(await makePdf({ text: 'A', title: '书 D' }));
      const second = await store.importDocument(await makePdf({ text: 'B', title: '书 D 二版' }));
      const third = await store.importDocument(await makePdf({ text: 'C', title: '书 D 三版' }));
      const work = store.createWork([first.id, second.id, third.id]);
      const removed = store.removeWorkMember(work.id, third.id);
      expect(removed.dissolved).toBe(false);
      expect(removed.work?.documentCount).toBe(2);
      const dissolved = store.removeWorkMember(work.id, second.id);
      expect(dissolved.dissolved).toBe(true);
      expect(dissolved.work).toBeNull();
      expect(store.getDocument(first.id)?.workId).toBe('');

      store.clearUserData();
      expect(store.checkWorks()).toHaveLength(0);
      expect(store.diagnosticCounts().works).toBe(0);
    } finally {
      store.close();
    }
  });

  it('版本标注随文献字段更新；不改题录来源', async () => {
    const { store } = storeAt('version-label');
    try {
      const document = await store.importDocument(await makePdf({ text: 'A', title: '书 E' }));
      const before = store.getDocument(document.id)!;
      const updated = store.updateDocument(document.id, { versionLabel: '中译本' });
      expect(updated?.versionLabel).toBe('中译本');
      // 版本标注只是展示标签，不改题录来源（Zotero 同步仍可按 provenance 合并题录）。
      expect(updated?.metadataSource).toBe(before.metadataSource);
    } finally {
      store.close();
    }
  });
});

describe('导入查重与自动归组（同一著作的多个版本）', () => {
  it('DOI 相同：确认作为新版本导入后自动归组，题录各自独立', async () => {
    const { store } = storeAt('group-by-doi');
    try {
      const firstFile = await makePdf({
        text: 'https://doi.org/10.5555/version.group A',
        title: '同一著作'
      });
      const first = await store.importDocument(firstFile, '同一著作');
      const secondFile = await makePdf({
        text: 'https://doi.org/10.5555/version.group B',
        title: '同一著作（第二版）'
      });
      await expect(store.importDocument(secondFile)).rejects.toMatchObject({
        name: 'DuplicateImportError',
        canOverride: true
      });
      const second = await store.importDocument(secondFile, '同一著作（第二版）', true, {
        groupAsVersion: true
      });
      expect(second.workId).toBeTruthy();
      expect(second.workDocumentCount).toBe(2);
      const work = store.getWork(second.workId!)!;
      expect(work.primaryDocumentId).toBe(first.id);
      expect(work.documents.map((document) => document.name).sort()).toEqual(
        ['同一著作', '同一著作（第二版）'].sort()
      );
      // 高置信归组不合并题录：两行仍各自保有原字段。
      expect(store.getDocument(first.id)?.name).toBe('同一著作');
    } finally {
      store.close();
    }
  });

  it('用户明确选择新版本时，即使只有标题相同也归组（不再用置信度当门槛）', async () => {
    const { store } = storeAt('group-by-consent');
    try {
      const firstFile = await makePdf({ text: 'FIRST', title: '同名但作者缺失' });
      const first = await store.importDocument(firstFile, '同名但作者缺失');
      const secondFile = await makePdf({ text: 'SECOND', title: '同名但作者缺失' });
      const second = await store.importDocument(secondFile, '同名但作者缺失', true, {
        groupAsVersion: true
      });
      expect(second.workId).toBeTruthy();
      expect(store.getWork(second.workId!)?.primaryDocumentId).toBe(first.id);
    } finally {
      store.close();
    }
  });

  it('标题 + 第一作者相同：明确选择新版本后归组；未选择则独立', async () => {
    const { store } = storeAt('group-by-title-author');
    try {
      const firstFile = await makePdf({ text: 'FIRST', title: '同一部书', author: 'Ada Lovelace' });
      const first = await store.importDocument(firstFile, '同一部书');
      const secondFile = await makePdf({ text: 'SECOND', title: '同一部书', author: 'Ada Lovelace' });
      const second = await store.importDocument(secondFile, '同一部书', true, {
        groupAsVersion: true
      });
      expect(second.workId).toBeTruthy();
      expect(store.getWork(second.workId!)?.primaryDocumentId).toBe(first.id);

      // 只有同名、没有作者/DOI：没有明确选择「新版本」时保持独立（留给用户手动合并）。
      const thirdFile = await makePdf({ text: 'THIRD', title: '无作者的另一个同名文件' });
      const third = await store.importDocument(thirdFile, '无作者的另一个同名文件', true);
      expect(third.workId).toBe('');
    } finally {
      store.close();
    }
  });
});

describe('导入确认与归组解耦', () => {
  it('confirmDuplicate=true 但未明确选择新版本：作为独立文献导入，不归组', async () => {
    const { store } = storeAt('independent-import');
    try {
      const firstFile = await makePdf({ text: 'FIRST', title: '同一部书', author: 'Ada Lovelace' });
      const first = await store.importDocument(firstFile, '同一部书');
      const secondFile = await makePdf({ text: 'SECOND', title: '同一部书', author: 'Ada Lovelace' });
      // 只确认「允许作为新文献导入」，不选择「新版本」→ 独立条目，workId 为空。
      const second = await store.importDocument(secondFile, '同一部书', true);
      expect(second.id).not.toBe(first.id);
      expect(second.workId).toBe('');
      expect(store.listDocuments().filter((document) => document.workId).length).toBe(0);
    } finally {
      store.close();
    }
  });
});

describe('著作分组：HTTP 路由', () => {
  it('建组/加入/移出/解散的校验与 404/409 语义', async () => {
    const { store, server } = storeAt('routes');
    try {
      const first = await store.importDocument(await makePdf({ text: 'A', title: '书 F' }));
      const second = await store.importDocument(await makePdf({ text: 'B', title: '书 F 二版' }));
      const third = await store.importDocument(await makePdf({ text: 'C', title: '书 G' }));

      const missing = await server.inject({
        method: 'GET',
        url: '/api/v1/works/NOT_EXIST',
        headers: headers()
      });
      expect(missing.statusCode).toBe(404);

      const created = await server.inject({
        method: 'POST',
        url: '/api/v1/works',
        headers: headers(true),
        payload: { documentIds: [first.id, second.id] }
      });
      expect(created.statusCode).toBe(200);
      const work = created.json() as WorkDetail;
      expect(work.documentCount).toBe(2);

      // 已在其它分组 → 409。
      const conflictResponse = await server.inject({
        method: 'POST',
        url: `/api/v1/works/${work.id}/documents`,
        headers: headers(true),
        payload: { documentId: first.id }
      });
      expect(conflictResponse.statusCode).toBe(200); // 重复加入幂等，不算冲突

      const addOther = await server.inject({
        method: 'POST',
        url: '/api/v1/works',
        headers: headers(true),
        payload: { documentIds: [first.id, third.id] }
      });
      expect(addOther.statusCode).toBe(409);

      const invalid = await server.inject({
        method: 'POST',
        url: '/api/v1/works',
        headers: headers(true),
        payload: { documentIds: [first.id] }
      });
      expect(invalid.statusCode).toBe(400);

      const patch = await server.inject({
        method: 'PATCH',
        url: `/api/v1/works/${work.id}`,
        headers: headers(true),
        payload: { primaryDocumentId: second.id }
      });
      expect(patch.statusCode).toBe(200);
      expect((patch.json() as WorkDetail).primaryDocumentId).toBe(second.id);

      const removed = await server.inject({
        method: 'DELETE',
        url: `/api/v1/works/${work.id}/documents/${second.id}`,
        headers: headers()
      });
      expect(removed.statusCode).toBe(200);
      expect((removed.json() as { dissolved: boolean }).dissolved).toBe(true);

      const dissolved = await server.inject({
        method: 'DELETE',
        url: `/api/v1/works/${work.id}`,
        headers: headers()
      });
      expect(dissolved.statusCode).toBe(404);
    } finally {
      await server.close();
      store.close();
    }
  });

  it('导入接口：confirmDuplicate 只放行导入，groupAsVersion=true 才归组', async () => {
    const { store, server } = storeAt('routes-import-group');
    try {
      // 同名同作者、内容不同：三个文件都落在 root/pdfs/same-name.pdf（先导入再覆盖文件）。
      const firstFile = await makePdf({
        text: 'ROUTE FIRST',
        author: 'Ada Lovelace',
        fileName: 'same-name.pdf'
      });
      await store.importDocument(firstFile, 'same-name.pdf');

      const independentFile = await makePdf({
        text: 'ROUTE INDEPENDENT',
        author: 'Ada Lovelace',
        fileName: 'same-name.pdf'
      });
      const independent = await server.inject({
        method: 'POST',
        url: '/api/v1/documents/import',
        headers: headers(true),
        payload: { path: independentFile, confirmDuplicate: true }
      });
      expect(independent.statusCode).toBe(200);
      expect((independent.json() as DocumentDetail).workId).toBe('');

      const versionFile = await makePdf({
        text: 'ROUTE VERSION',
        author: 'Ada Lovelace',
        fileName: 'same-name.pdf'
      });
      const grouped = await server.inject({
        method: 'POST',
        url: '/api/v1/documents/import',
        headers: headers(true),
        payload: { path: versionFile, confirmDuplicate: true, groupAsVersion: true }
      });
      expect(grouped.statusCode).toBe(200);
      const groupedDocument = grouped.json() as DocumentDetail;
      expect(groupedDocument.workId).toBeTruthy();
      expect(groupedDocument.workDocumentCount).toBe(2);
    } finally {
      await server.close();
      store.close();
    }
  });
});
