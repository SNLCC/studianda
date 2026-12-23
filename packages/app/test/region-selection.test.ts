import { describe, expect, it } from 'vitest';
import { regionAskTextFromOcr, regionsFromSelectionDraft, selectionQuestionRequest } from '../src/region-selection.js';

describe('框选区域提问', () => {
  it('单页框选按当前页与矩形换算识别请求', () => {
    expect(
      regionsFromSelectionDraft({ rects: [[0.1, 0.2, 0.8, 0.9]] }, 4)
    ).toEqual([{ page: 4, x0: 0.1, y0: 0.2, x1: 0.8, y1: 0.9 }]);
  });

  it('跨页框选逐页换算，跳过无效矩形且不把各页都算到菜单页', () => {
    const draft = {
      rects: [[0.1, 0.1, 0.9, 0.5]],
      segments: [
        { page: 7, rects: [[0.1, 0.6, 0.9, 0.9]] },
        { page: 8, rects: [[0.1, 0.1, 0.9, 0.4]] },
        { page: 9, rects: [] }
      ]
    };
    expect(regionsFromSelectionDraft(draft, 7)).toEqual([
      { page: 7, x0: 0.1, y0: 0.6, x1: 0.9, y1: 0.9 },
      { page: 8, x0: 0.1, y0: 0.1, x1: 0.9, y1: 0.4 }
    ]);
  });

  it('汇总 OCR 文本作为提问上下文：单页不加页标，跨页逐页标注', () => {
    expect(
      regionAskTextFromOcr([{ page: 3, text: 'raw', textReflowed: '  reflowed text  ' }])
    ).toEqual({ page: 3, text: 'reflowed text' });
    expect(
      regionAskTextFromOcr([
        { page: 3, text: '第一页文字', textReflowed: '' },
        { page: 4, text: '第二页文字', textReflowed: '' }
      ])
    ).toEqual({ page: 3, text: '【第 3 页】\n第一页文字\n\n【第 4 页】\n第二页文字' });
    expect(regionAskTextFromOcr([])).toBeNull();
    expect(regionAskTextFromOcr([{ page: 1, text: '  ', textReflowed: '' }])).toBeNull();
  });

  it('无文字层的框选区域仍有「提问」动作并携带 OCR 请求；纯图形选区不误给提问', () => {
    expect(
      selectionQuestionRequest(
        { quote: '', isRegion: true, rects: [[0.2, 0.3, 0.7, 0.8]] },
        5
      )
    ).toEqual({
      kind: 'region',
      regions: [{ page: 5, x0: 0.2, y0: 0.3, x1: 0.7, y1: 0.8 }]
    });
    // 普通划选和命中文字层的框选仍按原文直接提问。
    expect(
      selectionQuestionRequest({ quote: '选中的原文', rects: [[0.1, 0.1, 0.9, 0.2]] }, 5)
    ).toEqual({ kind: 'text', quote: '选中的原文' });
    expect(
      selectionQuestionRequest(
        { quote: '文字层里的框选原文', isRegion: true, rects: [[0.2, 0.3, 0.7, 0.8]] },
        5
      )
    ).toEqual({ kind: 'text', quote: '文字层里的框选原文' });
    expect(selectionQuestionRequest({ quote: '', rects: [[0.1, 0.1, 0.9, 0.2]] }, 5)).toBeNull();
  });
});
