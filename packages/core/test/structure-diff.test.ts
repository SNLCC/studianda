import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { Store } from '../src/store.js';
import { parseScores, parseSlots } from '../src/store/structure.js';

/**
 * 结构 diff 与 Markdown 提纲导出。
 *
 * 解析只认我们自己 render 出来的两种表；这里用真实 Store 落文件再读回来，
 * 保证「渲染 → 解析」这一对不漂。
 */

const root = mkdtempSync(join(tmpdir(), 'studianda-structure-diff-'));
const store = new Store(root);

afterAll(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});

const reportMarkdown = (slug: string, rows: Array<[string, string, string, string, string]>, score: number): string =>
  [
    '---',
    `slug: ${slug}`,
    'status: ok',
    `articleScore: ${score}`,
    '---',
    '',
    '## 2. 落格段',
    '',
    '### 2.1 五栏',
    '',
    '| # | 位置 | 动作 | 对象 | 目的 | 原文引文 |',
    '|---|---|---|---|---|---|',
    ...rows.map(
      ([label, action, object, purpose, evidence], index) =>
        `| ${index + 1} | ${label} | ${action} | ${object} | ${purpose} | ${evidence} |`
    ),
    '',
    '### 2.3 三层评分',
    '',
    '| 层级 | 位置 | 分数 | 理由 |',
    '|---|---|---|---|',
    `| article | — | ${score} | 方法可复现 |`,
    ''
  ].join('\n');

function seed(slug: string, documentId: string, markdownBody: string, score: number): void {
  store.saveStructureReport({
    slug,
    documentId,
    title: slug,
    authors: '张三',
    year: '2024',
    venue: '',
    boundary: 'single',
    status: 'ok',
    lowDecomposability: false,
    articleScore: score,
    slotCount: 2,
    revision: 'rev-a',
    parserVersion: 'blocks/2',
    origin: 'agent',
    agentName: 'pi',
    generatedOn: '2026-12-13',
    tags: [],
    markdown: markdownBody
  });
}

seed(
  'r-a',
  'd-a',
  reportMarkdown(
    'r-a',
    [
      ['1 引言', '提出', '问题', '让读者知道要解决什么', '本文讨论结构建模为什么值得做'],
      ['2 方法', '说明', '编码流程', '让读者能复现', '我们采用扎根理论的三级编码']
    ],
    7
  ),
  7
);
seed(
  'r-b',
  'd-b',
  reportMarkdown(
    'r-b',
    [
      ['1 引言', '提出', '问题', '让读者知道要解决什么', '本文关心写作质量如何被结构影响'],
      ['3 讨论', '限定', '结论边界', '防止过度概括', '这些发现只在中文期刊样本上成立']
    ],
    5
  ),
  5
);

describe('parseSlots / parseScores', () => {
  it('parses our rendered tables', () => {
    const report = store.getStructureReport('r-a')!;
    const slots = parseSlots(report.content);
    expect(slots).toHaveLength(2);
    expect(slots[1]).toMatchObject({ label: '2 方法', action: '说明', object: '编码流程' });

    const scores = parseScores(report.content);
    expect(scores).toEqual([{ level: 'article', target: '—', score: 7, rationale: '方法可复现' }]);
  });
});

describe('diffReports', () => {
  it('aligns by location and counts shared / only-A / only-B', () => {
    const diff = store.diffStructureReports('r-a', 'r-b')!;
    expect(diff.shared).toBe(1);
    expect(diff.onlyA).toBe(1);
    expect(diff.onlyB).toBe(1);
    expect(diff.scoreDelta).toBe(-2);

    const intro = diff.rows.find((row) => row.label === '1 引言')!;
    expect(intro.actionSame).toBe(true);
    expect(intro.a?.object).toBe('问题');

    const method = diff.rows.find((row) => row.label === '2 方法')!;
    expect(method.b).toBeUndefined();
  });

  it('returns null when one side does not exist', () => {
    expect(store.diffStructureReports('r-a', 'nope')).toBeNull();
  });
});

describe('modelOutline', () => {
  it('turns three-part entries into a pasteable Markdown outline', () => {
    const saved = store.saveStructureModel({
      typeName: '理论建构型',
      kind: 'type',
      body: [
        '位置：1 引言',
        '任务：把研究问题限定到可检验的范围',
        '成功标准：读者能看出自变量与因变量',
        '样本出处：《某文》（张三, 2024）· 1 引言',
        '',
        '位置：2 方法',
        '任务：说明编码流程',
        '成功标准：读者能按描述复现编码',
        ''
      ].join('\n') + '\n' + '补'.repeat(60),
      sampleSize: 2,
      sampleSlugs: ['r-a', 'r-b'],
      generatedOn: '2026-12-13',
      fingerprint: 'fp-test'
    });

    const outline = store.structureOutline(saved.id)!;
    expect(outline.entries).toBeGreaterThanOrEqual(1);
    expect(outline.filename).toContain('写作大纲');
    expect(outline.markdown).toContain('理论建构型 · 写作提纲');
    expect(outline.markdown).toContain('任务：');
    expect(outline.markdown).toContain('成功标准：');
  });

  it('falls back to the whole body when no three-part entry is found', () => {
    const saved = store.saveStructureModel({
      typeName: '经验归纳型',
      kind: 'type',
      body: '这段模型没有三段式条目。'.repeat(10),
      sampleSize: 2,
      sampleSlugs: [],
      generatedOn: '2026-12-13'
    });
    const outline = store.structureOutline(saved.id)!;
    expect(outline.entries).toBe(0);
    expect(outline.markdown).toContain('这段模型没有三段式条目');
  });

  it('returns null for an unknown model id', () => {
    expect(store.structureOutline('nope')).toBeNull();
  });

  it('links an outline entry to the original page when the evidence names a report', () => {
    store.saveStructureReport({
      slug: 'r-anchor',
      documentId: 'doc-anchor',
      title: '标杆论文',
      authors: '李四',
      year: '2023',
      venue: '',
      boundary: 'single',
      status: 'ok',
      lowDecomposability: false,
      articleScore: 8,
      slotCount: 1,
      revision: 'rev-a',
      parserVersion: 'blocks/2',
      origin: 'agent',
      agentName: 'pi',
      generatedOn: '2026-12-13',
      tags: [],
      markdown: [
        '---',
        'title: 标杆论文',
        'documentId: doc-anchor',
        'slug: r-anchor',
        'status: ok',
        'articleScore: 8',
        '---',
        '',
        '| # | 位置 | 动作 | 对象 | 目的 | 原文引文 |',
        '|---|---|---|---|---|---|',
        '| 1 | 1 引言 | 提出 | 问题 | 铺垫 | 我们研究结构 |',
        '',
        '<!-- structure-anchors: [{"slot":1,"blockId":"b7","hash":"h7","page":5}] -->',
        ''
      ].join('\n')
    });

    const saved = store.saveStructureModel({
      typeName: '理论建构型',
      kind: 'type',
      body:
        [
          '位置：1 引言',
          '任务：把研究问题限定到可检验的范围',
          '成功标准：读者能看出范围',
          '样本出处：《标杆论文》（李四, 2023）· 1 引言'
        ].join('\n') +
        '\n' +
        '补'.repeat(60),
      sampleSize: 1,
      sampleSlugs: ['r-anchor'],
      generatedOn: '2026-12-13'
    });

    const outline = store.structureOutline(saved.id)!;
    expect(outline.markdown).toContain('[1 引言](studianda-structure:doc-anchor?p=5)');
  });
});
