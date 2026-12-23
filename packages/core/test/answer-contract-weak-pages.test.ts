import { describe, expect, it } from 'vitest';
import { validateAnswerContract } from '@studianda/shared';

const WEAK_FACT = 'TEST-QUOTE-PLACEHOLDER-001（第 2 页）。';

describe('回答契约：页码弱引用（weakPageRefs）', () => {
  it('默认 off：旧调用的违规、严格覆盖率与输出语义保持不变', () => {
    const legacy = validateAnswerContract({ text: WEAK_FACT, citations: [] });
    expect(legacy.violations.map((item) => item.code)).toContain('uncited_fact');
    expect(legacy.metrics.citationCoverage).toBe(0);
    expect(legacy.metrics.weakPageCitations).toBe(0);
    expect(legacy.metrics.weakCitedSentences).toBe(0);
    expect(legacy.metrics.weakCitationCoverage).toBe(0);
    expect(legacy.weakPageCitations).toEqual([]);

    // 即使传了 readPages，off 也不产生 page_not_read。
    const offWithReads = validateAnswerContract({
      text: WEAK_FACT,
      citations: [],
      weakPageRefs: 'off',
      readPages: [{ documentId: 'd1', page: 9 }],
      pageDocumentId: 'd1'
    });
    expect(offWithReads.violations.map((item) => item.code)).toEqual(['uncited_fact']);
    expect(offWithReads.metrics.weakPageCitations).toBe(0);
  });

  it('句末中文页码/括号标注/英文 p.N、pp.N-M 识别为弱引用，不再报 uncited_fact', () => {
    const text = [
      'TEST-QUOTE-PLACEHOLDER-001（第 2 页）。',
      'The TEST-EN-CLAIM-PLACEHOLDER (p. 4).',
      'The TEST-EN-METHODS-PLACEHOLDER (pp. 3–5).',
      'TEST-QUOTE-PLACEHOLDER-001，见第 6 页。'
    ].join('\n');
    const result = validateAnswerContract({ text, citations: [], weakPageRefs: 'on' });
    expect(result.violations).toEqual([]);
    expect(result.uncitedSentences).toEqual([]);
    expect(result.metrics.sourceSentences).toBe(4);
    expect(result.metrics.citedSourceSentences).toBe(0);
    // 严格覆盖率不被弱引用抬高。
    expect(result.metrics.citationCoverage).toBe(0);
    expect(result.metrics.weakCitedSentences).toBe(4);
    expect(result.metrics.weakPageCitations).toBe(4);
    expect(result.metrics.weakCitationCoverage).toBe(1);
    expect(result.metrics.anchorCount).toBe(0);
    expect(result.weakPageCitations).toEqual([
      expect.objectContaining({ page: 2, pageEnd: 2, read: null }),
      expect.objectContaining({ page: 4, pageEnd: 4, read: null }),
      expect.objectContaining({ page: 3, pageEnd: 5, read: null }),
      expect.objectContaining({ page: 6, pageEnd: 6, read: null })
    ]);
  });

  it('支持句末无括号页码、多个连续页码标注与括号内页码句中标注', () => {
    const result = validateAnswerContract({
      text: [
        'TEST-QUOTE-PLACEHOLDER-001，第 2 页。',
        'TEST-METRIC-PLACEHOLDER为 TEST-COUNT-PLACEHOLDER（第 3 页），TEST-CLAIM-PLACEHOLDER-002。',
        'TEST-QUOTE-PLACEHOLDER-001（第 4 页）、（第 5 页）。'
      ].join('\n'),
      citations: [],
      weakPageRefs: 'on'
    });
    expect(result.violations).toEqual([]);
    expect(result.weakPageCitations.map((item) => item.page)).toEqual([2, 3, 4, 5]);
    expect(result.metrics.weakCitedSentences).toBe(3);
  });

  it('句中页码提及不识别为弱引用：仍报 uncited_fact', () => {
    const cases = [
      'TEST-INLINE-PAGE-MENTION-PLACEHOLDER-001 第 3 页图 2 TEST-INLINE-PAGE-MENTION-PLACEHOLDER-002。',
      '第 3 页的研究表明，TEST-CLAIM-PLACEHOLDER-001。',
      '（第 3 页图 2）TEST-INLINE-PAGE-MENTION-PLACEHOLDER-003。',
      '根据第 3 页，TEST-CLAIM-PLACEHOLDER-001。',
      'As TEST-EN-REF-PLACEHOLDER on p. 3 of TEST-EN-SECTION-PLACEHOLDER, TEST-EN-CLAIM-PLACEHOLDER.'
    ];
    for (const sentence of cases) {
      const result = validateAnswerContract({ text: sentence, citations: [], weakPageRefs: 'on' });
      expect(result.metrics.weakPageCitations, sentence).toBe(0);
      expect(result.violations.map((item) => item.code), sentence).toEqual(['uncited_fact']);
      expect(result.metrics.citationCoverage, sentence).toBe(0);
    }
  });

  it('有严格 anchor 的句子不重复计弱引用，也不降低严格指标', () => {
    const citations = [{ documentId: 'd1', page: 2, quote: 'TEST-QUOTE-PLACEHOLDER-001', anchorId: 'a1' }];
    const result = validateAnswerContract({
      text: 'TEST-QUOTE-PLACEHOLDER-001（第 2 页）[[cite:a1]]。',
      citations,
      weakPageRefs: 'on',
      readPages: [{ documentId: 'd1', page: 2 }],
      pageDocumentId: 'd1'
    });
    expect(result.violations).toEqual([]);
    expect(result.weakPageCitations).toEqual([]);
    expect(result.metrics.weakPageCitations).toBe(0);
    expect(result.metrics.weakCitedSentences).toBe(0);
    expect(result.metrics.citationCoverage).toBe(1);
    expect(result.metrics.citedSourceSentences).toBe(1);
  });

  it('混合句：严格引用、弱引用与无引用分别统计，覆盖率分列', () => {
    const citations = [{ documentId: 'd1', page: 2, quote: 'TEST-QUOTE-PLACEHOLDER-001', anchorId: 'a1' }];
    const result = validateAnswerContract({
      text: [
        'TEST-QUOTE-PLACEHOLDER-001[[cite:a1]]。',
        'TEST-WEAK-SENTENCE-PLACEHOLDER-001（第 4 页）。',
        'TEST-UNCITED-SENTENCE-PLACEHOLDER-001。'
      ].join('\n'),
      citations,
      weakPageRefs: 'on'
    });
    expect(result.violations.map((item) => item.code)).toEqual(['uncited_fact']);
    expect(result.uncitedSentences).toHaveLength(1);
    expect(result.metrics.sourceSentences).toBe(3);
    expect(result.metrics.citedSourceSentences).toBe(1);
    expect(result.metrics.citationCoverage).toBeCloseTo(1 / 3);
    expect(result.metrics.weakCitedSentences).toBe(1);
    expect(result.metrics.weakPageCitations).toBe(1);
    expect(result.metrics.weakCitationCoverage).toBeCloseTo(1 / 3);
  });

  it('传 readPages + pageDocumentId：已读页不报警，未读页报 page_not_read（只警示不改写）', () => {
    const readOk = validateAnswerContract({
      text: WEAK_FACT,
      citations: [],
      weakPageRefs: 'on',
      readPages: [{ documentId: 'd1', page: 2 }],
      pageDocumentId: 'd1'
    });
    expect(readOk.violations).toEqual([]);
    expect(readOk.weakPageCitations[0]).toMatchObject({ page: 2, documentId: 'd1', read: true });
    expect(readOk.metrics.citationCoverage).toBe(0);

    const unread = validateAnswerContract({
      text: WEAK_FACT,
      citations: [],
      weakPageRefs: 'on',
      readPages: [{ documentId: 'd1', page: 9 }],
      pageDocumentId: 'd1'
    });
    expect(unread.violations.map((item) => item.code)).toEqual(['page_not_read']);
    expect(unread.violations[0]?.detail).toContain('第 2 页');
    expect(unread.violations[0]?.detail).toContain('d1');
    expect(unread.uncitedSentences).toEqual([]);
    expect(unread.weakPageCitations[0]).toMatchObject({ page: 2, read: false });
    // 只警示：弱引用仍被记录，严格覆盖率仍为 0，不会被删改或抬高。
    expect(unread.metrics.weakPageCitations).toBe(1);
    expect(unread.metrics.weakCitedSentences).toBe(1);
    expect(unread.metrics.citationCoverage).toBe(0);
  });

  it('页码范围：任一页未读即警示；未指定 pageDocumentId 时按任一已读文献保守匹配', () => {
    const rangeText = 'The TEST-EN-METHODS-PLACEHOLDER (pp. 3–5).';
    const missingOne = validateAnswerContract({
      text: rangeText,
      citations: [],
      weakPageRefs: 'on',
      readPages: [{ documentId: 'd1', page: 3 }, { documentId: 'd1', page: 5 }],
      pageDocumentId: 'd1'
    });
    expect(missingOne.violations.map((item) => item.code)).toEqual(['page_not_read']);
    expect(missingOne.violations[0]?.detail).toContain('第 3–5 页');
    expect(missingOne.weakPageCitations[0]).toMatchObject({ page: 3, pageEnd: 5, read: false });

    const allReadOtherDoc = validateAnswerContract({
      text: WEAK_FACT,
      citations: [],
      weakPageRefs: 'on',
      readPages: [{ documentId: 'd2', page: 2 }]
    });
    expect(allReadOtherDoc.violations).toEqual([]);
    expect(allReadOtherDoc.weakPageCitations[0]).toMatchObject({ page: 2, documentId: null, read: true });

    const wrongDoc = validateAnswerContract({
      text: WEAK_FACT,
      citations: [],
      weakPageRefs: 'on',
      readPages: [{ documentId: 'd2', page: 2 }],
      pageDocumentId: 'd1'
    });
    expect(wrongDoc.violations.map((item) => item.code)).toEqual(['page_not_read']);

    const explicitlyEmptyReads = validateAnswerContract({
      text: WEAK_FACT,
      citations: [],
      weakPageRefs: 'on',
      readPages: []
    });
    expect(explicitlyEmptyReads.violations.map((item) => item.code)).toEqual(['page_not_read']);
    expect(explicitlyEmptyReads.weakPageCitations[0]?.read).toBe(false);
  });

  it('未传 readPages 时 read 为 null，不产生 provenance 警示', () => {
    const result = validateAnswerContract({ text: WEAK_FACT, citations: [], weakPageRefs: 'on' });
    expect(result.violations).toEqual([]);
    expect(result.weakPageCitations[0]).toMatchObject({ page: 2, documentId: null, read: null });
    expect(result.metrics.weakCitationCoverage).toBe(1);
    expect(result.metrics.citationCoverage).toBe(0);
  });

  it('非文献段落/过短句子不被当作弱引用；带引用标记的句末页码仍优先按严格锚点处理', () => {
    const nonSource = validateAnswerContract({
      text: '**补充 · 非文献内容**\nTEST-NON-SOURCE-PLACEHOLDER-001（第 9 页）。',
      citations: [],
      weakPageRefs: 'on',
      readPages: []
    });
    expect(nonSource.violations).toEqual([]);
    expect(nonSource.metrics.weakPageCitations).toBe(0);

    const unresolvedStrict = validateAnswerContract({
      text: 'TEST-QUOTE-PLACEHOLDER-001（第 2 页）[[cite:missing]]。',
      citations: [],
      weakPageRefs: 'on',
      readPages: []
    });
    expect(unresolvedStrict.violations.map((item) => item.code)).toEqual(['unresolved_anchor']);
    expect(unresolvedStrict.metrics.weakPageCitations).toBe(0);
    expect(unresolvedStrict.metrics.weakCitedSentences).toBe(0);
  });
});
