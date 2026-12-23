import { describe, expect, it } from 'vitest';
import { validateAnswerContract } from '@studianda/shared';
import {
  MAX_COLLECTED_CITATIONS,
  MAX_SAVED_CITATIONS,
  MAX_VERIFIED_PAGES,
  citedAnchorIdsInText,
  citedDocumentPageRefs,
  mergeVerification,
  selectSavedCitations,
  verificationSummaryFromContract,
  type AgentCitation
} from '../src/agent-citations.js';

function docCitation(anchorId: string, page: number, documentId = 'd1', quote = 'TEST-QUOTE-PLACEHOLDER'): AgentCitation {
  return { documentId, page, quote, anchorId };
}

describe('citedAnchorIdsInText', () => {
  it('按正文首次出现顺序去重，不受重复标记影响', () => {
    expect(citedAnchorIdsInText('TEST-SENTENCE-ALPHA-PLACEHOLDER[[cite:b2]] TEST-SENTENCE-BETA-PLACEHOLDER[[cite:a1]]，TEST-SENTENCE-GAMMA-PLACEHOLDER[[cite:b2]]。')).toEqual(['b2', 'a1']);
  });

  it('没有行内标记时返回空数组', () => {
    expect(citedAnchorIdsInText('没有行内引用')).toEqual([]);
  });
});

describe('selectSavedCitations（证据卫生：只留正文实际引用的来源）', () => {
  const citations: AgentCitation[] = [
    docCitation('a1', 3, 'd1'),
    docCitation('a2', 4, 'd1'),
    docCitation('a3', 5, 'd1'),
    { documentId: 'd1', page: 9, quote: 'TEST-LEGACY-QUOTE-PLACEHOLDER' },
    { kind: 'web', url: 'https://example.test/a', title: '网页 A', quote: '网页引文', anchorId: 'w1', verification: 'snippet' }
  ];

  it('只保留正文引用到的条目，并按首次引用顺序排列', () => {
    const saved = selectSavedCitations('先引[[cite:a2]]，后引[[cite:w1]]，未引用 a1/a3。', citations);
    expect(saved.map((citation) => citation.anchorId)).toEqual(['a2', 'w1']);
    expect(saved.some((citation) => citation.anchorId === 'a3')).toBe(false);
  });

  it('整条回答没有行内锚点时退回本轮来源列表（旧式回答不丢来源）', () => {
    const saved = selectSavedCitations('TEST-UNCITED-LEGACY-ANSWER-PLACEHOLDER。', citations);
    expect(saved).toEqual(citations.slice(0, MAX_SAVED_CITATIONS));
    expect(saved).toHaveLength(citations.length);
  });

  it('保存上限默认 60，且截断靠后的引用', () => {
    expect(MAX_SAVED_CITATIONS).toBe(60);
    const many = Array.from({ length: 65 }, (_item, index) => docCitation('a' + (index + 1), index + 1));
    const text = many.map((citation) => '[[cite:' + citation.anchorId + ']]').join(' ');
    const saved = selectSavedCitations(text, many);
    expect(saved).toHaveLength(60);
    expect(saved[0]?.anchorId).toBe('a1');
    expect(saved[59]?.anchorId).toBe('a60');
  });

  it('收集上限（200）高于保存上限（60）：跨轮旧锚点与靠后的新锚点都能保存', () => {
    expect(MAX_COLLECTED_CITATIONS).toBe(200);
    expect(MAX_COLLECTED_CITATIONS).toBeGreaterThan(MAX_SAVED_CITATIONS);
    // 种子来自会话历史（前几轮），新锚点排在第 60 位之后：合并后的完整集合里都能找到。
    const seeds = [docCitation('old-anchor', 10)];
    const fresh = Array.from({ length: 65 }, (_item, index) => docCitation('n' + index, index + 1));
    const merged = [...seeds, ...fresh];
    const saved = selectSavedCitations('旧来源[[cite:old-anchor]]，新来源[[cite:n64]]。', merged);
    expect(saved.map((citation) => citation.anchorId)).toEqual(['old-anchor', 'n64']);
  });
});

