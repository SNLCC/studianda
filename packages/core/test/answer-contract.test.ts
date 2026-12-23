import { describe, expect, it } from 'vitest';
import { validateAnswerContract } from '@studianda/shared';

const citations = [{ documentId: 'd1', page: 2, quote: '示例合成数据：共 128 条测试记录，来自三处模拟来源', anchorId: 'a1' }];
const pageTexts = { 'd1:2': '摘要\n示例合成数据：共 128 条测试记录，来自三处模拟来源，覆盖三地。' };

describe('validateAnswerContract', () => {
  it('passes a cited fact and ignores labeled supplement sections', () => {
    const result = validateAnswerContract({
      text: '示例合成数据：共 128 条测试记录，来自三处模拟来源[[cite:a1]]。\n\n**补充 · 非文献内容**\n这类研究常见局限包括样本代表性有限。',
      citations,
      pageTexts
    });
    expect(result.violations).toEqual([]);
    expect(result.metrics.citationCoverage).toBe(1);
    expect(result.metrics.anchorResolveRate).toBe(1);
    expect(result.anchors[0]?.sourceChanged).toBe(false);
  });

  it('flags an uncited factual sentence', () => {
    const result = validateAnswerContract({ text: '示例合成数据：共 128 条测试记录，来自三处模拟来源。', citations });
    expect(result.violations.map((item) => item.code)).toContain('uncited_fact');
    expect(result.metrics.citationCoverage).toBe(0);
  });

  it('flags unresolved anchors', () => {
    const result = validateAnswerContract({
      text: '示例合成数据：共 128 条测试记录，来自三处模拟来源[[cite:zzz]]。',
      citations: []
    });
    expect(result.violations.map((item) => item.code)).toContain('unresolved_anchor');
    expect(result.metrics.anchorResolveRate).toBe(0);
  });

  it('flags source_changed when the quote is no longer on the page', () => {
    const result = validateAnswerContract({
      text: '示例合成数据：共 128 条测试记录，来自三处模拟来源[[cite:a1]]。',
      citations,
      pageTexts: { 'd1:2': '这一页的正文已经改过。' }
    });
    expect(result.violations.map((item) => item.code)).toContain('source_changed');
  });

  it('flags a marker that is not at the sentence end', () => {
    const result = validateAnswerContract({
      text: '示例[[cite:a1]]合成数据：共 128 条测试记录，来自三处模拟来源。',
      citations
    });
    expect(result.violations.map((item) => item.code)).toContain('misplaced_anchor');
  });

  it('accepts a marker placed immediately after sentence punctuation', () => {
    const result = validateAnswerContract({
      text: '示例合成数据：共 128 条测试记录，来自三处模拟来源。[[cite:a1]]',
      citations
    });
    expect(result.violations).toEqual([]);
    expect(result.metrics.citationCoverage).toBe(1);
  });

  it('enforces the auto mode marker when required', () => {
    const missing = validateAnswerContract({
      text: '示例合成数据：共 128 条测试记录，来自三处模拟来源[[cite:a1]]。',
      citations,
      requireAutoModeMarker: true
    });
    expect(missing.violations.map((item) => item.code)).toContain('missing_auto_mode_marker');

    const present = validateAnswerContract({
      text: '<!--studianda-mode:source-first:问题指向文献-->\n示例合成数据：共 128 条测试记录，来自三处模拟来源[[cite:a1]]。',
      citations,
      requireAutoModeMarker: true
    });
    expect(present.violations).toEqual([]);
    expect(present.autoMode).toEqual({ mode: 'source-first', reason: '问题指向文献' });
  });

  it('verifies lineStart/lineEnd against page lines', () => {
    const result = validateAnswerContract({
      text: '示例合成数据：共 128 条测试记录，来自三处模拟来源[[cite:a1]]。',
      citations: [{ documentId: 'd1', page: 2, quote: '示例合成数据：共 128 条测试记录，来自三处模拟来源', anchorId: 'a1', lineStart: 2, lineEnd: 2 }],
      pageLines: { 'd1:2': ['标题', '示例合成数据：共 128 条测试记录，来自三处模拟来源'] }
    });
    expect(result.violations).toEqual([]);
    expect(result.metrics.lineAnchors).toBe(1);
    expect(result.metrics.lineHitRate).toBe(1);
  });

  it('accepts a cross-line quote when the tool collapsed it to one line', () => {
    // 工具返回的 quote 常把跨行原文压成单行；行号区间覆盖多行时，先按换行拼接再
    // 归一化空白，否则会把 "…结束。下一句…" 拼成无分隔字符串而误报 line_mismatch。
    const result = validateAnswerContract({
      text: '第一句结束。下一句开始，这里是收尾[[cite:a1]]。',
      citations: [{ documentId: 'd1', page: 3, quote: '第一句结束。 下一句开始，这里是收尾', anchorId: 'a1', lineStart: 4, lineEnd: 5 }],
      pageLines: { 'd1:3': ['标题', '前言', '引言', '第一句结束。', '下一句开始，这里是收尾'] }
    });
    expect(result.lineMismatchAnchorIds).toEqual([]);
    expect(result.metrics.lineHitRate).toBe(1);
  });

  it('flags line metadata that does not contain the quote', () => {
    const result = validateAnswerContract({
      text: '示例合成数据：共 128 条测试记录，来自三处模拟来源[[cite:a1]]。',
      citations: [{ documentId: 'd1', page: 2, quote: '示例合成数据：共 128 条测试记录，来自三处模拟来源', anchorId: 'a1', lineStart: 1, lineEnd: 1 }],
      pageLines: { 'd1:2': ['标题', '示例合成数据：共 128 条测试记录，来自三处模拟来源'] }
    });
    expect(result.violations.map((item) => item.code)).toContain('line_mismatch');
    expect(result.metrics.lineHitRate).toBe(0);
  });

  it('flags a claim that its quote does not support (rule-based, no model)', () => {
    const result = validateAnswerContract({
      text: '示例合成数据：共 200 条测试记录。[[cite:a1]]',
      citations: [{ documentId: 'd1', page: 2, quote: '示例合成数据：共 128 条测试记录', anchorId: 'a1' }],
      semanticSupport: 'rules'
    });
    expect(result.violations.map((item) => item.code)).toContain('unsupported_claim');
    expect(result.metrics.semanticUnsupported).toBe(1);
    expect(result.metrics.semanticSupportRate).toBe(0);
  });

  it('passes a web citation and reports web metrics', () => {
    const result = validateAnswerContract({
      text: 'DeepSeek Search API 每 1,000 次成功请求收费 $0.75[[cite:w1]]。',
      citations: [{ kind: 'web', url: 'https://docs.test/quick_start/pricing/', title: 'Pricing', anchorId: 'w1', quote: '每 1,000 次成功请求 $0.75', verification: 'fetched' }]
    });
    expect(result.violations).toEqual([]);
    expect(result.metrics.webCitations).toBe(1);
    expect(result.anchors[0]?.kind).toBe('web');
  });

  it('flags a web quote that is not in the fetched page', () => {
    const result = validateAnswerContract({
      text: '价格是 $0.75[[cite:w1]]。',
      citations: [{ kind: 'web', url: 'https://docs.test/pricing', title: 'Pricing', anchorId: 'w1', quote: '价格是 $0.75', verification: 'fetched' }],
      webPages: { 'https://docs.test/pricing': '价格以官网为准，会不定期调整。' }
    });
    expect(result.violations.map((item) => item.code)).toContain('web_quote_not_found');
    expect(result.metrics.webQuoteChecked).toBe(1);
    expect(result.metrics.webQuoteVerified).toBe(0);
  });

  it('rejects web citations in only-source mode', () => {
    const result = validateAnswerContract({
      text: '外部价格是 $0.75[[cite:w1]]。',
      citations: [{ kind: 'web', url: 'https://docs.test/pricing', title: 'Pricing', anchorId: 'w1', quote: '价格', verification: 'snippet' }],
      answerMode: 'only-source'
    });
    expect(result.violations.map((item) => item.code)).toContain('web_in_only_source');
  });

  it('flags an unresolved web anchor', () => {
    const result = validateAnswerContract({
      text: '外部信息[[cite:w404]]。',
      citations: []
    });
    expect(result.violations.map((item) => item.code)).toContain('unresolved_anchor');
  });

  it('passes a supported claim with rule-based semantic check', () => {
    const result = validateAnswerContract({
      text: '示例合成数据：共 128 条测试记录。[[cite:a1]]',
      citations: [{ documentId: 'd1', page: 2, quote: '示例合成数据：共 128 条测试记录，来自三处模拟来源', anchorId: 'a1' }],
      semanticSupport: 'rules'
    });
    expect(result.violations).toEqual([]);
    expect(result.metrics.semanticSupported).toBe(1);
  });
});

