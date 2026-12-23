import { describe, expect, it } from 'vitest';
import {
  MAX_LEDGER_READS,
  collectReadsFromMessages,
  mergePageReads,
  normalizePageReads,
  readPagesFromToolEvent
} from '../src/reading-ledger.js';

function piEvent(toolName: string, args: Record<string, unknown>, data: unknown): unknown {
  return {
    type: 'tool_execution_end',
    toolCallId: 'call-' + toolName,
    toolName,
    args,
    result: {
      isError: false,
      content: [{ type: 'text', text: JSON.stringify(data) }]
    }
  };
}

function acpEvent(toolName: string, rawInput: Record<string, unknown>, data: unknown): unknown {
  return {
    sessionUpdate: 'tool_call_update',
    toolCallId: 'call-acp',
    title: toolName,
    status: 'completed',
    rawInput: JSON.stringify(rawInput),
    rawOutput: {
      content: [{ type: 'text', text: JSON.stringify(data) }]
    }
  };
}

describe('readPagesFromToolEvent（窄阅读账本）', () => {
  it('library.pages：PI 事件里记录返回页对象（含空文本/无文字层页）', () => {
    const event = piEvent(
      'studianda_library',
      { action: 'pages', documentId: 'd1', page: 3, pages: 2 },
      {
        documentId: 'd1',
        pages: [
          { page: 3, text: '', textSource: 'none' },
          { page: 4, text: '本页正文', textSource: 'native' }
        ],
        totalPages: 10,
        next: 5
      }
    );
    expect(readPagesFromToolEvent(event, 'fallback')).toEqual([
      { documentId: 'd1', page: 3 },
      { documentId: 'd1', page: 4 }
    ]);
  });

  it('library.pages：ACP 事件（title + rawInput JSON + rawOutput 文本包装）也能解析', () => {
    const event = acpEvent(
      'mcp__studianda__library',
      { action: 'pages', documentId: 'd2' },
      { documentId: 'd2', pages: [{ page: 7, text: '正文', textSource: 'ocr' }] }
    );
    expect(readPagesFromToolEvent(event, '')).toEqual([{ documentId: 'd2', page: 7 }]);
  });

  it('library.pages：没有 documentId 时用当前阅读文献兜底；toolName 为 library.pages 也能识别', () => {
    const event = piEvent('library.pages', {}, { pages: [{ page: 9, text: '' }] });
    expect(readPagesFromToolEvent(event, 'current-doc')).toEqual([{ documentId: 'current-doc', page: 9 }]);
  });

  it('library.search：命中项带 page 的才记录，文档/标签命中与无 page 的忽略', () => {
    const event = piEvent(
      'library',
      { action: 'search', query: '样本' },
      [
        { documentId: 'd1', page: 2, kind: 'chunk', snippet: '命中片段' },
        { documentId: 'd2', page: 5, kind: 'annotation', snippet: '批注' },
        { documentId: 'd1', kind: 'document', snippet: '标题命中' },
        { documentId: 'd1', kind: 'tag', snippet: '标签' }
      ]
    );
    expect(readPagesFromToolEvent(event, '')).toEqual([
      { documentId: 'd1', page: 2 },
      { documentId: 'd2', page: 5 }
    ]);
  });

  it('library.search：ACP 事件与 library.search 工具名变体', () => {
    const acp = acpEvent(
      'library.search',
      { query: '方法' },
      { results: [{ documentId: 'd3', page: 11, snippet: 's' }] }
    );
    expect(readPagesFromToolEvent(acp, '')).toEqual([{ documentId: 'd3', page: 11 }]);
    const pi = piEvent(
      'library_search',
      { query: '方法' },
      [{ documentId: 'd3', page: 12, kind: 'note', snippet: 'n' }]
    );
    expect(readPagesFromToolEvent(pi, '')).toEqual([{ documentId: 'd3', page: 12 }]);
  });

  it('compute.ask / compute.summary：记录 pages 与 citations 中的页并去重', () => {
    const ask = piEvent(
      'compute',
      { action: 'ask', documentId: 'd1', page: 2, pageEnd: 4 },
      {
        documentId: 'd1',
        answer: '回答',
        pages: [2, 3],
        citations: [{ documentId: 'd1', page: 2 }, { documentId: 'd1', page: 3 }]
      }
    );
    expect(readPagesFromToolEvent(ask, '')).toEqual([
      { documentId: 'd1', page: 2 },
      { documentId: 'd1', page: 3 }
    ]);
    const summary = acpEvent(
      'mcp__studianda__compute',
      { action: 'summary', documentId: 'd1', page: 4, pageEnd: 5 },
      {
        documentId: 'd1',
        answer: '摘要',
        pages: [4, 5],
        citations: [{ documentId: 'd1', page: 4 }, { documentId: 'd1', page: 5 }]
      }
    );
    expect(readPagesFromToolEvent(summary, '')).toEqual([
      { documentId: 'd1', page: 4 },
      { documentId: 'd1', page: 5 }
    ]);
  });

  it('compute.ocr：识别完成时记录页范围/页列表；未完成状态（approval_required/running/failed）不记', () => {
    const done = piEvent(
      'compute',
      { action: 'ocr', documentId: 'd1', page: 5, pageEnd: 6 },
      {
        documentId: 'd1',
        pageStart: 5,
        pageEnd: 6,
        status: 'done',
        pages: [{ page: 5, text: '识别文本' }, { page: 6, text: '' }]
      }
    );
    expect(readPagesFromToolEvent(done, '')).toEqual([
      { documentId: 'd1', page: 5 },
      { documentId: 'd1', page: 6 }
    ]);

    // done 但没有 pages 数组（例如只有范围元数据）时按范围记录。
    const doneWithoutPages = piEvent(
      'compute',
      { action: 'ocr', documentId: 'd1', page: 5, pageEnd: 7 },
      { documentId: 'd1', pageStart: 5, pageEnd: 7, status: 'done' }
    );
    expect(readPagesFromToolEvent(doneWithoutPages, '')).toEqual([
      { documentId: 'd1', page: 5 },
      { documentId: 'd1', page: 6 },
      { documentId: 'd1', page: 7 }
    ]);

    for (const status of ['approval_required', 'running', 'failed', 'denied', 'expired', 'cancelled']) {
      const pending = piEvent(
        'compute',
        { action: 'ocr', documentId: 'd1', page: 8, pageEnd: 9 },
        { documentId: 'd1', pageStart: 8, pageEnd: 9, status }
      );
      expect(readPagesFromToolEvent(pending, '')).toEqual([]);
    }
  });

  it('网页/宿主机搜索与只读元数据工具不计入文献读取记录', () => {
    const web = piEvent(
      'web',
      { action: 'search', queries: ['x'] },
      { results: [{ documentId: 'd1', page: 1, url: 'https://example.test/a', snippet: '网页' }], pages: [{ page: 1, text: 'x' }] }
    );
    expect(readPagesFromToolEvent(web, 'd1')).toEqual([]);
    const nativeSearch = piEvent(
      'web_search',
      { query: 'x' },
      { results: [{ documentId: 'd1', page: 2, url: 'https://example.test/b' }] }
    );
    expect(readPagesFromToolEvent(nativeSearch, 'd1')).toEqual([]);
    const libraryGet = piEvent(
      'library',
      { action: 'get', documentId: 'd1' },
      { id: 'd1', documentId: 'd1', currentPage: 3, pages: 100 }
    );
    expect(readPagesFromToolEvent(libraryGet, 'd1')).toEqual([]);
    const translate = piEvent(
      'compute',
      { action: 'translate', documentId: 'd1' },
      { ok: true, documentId: 'd1', pages: [1, 2], citations: [{ documentId: 'd1', page: 1 }] }
    );
    expect(readPagesFromToolEvent(translate, 'd1')).toEqual([]);
  });

  it('去重、封顶与异常输入安全', () => {
    const pages = Array.from({ length: 240 }, (_item, index) => ({ page: index + 1, text: '' }));
    // 重复前 10 页，验证去重后再封顶。
    const duplicated = [...pages, ...pages.slice(0, 10)];
    const event = piEvent('library', { action: 'pages', documentId: 'd1' }, { documentId: 'd1', pages: duplicated });
    const reads = readPagesFromToolEvent(event, '', MAX_LEDGER_READS);
    expect(MAX_LEDGER_READS).toBe(200);
    expect(reads).toHaveLength(200);
    expect(reads[0]).toEqual({ documentId: 'd1', page: 1 });
    expect(reads[199]).toEqual({ documentId: 'd1', page: 200 });
    expect(readPagesFromToolEvent(null, 'd1')).toEqual([]);
    expect(readPagesFromToolEvent('not-an-object', 'd1')).toEqual([]);
    expect(readPagesFromToolEvent({}, 'd1')).toEqual([]);
  });

  it('支持直接传入结果载荷（无 result/content 包装）的 library.pages 事件', () => {
    const event = {
      tool: 'library',
      action: 'pages',
      documentId: 'd1',
      pages: [{ page: 2, text: '', textSource: 'none' }]
    };
    expect(readPagesFromToolEvent(event, '')).toEqual([{ documentId: 'd1', page: 2 }]);
  });

  it('归一化历史 reads：旧消息/缺字段/非法项安全忽略', () => {
    expect(normalizePageReads(undefined)).toEqual([]);
    expect(normalizePageReads('bad')).toEqual([]);
    expect(
      normalizePageReads([
        { documentId: 'd1', page: 2 },
        { documentId: 'd1', page: 2 },
        { documentId: 'd1', page: 0 },
        { documentId: '', page: 3 },
        { documentId: 'd2', page: 4.9 },
        null
      ])
    ).toEqual([
      { documentId: 'd1', page: 2 },
      { documentId: 'd2', page: 4 }
    ]);
  });

  it('会话已读页合并：合并历史消息与当前轮，去重且封顶', () => {
    expect(
      collectReadsFromMessages([
        { text: '旧消息无 reads' },
        { reads: [{ documentId: 'd1', page: 2 }] },
        { reads: [{ documentId: 'd1', page: 2 }, { documentId: 'd2', page: 3 }] }
      ] as never)
    ).toEqual([
      { documentId: 'd1', page: 2 },
      { documentId: 'd2', page: 3 }
    ]);
    expect(collectReadsFromMessages(undefined)).toEqual([]);
    expect(mergePageReads(
      [{ documentId: 'd1', page: 2 }],
      [{ documentId: 'd1', page: 2 }, { documentId: 'd1', page: 5 }],
      null,
      undefined
    )).toEqual([
      { documentId: 'd1', page: 2 },
      { documentId: 'd1', page: 5 }
    ]);
  });
});