describe('citedDocumentPageRefs（页源去重 + 页数上限）', () => {
  it('按 documentId+page 去重，跳过网页、无锚点与无引文摘录的引用，按正文顺序返回', () => {
    const citations: AgentCitation[] = [
      docCitation('a1', 2, 'd1'),
      docCitation('a2', 2, 'd1'),
      docCitation('a3', 5, 'd2'),
      { documentId: 'd1', page: 7, quote: 'TEST-NO-ANCHOR-PLACEHOLDER' },
      { kind: 'web', url: 'https://example.test/a', title: '网页', quote: 'q', anchorId: 'w1', verification: 'snippet' },
      { documentId: 'd1', page: 8, quote: '', anchorId: 'a4' }
    ];
    const refs = citedDocumentPageRefs('[[cite:a3]] [[cite:a1]] [[cite:a2]] [[cite:w1]] [[cite:a4]]', citations);
    expect(refs).toEqual([
      { documentId: 'd2', page: 5, checkLines: false },
      { documentId: 'd1', page: 2, checkLines: false }
    ]);
  });

  it('页内任一被引用条目带行号时只读一次页行数组（checkLines=true）', () => {
    const citations: AgentCitation[] = [
      { documentId: 'd1', page: 2, quote: 'TEST-QUOTE-A-PLACEHOLDER', anchorId: 'a1' },
      { documentId: 'd1', page: 2, quote: 'TEST-QUOTE-B-PLACEHOLDER', anchorId: 'a2', lineStart: 3, lineEnd: 4 }
    ];
    expect(citedDocumentPageRefs('[[cite:a1]] [[cite:a2]]', citations)).toEqual([
      { documentId: 'd1', page: 2, checkLines: true }
    ]);
  });

  it('最多核验 12 页', () => {
    expect(MAX_VERIFIED_PAGES).toBe(12);
    const citations = Array.from({ length: 20 }, (_item, index) => docCitation('p' + (index + 1), index + 1, 'd1'));
    const text = citations.map((citation) => '[[cite:' + citation.anchorId + ']]').join(' ');
    expect(citedDocumentPageRefs(text, citations)).toHaveLength(12);
  });
});

describe('mergeVerification', () => {
  it('合并两次核验的代码与计数，取较大值并保留模型复核字段', () => {
    const base = {
      codes: ['unresolved_anchor'],
      unresolved: 1,
      sourceChanged: 0,
      misplaced: 0,
      uncited: 2,
      unsupported: 0,
      modelChecked: 3,
      modelUnsupported: 1
    };
    const merged = mergeVerification(base, {
      codes: ['source_changed', 'line_mismatch'],
      unresolved: 0,
      sourceChanged: 1,
      misplaced: 0,
      uncited: 0,
      unsupported: 0,
      lineMismatch: 2
    });
    expect(merged).toEqual({
      codes: ['unresolved_anchor', 'source_changed', 'line_mismatch'],
      unresolved: 1,
      sourceChanged: 1,
      misplaced: 0,
      uncited: 2,
      unsupported: 0,
      lineMismatch: 2,
      modelChecked: 3,
      modelUnsupported: 1
    });
  });

  it('任一侧为空时直接返回另一侧', () => {
    const summary = { codes: ['source_changed'], unresolved: 0, sourceChanged: 1, misplaced: 0, uncited: 0, unsupported: 0 };
    expect(mergeVerification(undefined, summary)).toEqual(summary);
    expect(mergeVerification(summary, undefined)).toEqual(summary);
  });
});

describe('回答契约：页原文/行号核验接入消息摘要', () => {
  const answer = 'TEST-QUOTE-PLACEHOLDER-001。[[cite:a1]]';
  const citation: AgentCitation = {
    documentId: 'd1',
    page: 2,
    quote: 'TEST-QUOTE-PLACEHOLDER-001',
    anchorId: 'a1',
    lineStart: 2,
    lineEnd: 2
  };

  it('页原文仍包含引文时不产生文件变更提示', () => {
    const contract = validateAnswerContract({
      text: answer,
      citations: [citation],
      pageTexts: { 'd1:2': '标题\nTEST-QUOTE-PLACEHOLDER-001' },
      pageLines: { 'd1:2': ['标题', 'TEST-QUOTE-PLACEHOLDER-001'] }
    });
    expect(verificationSummaryFromContract(contract)).toBeUndefined();
  });

  it('页原文找不到引文时把 source_changed 计入摘要（不存原文）', () => {
    const contract = validateAnswerContract({
      text: answer,
      citations: [citation],
      pageTexts: { 'd1:2': 'TEST-CHANGED-PAGE-PLACEHOLDER-002。' },
      pageLines: { 'd1:2': ['标题', 'TEST-CHANGED-PAGE-PLACEHOLDER-002。'] }
    });
    const summary = verificationSummaryFromContract(contract);
    expect(summary?.sourceChanged).toBe(1);
    expect(summary?.codes).toContain('source_changed');
    const serialized = JSON.stringify(summary);
    expect(serialized).not.toContain('TEST-CLAIM-PLACEHOLDER-001');
    expect(serialized).not.toContain('TEST-CHANGED-PAGE-PLACEHOLDER-002');
  });

  it('行号与引文不一致时把 line_mismatch 计入摘要', () => {
    const contract = validateAnswerContract({
      text: answer,
      citations: [{ ...citation, lineStart: 1, lineEnd: 1 }],
      pageTexts: { 'd1:2': '标题\nTEST-QUOTE-PLACEHOLDER-001' },
      pageLines: { 'd1:2': ['标题', 'TEST-QUOTE-PLACEHOLDER-001'] }
    });
    const summary = verificationSummaryFromContract(contract);
    expect(summary?.lineMismatch).toBe(1);
    expect(summary?.codes).toContain('line_mismatch');
  });
});

