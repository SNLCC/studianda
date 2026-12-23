import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Store } from '../src/store.js';
import { SecretStore } from '../src/secrets.js';
import { buildServer } from '../src/server.js';

/**
 * 批注关系（schema 45，annotation_links）：两条批注之间的对称边。
 * 关系不是正文内链，而是独立的结构化数据；同一对批注同一类型唯一，
 * 两端未删除才可见，合并前必须先解除关联。
 */
const dataDir = mkdtempSync(path.join(tmpdir(), 'studianda-annotation-links-'));
const store = new Store(dataDir);
const secrets = new SecretStore();
const server = buildServer({ token: 'links-token', version: 'test', store, secrets });
let documentId = '';

function createAnnotation(quote: string) {
  return store.createAnnotation({
    documentId,
    page: 1,
    quote,
    content: `${quote} 的批注`,
    rects: JSON.stringify([[0.1, 0.1, 0.5, 0.14]]),
    color: 'yellow',
    style: 'highlight'
  });
}

beforeAll(async () => {
  const pdf = await PDFDocument.create();
  pdf.addPage([600, 800]);
  const file = path.join(dataDir, 'links-fixture.pdf');
  writeFileSync(file, await pdf.save());
  const document = await store.importDocument(file);
  documentId = document.id;
});

afterAll(async () => {
  await server.close();
  store.close();
  rmSync(dataDir, { recursive: true, force: true });
});

describe('批注关系', () => {
  it('建立关系：from/to 按 id 字典序规范化，列表两个方向都能查到', () => {
    const a = createAnnotation('甲');
    const b = createAnnotation('乙');
    const link = store.createAnnotationLink({ fromId: b.id, toId: a.id, kind: 'contrasts', note: ' 两说相反 ' });
    const expectedFrom = a.id < b.id ? a.id : b.id;
    const expectedTo = a.id < b.id ? b.id : a.id;
    expect(link.fromId).toBe(expectedFrom);
    expect(link.toId).toBe(expectedTo);
    expect(link.kind).toBe('contrasts');
    expect(link.note).toBe('两说相反');
    const listed = store.listAnnotationLinks(documentId).filter((item) => item.id === link.id);
    expect(listed).toHaveLength(1);
  });

  it('同一对批注同一类型不能重复；不同类型可以并存', () => {
    const a = createAnnotation('丙');
    const b = createAnnotation('丁');
    store.createAnnotationLink({ fromId: a.id, toId: b.id, kind: 'related' });
    expect(() =>
      store.createAnnotationLink({ fromId: b.id, toId: a.id, kind: 'related' })
    ).toThrow('已经有这种关联');
    expect(() =>
      store.createAnnotationLink({ fromId: a.id, toId: b.id, kind: 'supports' })
    ).not.toThrow();
  });

  it('不能关联自身、不能跨文献、类型不合法要拒绝', () => {
    const a = createAnnotation('戊');
    expect(() => store.createAnnotationLink({ fromId: a.id, toId: a.id })).toThrow('不能把批注关联到自身');
    expect(() =>
      store.createAnnotationLink({
        fromId: a.id,
        toId: 'missing',
        kind: 'related'
      })
    ).toThrow('批注不存在');
    expect(() =>
      store.createAnnotationLink({
        fromId: a.id,
        toId: createAnnotation('己').id,
        // @ts-expect-error 测试非法类型
        kind: 'likes'
      })
    ).toThrow('未知的关联类型');
  });

  it('软删除一端后关系隐藏，恢复后重新出现；彻底删除后关系消失', () => {
    const a = createAnnotation('庚');
    const b = createAnnotation('辛');
    const link = store.createAnnotationLink({ fromId: a.id, toId: b.id, kind: 'same_topic' });
    store.deleteAnnotation(b.id);
    expect(store.listAnnotationLinks(documentId).some((item) => item.id === link.id)).toBe(false);
    store.restoreAnnotation(b.id);
    expect(store.listAnnotationLinks(documentId).some((item) => item.id === link.id)).toBe(true);
    store.purgeAnnotation(b.id);
    expect(store.listAnnotationLinks(documentId).some((item) => item.id === link.id)).toBe(false);
  });

  it('有关联的批注必须先解除关联才能合并', () => {
    const a = createAnnotation('壬');
    const b = createAnnotation('癸');
    const link = store.createAnnotationLink({ fromId: a.id, toId: b.id, kind: 'related' });
    expect(() => store.mergeAnnotations(a.id, b.id)).toThrow('请先解除关联');
    store.deleteAnnotationLink(link.id);
    expect(() => store.mergeAnnotations(a.id, b.id)).not.toThrow();
  });

  it('引用图把批注关系作为边；解除后边消失', () => {
    const a = createAnnotation('图甲');
    const b = createAnnotation('图乙');
    const link = store.createAnnotationLink({ fromId: a.id, toId: b.id, kind: 'related' });
    const edge = { from: `annotation:${link.fromId}`, to: `annotation:${link.toId}` };
    const hasEdge = (): boolean =>
      store
        .getReferenceGraph({ all: true })
        .edges.some((item) => item.from === edge.from && item.to === edge.to);
    expect(hasEdge()).toBe(true);
    store.deleteAnnotationLink(link.id);
    expect(hasEdge()).toBe(false);
  });

  it('HTTP：GET 文献关系、POST 建立、DELETE 解除', async () => {
    const a = createAnnotation('接口甲');
    const b = createAnnotation('接口乙');
    const headers = { 'x-studianda-token': 'links-token' };
    const createResponse = await server.inject({
      method: 'POST',
      url: '/api/v1/annotation-links',
      headers,
      payload: { fromId: a.id, toId: b.id, kind: 'supports', note: '互相印证' }
    });
    expect(createResponse.statusCode).toBe(200);
    const created = createResponse.json() as { id: string; kind: string; note: string };
    expect(created.kind).toBe('supports');
    expect(created.note).toBe('互相印证');

    const listResponse = await server.inject({
      method: 'GET',
      url: `/api/v1/documents/${documentId}/annotation-links`,
      headers
    });
    expect(listResponse.statusCode).toBe(200);
    expect(
      (listResponse.json() as { links: Array<{ id: string }> }).links.some(
        (link) => link.id === created.id
      )
    ).toBe(true);

    const deleteResponse = await server.inject({
      method: 'DELETE',
      url: `/api/v1/annotation-links/${created.id}`,
      headers
    });
    expect(deleteResponse.statusCode).toBe(204);
    expect(store.listAnnotationLinks(documentId).some((item) => item.id === created.id)).toBe(false);
  });
});
