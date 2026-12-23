import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { Store } from '../src/store.js';

/**
 * 裁决层（P2a）：标签合并 / 类型裁决 / 闭包单跳归一 / 锚点。
 *
 * 这些是「库主裁决」的确定性部分——不调模型，所以可以逐条断言不变量：
 * 映射永远单跳、成环拒绝、合并幂等、锚点只增不改。
 */

const root = mkdtempSync(join(tmpdir(), 'studianda-structure-curation-'));
const store = new Store(root);

afterAll(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});

function seedReport(input: { slug: string; documentId: string; title: string; tags: string[]; newType?: string }): void {
  const result = store.saveStructureReport({
    slug: input.slug,
    documentId: input.documentId,
    title: input.title,
    authors: '张三',
    year: '2024',
    venue: '',
    boundary: 'single',
    status: 'ok',
    lowDecomposability: false,
    articleScore: 7,
    slotCount: 1,
    revision: 'rev-a',
    parserVersion: 'blocks/2',
    origin: 'agent',
    agentName: 'pi',
    generatedOn: '2026-12-13',
    tags: input.tags,
    newType: input.newType ?? '',
    markdown: [
      '---',
      `slug: ${input.slug}`,
      `documentId: ${input.documentId}`,
      `title: ${input.title}`,
      'authors: 张三',
      'status: ok',
      `tags: [${input.tags.join(', ')}]`,
      `newType: ${input.newType ?? ''}`,
      '---',
      '',
      `# ${input.title}`,
      ''
    ].join('\n')
  });
  expect(result.stage).toBe('committed');
}

