import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { annotationSegmentsOf, annotationTouchesPage } from '@studianda/shared';
import { Store } from '../src/store.js';
import { SecretStore } from '../src/secrets.js';
import { buildServer } from '../src/server.js';

/**
 * 批注多段（schema 45）：一条批注可以覆盖多个不连续原文区间，也可以跨页；
 * 两条批注可以合并成一条（源批注进回收站、可撤销），多段批注可以再拆开。
 */
const dataDir = mkdtempSync(path.join(tmpdir(), 'studianda-annotation-segments-'));
const store = new Store(dataDir);
const secrets = new SecretStore();
const server = buildServer({ token: 'segments-token', version: 'test', store, secrets });
let documentId = '';

function segment(page: number, rects: number[][], quote: string) {
  return { page, rects, quote };
}

function createSegmentedAnnotation(input: {
  segments: ReturnType<typeof segment>[];
  content?: string;
  origin?: 'user' | 'ai';
}) {
  return store.createAnnotation({
    documentId,
    page: input.segments[0]!.page,
    segments: JSON.stringify(input.segments),
    content: input.content ?? '',
    color: 'yellow',
    style: 'highlight',
    origin: input.origin
  });
}

beforeAll(async () => {
  const pdf = await PDFDocument.create();
  pdf.addPage([600, 800]);
  pdf.addPage([600, 800]);
  pdf.addPage([600, 800]);
  const file = path.join(dataDir, 'segments-fixture.pdf');
  writeFileSync(file, await pdf.save());
  const document = await store.importDocument(file);
  documentId = document.id;
});

afterAll(async () => {
  await server.close();
  store.close();
  rmSync(dataDir, { recursive: true, force: true });
});

