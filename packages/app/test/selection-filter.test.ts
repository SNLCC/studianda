import { describe, expect, it } from 'vitest';
import {
  buildSelection,
  chunksToText,
  classifyChunk,
  joinPageQuotes,
  mergeSelectionRects,
  type SelectionChunk,
  type SelectionPageChunks,
  type SelectionZone
} from '../src/selection-filter.js';
import { normalizeQuoteText } from '../src/quote-text.js';

function chunk(
  text: string,
  rect: [number, number, number, number],
  extra: Partial<SelectionChunk> = {}
): SelectionChunk {
  return { text, rect, ...extra };
}

function page(
  pageNumber: number,
  chunks: SelectionChunk[],
  rawText: string
): SelectionPageChunks {
  return { page: pageNumber, chunks, rawText };
}

/** 一行三段（英文单词之间带空格），页面上半部分。 */
function bodyLine(y: number): SelectionChunk[] {
  return [
    chunk('The opening ', [0.1, y, 0.2, y + 0.02]),
    chunk('paragraph ', [0.2, y, 0.3, y + 0.02]),
    chunk('explains the question.', [0.3, y, 0.5, y + 0.02])
  ];
}

describe('classifyChunk', () => {
  it('落在噪声框里判 noise，落在脚注框里判 footnote', () => {
    const zones: SelectionZone[] = [
      { bbox: [0, 0, 1, 0.05], kind: 'noise' },
      { bbox: [0, 0.9, 1, 1], kind: 'footnote' }
    ];
    expect(classifyChunk([0.1, 0.01, 0.4, 0.03], zones)).toEqual({
      noise: true,
      footnote: false
    });
    expect(classifyChunk([0.1, 0.92, 0.4, 0.95], zones)).toEqual({
      noise: false,
      footnote: true
    });
    expect(classifyChunk([0.1, 0.4, 0.4, 0.43], zones)).toEqual({
      noise: false,
      footnote: false
    });
  });

  it('片段压在框边上时按中心点判定（宁可少删，不乱删）', () => {
    const zones: SelectionZone[] = [{ bbox: [0, 0, 1, 0.05], kind: 'noise' }];
    // 中心点落在噪声框里：判 noise。
    expect(classifyChunk([0.1, 0.03, 0.4, 0.06], zones).noise).toBe(true);
    // 只擦到一点边、中心在框外：不判 noise，避免把正文第一行误删。
    expect(classifyChunk([0.1, 0.04, 0.4, 0.08], zones).noise).toBe(false);
  });
});

describe('chunksToText', () => {
  it('同一行的文本项直接相接，行与行之间补换行', () => {
    const chunks = [
      ...bodyLine(0.2),
      chunk('Second line continues.', [0.1, 0.24, 0.4, 0.26])
    ];
    expect(chunksToText(chunks)).toBe(
      'The opening paragraph explains the question.\nSecond line continues.'
    );
  });

  it('乱序片段按阅读顺序还原', () => {
    const chunks = [
      chunk('explains the question.', [0.3, 0.2, 0.5, 0.22]),
      chunk('The opening ', [0.1, 0.2, 0.2, 0.22])
    ];
    expect(chunksToText(chunks)).toBe('The opening explains the question.');
  });
});

describe('mergeSelectionRects', () => {
  it('同一行相连的矩形合并成一个高亮框', () => {
    expect(
      mergeSelectionRects([
        [0.1, 0.2, 0.2, 0.22],
        [0.2, 0.2, 0.3, 0.22],
        [0.3, 0.2, 0.5, 0.22]
      ])
    ).toEqual([[0.1, 0.2, 0.5, 0.22]]);
  });

  it('不同行与断开的行内空隙不合并', () => {
    const merged = mergeSelectionRects([
      [0.1, 0.2, 0.2, 0.22],
      [0.4, 0.2, 0.5, 0.22],
      [0.1, 0.24, 0.2, 0.26]
    ]);
    expect(merged).toHaveLength(3);
  });
});

