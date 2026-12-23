import { describe, expect, it } from 'vitest';
import { normalizeCitationMarkers } from '@studianda/shared';
import {
  citationByAnchorId,
  citationNumberMap,
  citationsFromToolEvent,
  citationsFromPiHistory,
  collectCitations,
  stripFetchedText,
  isWebCitation,
  type AgentCitation
} from '../src/agent-citations.js';

describe('citationNumberMap', () => {
  const citations: AgentCitation[] = [
    { documentId: 'd1', page: 3, quote: 'first', anchorId: 'a1' },
    { documentId: 'd1', page: 4, quote: 'second', anchorId: 'a2' }
  ];

  it('numbers anchors by first appearance in the answer, not by citation list order', () => {
    const text = '结论一。[[cite:a2]] 结论二。[[cite:a1]]';
    expect(citationNumberMap(text, citations)).toEqual({ a2: 1, a1: 2 });
  });

  it('only numbers anchors that resolve to a citation', () => {
    const text = '有依据。[[cite:missing]]';
    expect(citationNumberMap(text, citations)).toEqual({});
  });

  it('returns an empty map when the answer has no inline markers', () => {
    expect(citationNumberMap('没有行内引用', citations)).toEqual({});
  });
});

describe('citationByAnchorId', () => {
  it('resolves an anchor id to its citation', () => {
    const citations: AgentCitation[] = [{ documentId: 'd1', page: 7, quote: 'q', anchorId: 'a9' }];
    const hit = citationByAnchorId(citations, 'a9');
    expect(hit && !isWebCitation(hit) ? hit.page : null).toBe(7);
    expect(citationByAnchorId(citations, 'nope')).toBeUndefined();
    expect(citationByAnchorId(citations, '')).toBeUndefined();
  });
});

describe('citation marker normalization', () => {
  it('repairs bare [[anchorId]] into [[cite:anchorId]] only for known anchors', () => {
    const text = '结论[[w1]]与未知[[zzz]]。';
    expect(normalizeCitationMarkers(text, ['w1'])).toBe('结论[[cite:w1]]与未知[[zzz]]。');
  });
});

describe('web citations', () => {
  it('keeps fetched page text for web quote verification', () => {
    const out: AgentCitation[] = [];
    collectCitations({
      anchorId: 'wfetch',
      title: '示例页',
      url: 'https://paper.test/page',
      text: '这是抓取到的正文，包含一个数字 128。',
      verification: 'fetched'
    }, '', out);
    const hit = out[0]!;
    expect(isWebCitation(hit)).toBe(true);
    if (isWebCitation(hit)) {
      expect(hit.verification).toBe('fetched');
      expect(hit.fetchedText).toContain('128');
      expect(hit.quote).toContain('128');
    }
  });

  it('extracts a web hit with anchorId, url, and verification tier', () => {
    const out: AgentCitation[] = [];
    collectCitations({
      anchorId: 'wabc',
      title: 'DeepSeek 定价',
      url: 'https://docs.test/pricing',
      siteName: 'docs.test',
      publishedAt: '2026-11-01T00:00:00Z',
      snippet: '价格说明',
      verification: 'snippet'
    }, '', out);
    expect(out).toHaveLength(1);
    const hit = out[0]!;
    expect(isWebCitation(hit)).toBe(true);
    if (isWebCitation(hit)) {
      expect(hit.url).toBe('https://docs.test/pricing');
      expect(hit.anchorId).toBe('wabc');
      expect(hit.verification).toBe('snippet');
    }
  });
});

describe('fetched text persistence', () => {
  it('drops fetched page text from citations before they reach history', () => {
    const citations: AgentCitation[] = [
      { kind: 'web', url: 'https://paper.test/a', title: 'A', quote: 'q', anchorId: 'w1', verification: 'fetched', fetchedText: '很长的网页正文' },
      { documentId: 'd1', page: 1, quote: 'doc' }
    ];
    const stripped = stripFetchedText(citations);
    const web = stripped[0]!;
    expect(isWebCitation(web)).toBe(true);
    if (isWebCitation(web)) expect(web.fetchedText).toBeUndefined();
    expect(stripped[1]).toEqual(citations[1]);
    // 原始引用保持完整：核验仍在当轮使用。
    const original = citations[0]!;
    expect(isWebCitation(original) && original.fetchedText).toBe('很长的网页正文');
  });
});

describe('anchor extraction', () => {
  it('keeps anchorId and line range from tool payloads', () => {
    const out: AgentCitation[] = [];
    collectCitations({
      documentId: 'd1',
      page: 2,
      quote: 'a quoted sentence',
      anchorId: 'abc123',
      lineStart: 10,
      lineEnd: 12
    }, 'fallback', out);
    expect(out).toEqual([{
      documentId: 'd1',
      page: 2,
      quote: 'a quoted sentence',
      anchorId: 'abc123',
      lineStart: 10,
      lineEnd: 12
    }]);
  });

  it('reads anchor ids out of MCP content payloads', () => {
    const found = citationsFromToolEvent({
      result: {
        content: [{ type: 'text', text: JSON.stringify({ results: [{ documentId: 'd2', page: 5, snippet: 'hit', anchorId: 'x1' }] }) }]
      }
    }, 'fallback');
    expect(found[0]?.anchorId).toBe('x1');
  });

  it('marks library.pages page objects as whole-page excerpts, not specific quotes', () => {
    const pageText = '整页第一段正文。\n整页第二段正文。';
    const out: AgentCitation[] = [];
    collectCitations({
      documentId: 'd1',
      pages: [{ page: 280, text: pageText, textSource: 'ocr' }]
    }, '', out);
    expect(out[0]).toMatchObject({
      documentId: 'd1',
      page: 280,
      quote: pageText.replace(/\s+/g, ' ').slice(0, 160),
      wholePage: true
    });
  });

  it('keeps specific snippet citations uncovered by the whole-page flag', () => {
    const out: AgentCitation[] = [];
    collectCitations({
      results: [{ documentId: 'd1', page: 280, snippet: 'TEST_SNIPPET_TOKEN_W1', lineStart: 4, lineEnd: 4 }]
    }, '', out);
    expect(out[0]).toMatchObject({
      page: 280,
      quote: 'TEST_SNIPPET_TOKEN_W1',
      lineStart: 4,
      lineEnd: 4
    });
    const first = out[0]!;
    expect(isWebCitation(first) ? undefined : first.wholePage).toBeUndefined();
  });

  it('从 PI 历史消息的 toolResult 中恢复工具来源，忽略回答与用户文本', () => {
    const messages = [
      { role: 'user', content: [{ type: 'text', text: '{"pages":[{"page":9,"anchorId":"fake","quote":"用户输入"}]}' }] },
      { role: 'assistant', content: [{ type: 'text', text: '[[cite:fake]]' }] },
      {
        role: 'toolResult',
        toolName: 'mcp__studianda__library',
        content: [{
          type: 'text',
          text: JSON.stringify({
            documentId: 'd-history',
            pages: [{ page: 12, anchorId: 'a-history', text: '历史工具页文字' }]
          })
        }]
      }
    ];
    const found = citationsFromPiHistory(messages, '');
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      documentId: 'd-history',
      page: 12,
      anchorId: 'a-history'
    });
  });
});