describe('多段批注的存储与兼容口径', () => {
  it('创建时以 segments 为准派生 page/rects/quote，同页多段 rects 合集', () => {
    const created = createSegmentedAnnotation({
      segments: [
        segment(1, [[0.1, 0.1, 0.5, 0.14], [0.1, 0.15, 0.4, 0.19]], '第一段原文'),
        segment(1, [[0.1, 0.2, 0.6, 0.24]], '第二段原文')
      ],
      content: '两段其实是一件事'
    });
    expect(created.page).toBe(1);
    expect(created.quote).toBe('第一段原文……第二段原文');
    expect(JSON.parse(created.rects)).toHaveLength(3);
    const segments = annotationSegmentsOf(created);
    expect(segments).toHaveLength(2);
    expect(segments[1]?.quote).toBe('第二段原文');
  });

  it('跨页 segments：page 取第一段，后续页仍属于同一条批注', () => {
    const created = createSegmentedAnnotation({
      segments: [
        segment(1, [[0.1, 0.1, 0.5, 0.14]], '第一页'),
        segment(2, [[0.2, 0.2, 0.6, 0.24]], '第二页')
      ]
    });
    expect(created.page).toBe(1);
    expect(annotationTouchesPage(created, 1)).toBe(true);
    expect(annotationTouchesPage(created, 2)).toBe(true);
    expect(annotationTouchesPage(created, 3)).toBe(false);
    // 旧字段 rects 只镜像第一页，跨页信息在 segments 里。
    expect(JSON.parse(created.rects)).toHaveLength(1);
  });

  it('旧批注（只有 rects/quote）读取时合成单段，不要求回填', () => {
    const legacy = store.createAnnotation({
      documentId,
      page: 2,
      quote: '旧批注原文',
      content: '',
      rects: JSON.stringify([[0.1, 0.1, 0.4, 0.2]]),
      color: 'green',
      style: 'underline'
    });
    const segments = annotationSegmentsOf(legacy);
    expect(segments).toHaveLength(1);
    expect(segments[0]?.page).toBe(2);
    expect(segments[0]?.quote).toBe('旧批注原文');
    expect(segments[0]?.rects).toHaveLength(1);
    expect(legacy.segments).toBeUndefined();
  });

  it('追加一段：PATCH segments 后 quote 用「……」拼接，page/rects 同步', () => {
    const created = createSegmentedAnnotation({
      segments: [segment(1, [[0.1, 0.1, 0.5, 0.14]], '第一段')]
    });
    const updated = store.updateAnnotation(created.id, {
      segments: JSON.stringify([
        segment(1, [[0.1, 0.1, 0.5, 0.14]], '第一段'),
        segment(3, [[0.1, 0.5, 0.5, 0.54]], '第三段')
      ])
    });
    expect(updated?.quote).toBe('第一段……第三段');
    expect(updated?.page).toBe(1);
    expect(annotationSegmentsOf(updated!)).toHaveLength(2);
  });

  it('单段批注改 quote（OCR 校对）会同步进 segments；多段不反推', () => {
    const single = createSegmentedAnnotation({
      segments: [segment(1, [[0.1, 0.1, 0.5, 0.14]], '识别错的原文')]
    });
    const fixed = store.updateAnnotation(single.id, { quote: '人工校对后的原文' });
    expect(fixed?.quote).toBe('人工校对后的原文');
    expect(annotationSegmentsOf(fixed!)[0]?.quote).toBe('人工校对后的原文');

    const multi = createSegmentedAnnotation({
      segments: [
        segment(1, [[0.1, 0.1, 0.5, 0.14]], '甲'),
        segment(1, [[0.1, 0.2, 0.5, 0.24]], '乙')
      ]
    });
    const edited = store.updateAnnotation(multi.id, { quote: '整条展示文本' });
    expect(edited?.quote).toBe('整条展示文本');
    // 各段原文保持不变，避免把「甲……乙」写进每一段。
    expect(annotationSegmentsOf(edited!).map((item) => item.quote)).toEqual(['甲', '乙']);
  });

  it('逐段校对：只改指定段的 quote，其它段原文与矩形保持不变', () => {
    const created = createSegmentedAnnotation({
      segments: [
        segment(1, [[0.1, 0.1, 0.5, 0.14]], '识别错的甲'),
        segment(2, [[0.2, 0.2, 0.6, 0.24]], '识别错的乙')
      ]
    });
    const next = annotationSegmentsOf(created).map((item, index) =>
      index === 1 ? { ...item, quote: '人工校对后的乙' } : item
    );
    const updated = store.updateAnnotation(created.id, {
      segments: JSON.stringify(next)
    });
    const result = annotationSegmentsOf(updated!);
    expect(result[0]?.quote).toBe('识别错的甲');
    expect(result[1]?.quote).toBe('人工校对后的乙');
    expect(result[0]?.rects).toEqual([[0.1, 0.1, 0.5, 0.14]]);
    expect(result[1]?.page).toBe(2);
    // 合并展示串随段数据同步，缺口仍用「……」标出。
    expect(updated?.quote).toBe('识别错的甲……人工校对后的乙');
  });

  it('坏 segments 整条拒绝，不静默丢段', () => {
    expect(() =>
      store.createAnnotation({
        documentId,
        page: 1,
        segments: JSON.stringify([{ page: 0, rects: [], quote: 'x' }]),
        content: ''
      })
    ).toThrow('批注位置无效');
    expect(() =>
      store.createAnnotation({
        documentId,
        page: 1,
        segments: '不是 JSON',
        content: ''
      })
    ).toThrow('批注位置无效');
  });
});