describe('joinPageQuotes', () => {
  it('上一页没写完按同段换行，写完则分段', () => {
    expect(joinPageQuotes(['前半句，', '后半句。'])).toBe('前半句，\n后半句。');
    expect(joinPageQuotes(['这一页写完了。', '下一页另起一段。'])).toBe(
      '这一页写完了。\n\n下一页另起一段。'
    );
  });
});

describe('buildSelection', () => {
  const zones: SelectionZone[] = [
    { bbox: [0, 0, 1, 0.05], kind: 'noise' },
    { bbox: [0, 0.9, 1, 1], kind: 'footnote' }
  ];

  function withZones(pages: SelectionPageChunks[]): SelectionPageChunks[] {
    return pages.map((current) => ({
      ...current,
      chunks: current.chunks.map((item) => ({
        ...item,
        ...classifyChunk(item.rect, zones)
      }))
    }));
  }

  it('没有需要剔除的片段时，引文与单页选区口径完全一致', () => {
    const raw = '这是一段原文，\n跨行也照原样。';
    const result = buildSelection([
      page(1, bodyLine(0.2), raw)
    ]);
    expect(result.filtered).toBe(false);
    expect(result.segments).toHaveLength(1);
    expect(result.segments[0]?.quote).toBe(normalizeQuoteText(raw));
    expect(result.quote).toBe(normalizeQuoteText(raw));
  });

  it('页边噪声永久剔除，脚注在同时选中正文时剔除', () => {
    const result = buildSelection(
      withZones([
        page(
          1,
          [
            chunk('第九期', [0.1, 0.01, 0.2, 0.04]),
            ...bodyLine(0.2),
            chunk('这是一条脚注。', [0.1, 0.92, 0.4, 0.95])
          ],
          '（原始选区文字，不应被使用）'
        )
      ])
    );
    expect(result.filtered).toBe(true);
    expect(result.segments).toHaveLength(1);
    expect(result.segments[0]?.quote).toBe(
      'The opening paragraph explains the question.'
    );
    expect(result.segments[0]?.quote).not.toContain('脚注');
    expect(result.segments[0]?.quote).not.toContain('第九期');
  });

  it('只选中脚注时保留脚注原文', () => {
    const result = buildSelection(
      withZones([
        page(1, [chunk('这是一条脚注。', [0.1, 0.92, 0.4, 0.95])], '这是一条脚注。')
      ])
    );
    expect(result.segments).toHaveLength(1);
    expect(result.quote).toBe('这是一条脚注。');
    expect(result.filtered).toBe(false);
  });

  it('跨页选区落成两段，并按句末标点拼接', () => {
    const result = buildSelection(
      withZones([
        page(1, [chunk('前半句没有写完，', [0.1, 0.7, 0.4, 0.72])], '前半句没有写完，'),
        page(2, [chunk('后半句在这里收尾。', [0.1, 0.1, 0.5, 0.12])], '后半句在这里收尾。')
      ])
    );
    expect(result.segments.map((segment) => segment.page)).toEqual([1, 2]);
    expect(result.segments[0]?.rects).toEqual([[0.1, 0.7, 0.4, 0.72]]);
    expect(result.quote).toBe('前半句没有写完，\n后半句在这里收尾。');
  });

  it('没有原始选区文字（矩形框选）时按片段重建引文', () => {
    const result = buildSelection([page(1, bodyLine(0.2), '')]);
    expect(result.filtered).toBe(false);
    expect(result.segments).toHaveLength(1);
    expect(result.segments[0]?.quote).toBe(
      'The opening paragraph explains the question.'
    );
  });

  it('全是噪声的页不产区间；整段选区都被剔除时返回空结果', () => {
    const result = buildSelection([
      page(1, [chunk('12', [0.45, 0.96, 0.5, 0.98], { noise: true })], '12')
    ]);
    expect(result.segments).toEqual([]);
    expect(result.quote).toBe('');
  });
});