describe('structure curation', () => {
  it('queues tag pairs by co-occurrence, idempotently', () => {
    seedReport({ slug: 'r1', documentId: 'd1', title: '论文一', tags: ['扎根理论', '编码'], newType: '理论建构型' });
    seedReport({ slug: 'r2', documentId: 'd2', title: '论文二', tags: ['扎根理论', '编码'] });
    seedReport({ slug: 'r3', documentId: 'd3', title: '论文三', tags: ['扎根理论', '编码'] });

    const first = store.suggestStructurePairs({ threshold: 2, today: '2026-12-13' });
    expect(first.written).toBe(1);
    expect(first.candidates[0]).toMatchObject({ papers: 3 });

    const second = store.suggestStructurePairs({ threshold: 2, today: '2026-12-13' });
    expect(second.written).toBe(0);
    expect(store.listStructurePairs()).toHaveLength(1);
  });

  it('records "not the same thing" without touching tags or mapping', () => {
    const pair = store.listStructurePairs()[0]!;
    const result = store.applyStructurePairDecision({ pairKey: pair.pairKey, date: '2026-12-13' });
    expect(result.decision).toBe('independent');
    expect(store.listStructurePairs()[0]!.decision).toBe('independent');
    expect(store.listStructureMap()).toHaveLength(0);
    expect(() => store.applyStructurePairDecision({ pairKey: 'x vs y', date: '2026-12-13' })).toThrow();
  });

  it('merges a tag into a single-hop mapping, idempotently', () => {
    const result = store.applyStructureTagMerge({ mergedLabel: '编码', target: '扎根理论', date: '2026-12-13' });
    expect(result).toMatchObject({ merged: '编码', now: '扎根理论', idempotent: false });

    expect(store.listStructureTags().find((item) => item.label === '编码')?.status).toBe('merged:扎根理论');
    expect(store.listStructureMap()).toEqual([{ original: '编码', current: '扎根理论', pinned: false }]);

    const again = store.applyStructureTagMerge({ mergedLabel: '编码', target: '扎根理论', date: '2026-12-13' });
    expect(again.idempotent).toBe(true);
  });

  it('backfills an undecided pair to "merged" when its label is merged', () => {
    seedReport({ slug: 'r5', documentId: 'd5', title: '论文五', tags: ['标签甲', '标签乙'] });
    seedReport({ slug: 'r6', documentId: 'd6', title: '论文六', tags: ['标签甲', '标签乙'] });
    store.suggestStructurePairs({ threshold: 2, today: '2026-12-13' });

    const undecided = store.listStructurePairs().find((item) => item.decision === '')!;
    expect(undecided).toBeTruthy();

    store.applyStructureTagMerge({ mergedLabel: '标签甲', target: '标签乙', date: '2026-12-13' });
    expect(store.listStructurePairs().find((item) => item.pairKey === undecided.pairKey)?.decision).toBe('merged');
  });

  it('refuses to merge a tag that is not in the library', () => {
    expect(() =>
      store.applyStructureTagMerge({ mergedLabel: '不存在的标签', target: '扎根理论', date: '2026-12-13' })
    ).toThrow();
    expect(() => store.applyStructureTagMerge({ mergedLabel: '编码', target: '编码', date: '2026-12-13' })).toThrow();
  });

  it('rules a type: create / merge / reject', () => {
    expect(store.listStructureTypeCandidates().map((item) => item.name)).toContain('理论建构型');

    // 候选先入库（create），再并入另一个类型；第三个直接驳回。
    store.applyStructureTypeRuling({ action: 'create', name: '经验归纳型', definition: '从材料归纳', date: '2026-12-13' });
    store.applyStructureTypeRuling({ action: 'create', name: '杂糅型', date: '2026-12-13' });
    store.applyStructureTypeRuling({
      action: 'create',
      name: '理论建构型',
      definition: '以概念建构为主线',
      date: '2026-12-13'
    });

    const created = store.listStructureTypes().find((item) => item.name === '理论建构型');
    expect(created?.status).toBe('active');
    expect(created?.reportCount).toBe(1);
    expect(() =>
      store.applyStructureTypeRuling({ action: 'create', name: '理论建构型', date: '2026-12-13' })
    ).toThrow();

    store.applyStructureTypeRuling({ action: 'merge', name: '经验归纳型', target: '理论建构型', date: '2026-12-13' });
    expect(store.listStructureTypes().find((item) => item.name === '经验归纳型')?.status).toBe('merged:理论建构型');
    expect(store.listStructureTypes().find((item) => item.name === '理论建构型')?.mergedFrom).toContain('经验归纳型');
    expect(store.listStructureMap()).toContainEqual({
      original: '经验归纳型',
      current: '理论建构型',
      pinned: false
    });

    store.applyStructureTypeRuling({ action: 'reject', name: '杂糅型', date: '2026-12-13' });
    expect(store.listStructureTypes().find((item) => item.name === '杂糅型')?.status).toBe('rejected');
  });

  it('flattens a chain into one hop without adding rows', () => {
    // 类型出现篇数在读取时现算：新落一篇宣告同类型的篇目，不需要再跑一次裁决。
    seedReport({ slug: 'r12', documentId: 'd12', title: '论文十二', tags: [], newType: '理论建构型' });
    expect(store.listStructureTypes().find((item) => item.name === '理论建构型')?.reportCount).toBe(2);

    // 编码 → 扎根理论 已存在；再造 扎根理论 → 理论建构型，形成两级链。
    store.applyStructureTagMerge({ mergedLabel: '扎根理论', target: '理论建构型', date: '2026-12-13' });
    const before = store.listStructureMap();
    expect(before.length).toBeGreaterThanOrEqual(2);

    const result = store.normalizeStructureMap();
    expect(result.cycle).toEqual([]);
    expect(result.changed).toBeGreaterThanOrEqual(1);
    // 行数不变（单跳：只改右值，不追加行）。
    expect(store.listStructureMap()).toHaveLength(before.length);
    expect(store.listStructureMap()).toContainEqual({
      original: '编码',
      current: '理论建构型',
      pinned: false
    });
  });

  it('refuses to flatten a cycle instead of guessing which edge to drop', () => {
    // 造环：丙 → 甲 → 乙 → 丙。
    seedReport({ slug: 'r7', documentId: 'd7', title: '论文七', tags: ['甲', '乙', '丙'] });
    seedReport({ slug: 'r8', documentId: 'd8', title: '论文八', tags: ['甲', '乙', '丙'] });
    store.applyStructureTagMerge({ mergedLabel: '甲', target: '乙', date: '2026-12-13' });
    store.applyStructureTagMerge({ mergedLabel: '乙', target: '丙', date: '2026-12-13' });
    store.applyStructureTagMerge({ mergedLabel: '丙', target: '甲', date: '2026-12-13' });

    const result = store.normalizeStructureMap();
    expect(result.changed).toBe(0);
    expect(result.cycle.length).toBeGreaterThan(0);
    // 成环时一行都不改：留给库主裁决，不自动断边。
    expect(result.rows).toBe(store.listStructureMap().length);
  });

  it('builds tag clusters from co-occurrence components', () => {
    seedReport({ slug: 'r9', documentId: 'd9', title: '论文九', tags: ['簇甲', '簇乙', '簇丙'] });
    seedReport({ slug: 'r10', documentId: 'd10', title: '论文十', tags: ['簇甲', '簇乙', '簇丙'] });

    const cluster = store.listStructureTagClusters().find((item) => item.tags.includes('簇甲'));
    expect(cluster).toBeTruthy();
    expect(cluster!.tags).toEqual(expect.arrayContaining(['簇甲', '簇乙', '簇丙']));
    expect(cluster!.papers).toBeGreaterThanOrEqual(2);
    // 只有一个标签的孤立标签不算簇。
    seedReport({ slug: 'r11', documentId: 'd11', title: '论文十一', tags: ['孤立标签'] });
    expect(store.listStructureTagClusters().some((item) => item.tags.includes('孤立标签'))).toBe(false);
  });

  it('keeps anchors append-only and compares blind scores within 2 points', () => {
    store.commitStructureAnchor({
      id: 'anchor-1',
      title: '标杆论文',
      textType: '理论建构型',
      score: 8,
      rationale: '概念界定清楚，每一节都能看出要做什么',
      anchorOn: '2026-12-13'
    });
    expect(() =>
      store.commitStructureAnchor({
        id: 'anchor-1',
        title: '重名',
        textType: '理论建构型',
        score: 5,
        rationale: '这会导致重复写入，应当被拒绝',
        anchorOn: '2026-12-13'
      })
    ).toThrow();
    expect(() =>
      store.commitStructureAnchor({
        id: 'anchor-2',
        title: '理由太短',
        textType: '理论建构型',
        score: 5,
        rationale: '太短',
        anchorOn: '2026-12-13'
      })
    ).toThrow();

    expect(store.compareStructureAnchor({ anchorId: 'anchor-1', blindScore: 7 })).toMatchObject({ diff: 1, pass: true });
    expect(store.compareStructureAnchor({ anchorId: 'anchor-1', blindScore: 4 })).toMatchObject({ diff: 4, pass: false });
  });
});