describe('合并两条批注与撤销', () => {
  function twoAnnotations() {
    const target = createSegmentedAnnotation({
      segments: [segment(1, [[0.1, 0.1, 0.5, 0.14]], '目标原文')],
      content: '目标批注'
    });
    const source = createSegmentedAnnotation({
      segments: [segment(1, [[0.1, 0.3, 0.5, 0.34]], '源原文')],
      content: '源批注'
    });
    return { target, source };
  }

  it('合并：区间按阅读顺序合并、正文分隔线拼接、源批注软删除', () => {
    const { target, source } = twoAnnotations();
    const result = store.mergeAnnotations(target.id, source.id);
    expect(result.target.id).toBe(target.id);
    expect(annotationSegmentsOf(result.target)).toHaveLength(2);
    expect(result.target.quote).toBe('目标原文……源原文');
    expect(result.target.content).toBe('目标批注\n\n---\n\n源批注');
    expect(result.source.mergedInto).toBe(target.id);
    expect(result.source.mergeId).toBe(result.mergeId);
    // 源批注在回收站里，普通列表不再出现。
    expect(store.listAnnotations(documentId).some((item) => item.id === source.id)).toBe(false);
    expect(store.listAnnotations(documentId, true).some((item) => item.id === source.id)).toBe(true);
    // 不能直接恢复源批注（会与合并后的内容重复）。
    expect(() => store.restoreAnnotation(source.id)).toThrow('请先撤销合并');
  });

  it('撤销合并：目标回到合并前，源批注移出回收站', () => {
    const { target, source } = twoAnnotations();
    const merged = store.mergeAnnotations(target.id, source.id);
    const undone = store.undoAnnotationMerge(merged.mergeId);
    expect(undone.target.quote).toBe('目标原文');
    expect(undone.target.content).toBe('目标批注');
    expect(annotationSegmentsOf(undone.target)).toHaveLength(1);
    expect(undone.source.mergedInto).toBeUndefined();
    expect(undone.source.mergeId).toBeUndefined();
    expect(store.listAnnotations(documentId).some((item) => item.id === source.id)).toBe(true);
    // 已撤销的合并记录不能再次撤销。
    expect(() => store.undoAnnotationMerge(merged.mergeId)).toThrow('合并记录不存在');
  });

  it('合并保留 AI 来源标识（任一条是 AI 就不能降级）', () => {
    const target = createSegmentedAnnotation({
      segments: [segment(1, [[0.1, 0.1, 0.5, 0.14]], '人工原文')],
      content: '人工批注'
    });
    const source = createSegmentedAnnotation({
      segments: [segment(1, [[0.1, 0.3, 0.5, 0.34]], 'AI 原文')],
      content: 'AI 批注',
      origin: 'ai'
    });
    const merged = store.mergeAnnotations(target.id, source.id);
    expect(merged.target.origin).toBe('ai');
  });

  it('只能撤销该目标最近一次合并；更早的快照不能越过后面的合并回滚', () => {
    const target = createSegmentedAnnotation({
      segments: [segment(1, [[0.1, 0.1, 0.5, 0.14]], '主目标')],
      content: '主批注'
    });
    const first = createSegmentedAnnotation({
      segments: [segment(1, [[0.1, 0.2, 0.5, 0.24]], '第一次')],
      content: '第一批注'
    });
    const second = createSegmentedAnnotation({
      segments: [segment(1, [[0.1, 0.3, 0.5, 0.34]], '第二次')],
      content: '第二批注'
    });
    const firstMerge = store.mergeAnnotations(target.id, first.id);
    const secondMerge = store.mergeAnnotations(target.id, second.id);
    expect(() => store.undoAnnotationMerge(firstMerge.mergeId)).toThrow('只能撤销最近一次合并');
    expect(() => store.undoAnnotationMerge(secondMerge.mergeId)).not.toThrow();
  });

  it('彻底删除目标批注会把它并入的源批注恢复出回收站', () => {
    const { target, source } = twoAnnotations();
    store.mergeAnnotations(target.id, source.id);
    store.purgeAnnotation(target.id);
    expect(store.listAnnotations(documentId).some((item) => item.id === source.id)).toBe(true);
  });
});

