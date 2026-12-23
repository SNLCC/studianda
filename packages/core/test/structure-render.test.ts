import { describe, expect, it } from 'vitest';
import type { ExtractionPayload } from '../src/structure-model/types.js';
import { renderReport, slugify } from '../src/structure-model/render.js';
import { parseAnchors } from '../src/store/structure.js';

/**
 * 渲染契约：篇目 markdown 是「机器索引 + 人读正文」的混合体。
 *
 * 这里锁四件事：front matter 字段齐全、AI 标识在正文顶部、五栏/评分表是合法表格、
 * 引文只转义竖线不转义反斜杠（逐字比对依赖原文），以及对象数组不会被渲染成 [object Object]。
 */

const payload = (): ExtractionPayload => ({
  meta: {
    title: '论方法',
    authors: '张三',
    year: '2024',
    venue: '示例社会学集刊',
    boundary: 'single',
    lowDecomposability: false,
    tags: [{ name: '扎根理论' }, { name: '编码' }],
    toVerify: ['年份待核']
  },
  understanding: '这篇在立问题。',
  slots: [
    {
      cite: { blockId: 'b1', hash: 'h1' },
      label: '1 引言',
      action: '提出',
      object: '问题',
      purpose: '让读者知道要解决什么',
      evidence: '本文讨论“结构|建模”为什么值得做，以及它如何影响写作质量。'
    }
  ],
  emergent: {
    coreThesis: '结构建模能提升写作质量',
    sectionTitles: [{ cite: { blockId: 'b2', hash: 'h2' }, title: '1 引言' }],
    openingClosing: '开门见山，结尾收束'
  },
  scores: [
    { level: 'article', score: 7, rationale: '问题清楚，方法可复现' },
    { level: 'node', target: { blockId: 'b2', hash: 'h2' }, score: 8, rationale: '引言层层收窄' }
  ],
  newTypeProposal: { name: '理论建构型', definition: '以概念建构为主线' }
});

const pending = (overrides: Partial<Parameters<typeof renderReport>[0]> = {}) => ({
  payload: payload(),
  slug: '论方法-张三-2024',
  documentId: 'doc-1',
  revision: 'rev-a',
  parserVersion: 'blocks/2',
  status: 'ok' as const,
  origin: 'agent' as const,
  agentName: 'pi',
  generatedOn: '2026-12-13',
  model: 'deepseek-chat',
  anchorPages: { b1: 3 },
  ...overrides
});

describe('renderReport', () => {
  it('writes a complete front matter block', () => {
    const markdown = renderReport(pending());
    const front = markdown.slice(0, markdown.indexOf('---', 4));
    for (const key of [
      'slug:',
      'documentId:',
      'title:',
      'authors:',
      'year:',
      'boundary:',
      'status: ok',
      'articleScore: 7',
      'slotCount: 1',
      'revision: rev-a',
      'origin: agent',
      'agentName: pi',
      'generatedOn: 2026-12-13',
      'model: deepseek-chat',
      'tags: [扎根理论, 编码]',
      'newType: 理论建构型',
      'ai: true'
    ]) {
      expect(front).toContain(key);
    }
  });

  it('puts a visible AI notice at the top of the body', () => {
    const markdown = renderReport(pending());
    expect(markdown).toContain('AI 生成内容');
    expect(markdown).toContain('deepseek-chat');
    expect(markdown).toContain('未改写');
  });

  it('renders the five-column table and the three-level score table', () => {
    const markdown = renderReport(pending());
    expect(markdown).toContain('| # | 位置 | 动作 | 对象 | 目的 | 原文引文 |');
    expect(markdown).toContain('| 1 | 1 引言 | 提出 | 问题 | 让读者知道要解决什么 |');
    expect(markdown).toContain('| 层级 | 位置 | 分数 | 理由 |');
    expect(markdown).toContain('| article | — | 7 | 问题清楚，方法可复现 |');
    expect(markdown).toContain('| node | b2 | 8 | 引言层层收窄 |');
  });

  it('escapes pipes in evidence but leaves backslashes alone', () => {
    const markdown = renderReport(pending());
    expect(markdown).toContain('结构\\|建模');
    // 引文里没有反斜杠，不应被额外转义。
    expect(markdown).not.toContain('\\\\|');
  });

  it('never prints [object Object] for object arrays', () => {
    const markdown = renderReport(pending());
    expect(markdown).not.toContain('[object Object]');
    expect(markdown).toContain('1 引言');
  });

  it('marks a needs_review record in the front matter', () => {
    const markdown = renderReport(pending({ status: 'needs_review' }));
    expect(markdown).toContain('status: needs_review');
  });

  it('writes a machine anchor comment so the record can jump back to the page', () => {
    const markdown = renderReport(pending());
    const anchors = parseAnchors(markdown);
    expect(anchors).toEqual([{ slot: 1, blockId: 'b1', hash: 'h1', page: 3 }]);
    // 块 id 不进入人读表格，只放在注释里。
    expect(markdown).toContain('<!-- structure-anchors:');
  });

  it('tolerates a hand-broken anchor comment', () => {
    expect(parseAnchors('<!-- structure-anchors: [{oops -->')).toEqual([]);
    expect(parseAnchors('no comment here')).toEqual([]);
  });

  it('exempts understanding / slots / scores for a low-decomposability record', () => {
    const low = payload();
    low.meta.lowDecomposability = true;
    low.slots = [];
    low.scores = [];
    low.understanding = '';
    const markdown = renderReport(pending({ payload: low }));
    expect(markdown).toContain('低可拆解度');
    expect(markdown).not.toContain('| 1 |');
  });
});

describe('slugify', () => {
  it('builds a stable slug from title / first author / year', () => {
    expect(slugify('论 方法：一个研究', '张三、李四', '2024')).toBe('论-方法-一个研究-张三-2024');
  });

  it('falls back to untitled and caps the length', () => {
    expect(slugify('', '', '')).toBe('untitled');
    expect(slugify('长'.repeat(200), '', '').length).toBeLessThanOrEqual(80);
  });
});