describe('回答契约：页码弱引用摘要与合并', () => {
  const weakFact = 'TEST-QUOTE-PLACEHOLDER-001（第 2 页）。';

  it('弱引用单列摘要：不报 uncited，严格覆盖率为 0；未读页计入 pageNotRead', () => {
    const contract = validateAnswerContract({
      text: weakFact,
      citations: [],
      weakPageRefs: 'on',
      readPages: [],
      pageDocumentId: 'd1'
    });
    expect(contract.metrics.citationCoverage).toBe(0);
    expect(contract.metrics.weakCitationCoverage).toBe(1);
    const summary = verificationSummaryFromContract(contract);
    expect(summary).toEqual({
      codes: ['page_not_read'],
      unresolved: 0,
      sourceChanged: 0,
      misplaced: 0,
      uncited: 0,
      unsupported: 0,
      lineMismatch: 0,
      webQuote: 0,
      weakCitations: 1,
      weakCited: 1,
      pageNotRead: 1
    });
  });

  it('弱引用已读且无违规时仍返回弱引用摘要；默认 off / 无违规旧行为仍返回 undefined', () => {
    const readOk = validateAnswerContract({
      text: weakFact,
      citations: [],
      weakPageRefs: 'on',
      readPages: [{ documentId: 'd1', page: 2 }],
      pageDocumentId: 'd1'
    });
    expect(verificationSummaryFromContract(readOk)).toEqual({
      codes: [],
      unresolved: 0,
      sourceChanged: 0,
      misplaced: 0,
      uncited: 0,
      unsupported: 0,
      lineMismatch: 0,
      webQuote: 0,
      weakCitations: 1,
      weakCited: 1
    });
    const legacy = validateAnswerContract({
      text: 'TEST-QUOTE-PLACEHOLDER-001[[cite:a1]]。',
      citations: [{ documentId: 'd1', page: 2, quote: 'TEST-QUOTE-PLACEHOLDER-001', anchorId: 'a1' }]
    });
    expect(verificationSummaryFromContract(legacy)).toBeUndefined();
  });

  it('mergeVerification 合并弱引用字段，且不影响既有字段', () => {
    const base = {
      codes: ['page_not_read'] as string[],
      unresolved: 0,
      sourceChanged: 0,
      misplaced: 0,
      uncited: 0,
      unsupported: 0,
      weakCitations: 1,
      weakCited: 1,
      pageNotRead: 1
    };
    const merged = mergeVerification(base, {
      codes: ['source_changed'],
      unresolved: 0,
      sourceChanged: 1,
      misplaced: 0,
      uncited: 0,
      unsupported: 0
    });
    expect(merged).toMatchObject({
      codes: ['page_not_read', 'source_changed'],
      sourceChanged: 1,
      weakCitations: 1,
      weakCited: 1,
      pageNotRead: 1
    });
    // 无弱引用的两次核验合并结果仍不出现新的可选字段（旧断言保持）。
    expect(mergeVerification(
      { codes: [], unresolved: 0, sourceChanged: 0, misplaced: 0, uncited: 0, unsupported: 0 },
      { codes: ['line_mismatch'], unresolved: 0, sourceChanged: 0, misplaced: 0, uncited: 0, unsupported: 0, lineMismatch: 1 }
    )).toEqual({
      codes: ['line_mismatch'],
      unresolved: 0,
      sourceChanged: 0,
      misplaced: 0,
      uncited: 0,
      unsupported: 0,
      lineMismatch: 1
    });
  });
});