describe('拆分多段批注', () => {
  it('每段拆成一条独立批注，正文/颜色/样式复制', () => {
    const created = createSegmentedAnnotation({
      segments: [
        segment(1, [[0.1, 0.1, 0.5, 0.14]], '一段'),
        segment(1, [[0.1, 0.2, 0.5, 0.24]], '二段'),
        segment(2, [[0.1, 0.3, 0.5, 0.34]], '三段')
      ],
      content: '同一条评论',
      origin: 'ai'
    });
    const split = store.splitAnnotation(created.id);
    expect(split).toHaveLength(3);
    expect(split.map((item) => item.quote)).toEqual(['一段', '二段', '三段']);
    for (const item of split) {
      expect(item.content).toBe('同一条评论');
      expect(item.origin).toBe('ai');
      expect(annotationSegmentsOf(item)).toHaveLength(1);
    }
    expect(split[0]?.id).toBe(created.id);
    // 拆完就只剩单段，再拆会如实报错。
    expect(() => store.splitAnnotation(created.id)).toThrow('只有一段');
  });
});

describe('HTTP 接口', () => {
  const headers = { 'x-studianda-token': 'segments-token' };

  it('POST/PATCH 接受 segments，POST merge/undo、split 可用', async () => {
    const createResponse = await server.inject({
      method: 'POST',
      url: '/api/v1/annotations',
      headers,
      payload: {
        documentId,
        page: 1,
        segments: JSON.stringify([
          segment(1, [[0.1, 0.1, 0.5, 0.14]], 'HTTP 一段'),
          segment(1, [[0.1, 0.2, 0.5, 0.24]], 'HTTP 二段')
        ]),
        content: 'HTTP 批注'
      }
    });
    expect(createResponse.statusCode).toBe(200);
    const created = createResponse.json() as { id: string; quote: string };
    expect(created.quote).toBe('HTTP 一段……HTTP 二段');

    const patchResponse = await server.inject({
      method: 'PATCH',
      url: `/api/v1/annotations/${created.id}`,
      headers,
      payload: {
        segments: JSON.stringify([
          segment(1, [[0.1, 0.1, 0.5, 0.14]], 'HTTP 一段'),
          segment(2, [[0.1, 0.2, 0.5, 0.24]], 'HTTP 跨页段')
        ])
      }
    });
    expect(patchResponse.statusCode).toBe(200);
    expect((patchResponse.json() as { quote: string }).quote).toBe('HTTP 一段……HTTP 跨页段');

    const source = store.createAnnotation({
      documentId,
      page: 1,
      quote: '待合并',
      content: '待合并批注',
      rects: JSON.stringify([[0.2, 0.2, 0.6, 0.3]])
    });
    const mergeResponse = await server.inject({
      method: 'POST',
      url: '/api/v1/annotations/merge',
      headers,
      payload: { targetId: created.id, sourceId: source.id }
    });
    expect(mergeResponse.statusCode).toBe(200);
    const merge = mergeResponse.json() as { mergeId: string; target: { content: string } };
    expect(merge.target.content).toContain('HTTP 批注');
    expect(merge.target.content).toContain('待合并批注');

    const splitTarget = createSegmentedAnnotation({
      segments: [
        segment(1, [[0.1, 0.6, 0.5, 0.64]], '待拆一段'),
        segment(1, [[0.1, 0.7, 0.5, 0.74]], '待拆二段')
      ],
      content: '待拆分评论'
    });
    const splitResponse = await server.inject({
      method: 'POST',
      url: `/api/v1/annotations/${splitTarget.id}/split`,
      headers,
      payload: {}
    });
    expect(splitResponse.statusCode).toBe(200);
    expect((splitResponse.json() as { annotations: unknown[] }).annotations.length).toBe(2);

    // 合并记录仍在：撤销合并后目标回到合并前，源批注移出回收站。
    const undoResponse = await server.inject({
      method: 'POST',
      url: `/api/v1/annotation-merges/${merge.mergeId}/undo`,
      headers,
      payload: {}
    });
    expect(undoResponse.statusCode).toBe(200);
    expect((undoResponse.json() as { target: { content: string } }).target.content).toBe(
      'HTTP 批注'
    );
  });
});
