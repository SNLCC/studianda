// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ManuscriptFile, ManuscriptRenderResult } from '@studianda/shared';
import { PaperEditor } from '../src/PaperEditor.js';

/**
 * 参考文献分组（v0.1.57）：
 * - 添加分组后稿纸立即显示（空分组给占位提示）；
 * - 条目可拖拽，拖到分组标题上调整归类（显式 documentIds 优先于类型命中）；
 * - 拖到「其他」= 移出所有自定义分组。
 *
 * 只渲染一个参考文献块，拖拽用 fireEvent 直接带 dataTransfer 对象（不需要真实 DnD）。
 */

function manuscript(
  bibliography: ManuscriptFile['settings']['bibliography']
): ManuscriptFile {
  return {
    schemaVersion: 1,
    id: 'bib-drag',
    revision: 1,
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
    meta: {
      title: '分组拖拽测试稿',
      language: 'zh-CN',
      authors: [],
      affiliations: [],
      abstracts: [],
      keywords: []
    },
    settings: {
      citation: { styleId: 'gbt7714-2025-numeric', locale: 'auto', useJournalAbbreviations: false },
      typeset: { templateId: null },
      ...(bibliography ? { bibliography } : {})
    },
    body: [{ id: 'bib-1', type: 'bibliography' }],
    assets: [],
    notes: {}
  } as unknown as ManuscriptFile;
}

function renderResult(): ManuscriptRenderResult {
  return {
    bibliography: [
      { text: '[1] 张三. 中文专著. 2020.', documentIds: ['doc-book'], kind: 'book', language: 'zh' },
      { text: '[2] John. English article. 2021.', documentIds: ['doc-en'], kind: 'article-journal', language: 'en' }
    ],
    clusters: []
  } as unknown as ManuscriptRenderResult;
}

const baseProps = {
  noteMarkers: new Map<string, string>(),
  activeBlockId: null,
  onActiveBlockChange: () => undefined,
  onEditCitation: () => undefined,
  selectedBlockId: null,
  onSelectBlock: () => undefined
};

function dataTransferWith(payload: string): DataTransfer {
  const store = new Map<string, string>([
    ['application/x-studianda-bib-entry', payload],
    ['text/plain', payload]
  ]);
  return {
    getData: (type: string) => store.get(type) ?? '',
    setData: (type: string, value: string) => void store.set(type, value),
    types: ['application/x-studianda-bib-entry'],
    dropEffect: 'move',
    effectAllowed: 'move'
  } as unknown as DataTransfer;
}

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

describe('稿纸参考文献分组拖拽', () => {
  it('添加分组后立即显示：空分组有占位提示，已匹配条目在组内', () => {
    const manuscriptFile = manuscript({
      groups: [
        { id: 'g1', title: '重点文献', kinds: ['report'], documentIds: [] },
        { id: 'g2', title: '外文', kinds: ['article-journal'], documentIds: [] }
      ]
    });
    render(
      <PaperEditor {...baseProps} manuscript={manuscriptFile} render={renderResult()} onChange={() => undefined} />
    );
    expect(screen.getByText('重点文献')).toBeTruthy();
    expect(screen.getByText('外文')).toBeTruthy();
    expect(screen.getByText('[1] 张三. 中文专著. 2020.')).toBeTruthy();
    expect(screen.getByText('暂无条目：把其他条目拖到「重点文献」上')).toBeTruthy();
    // doc-book 不命中任何组 → 自动「其他」。
    expect(screen.getByText('其他')).toBeTruthy();
  });

  it('拖条目到空分组：onChange 写入该组的 documentIds，落点高亮后清理', () => {
    const manuscriptFile = manuscript({
      groups: [
        { id: 'g1', title: '重点文献', kinds: ['report'], documentIds: [] },
        { id: 'g2', title: '外文', kinds: ['article-journal'], documentIds: [] }
      ]
    });
    const onChange = vi.fn();
    render(
      <PaperEditor {...baseProps} manuscript={manuscriptFile} render={renderResult()} onChange={onChange} />
    );
    const dropTarget = screen.getByText('重点文献') as HTMLElement;
    fireEvent.dragOver(dropTarget, { dataTransfer: dataTransferWith('["doc-en"]') });
    // 高亮加在整组标题的 li 上（getByText 命中的是标题文字 span）。
    const groupRow = dropTarget.closest('li') as HTMLElement;
    expect(groupRow.classList.contains('is-drag-over')).toBe(true);
    fireEvent.drop(dropTarget, { dataTransfer: dataTransferWith('["doc-en"]') });
    expect(groupRow.classList.contains('is-drag-over')).toBe(false);
    expect(onChange).toHaveBeenCalledTimes(1);
    const next = onChange.mock.calls[0]![0] as ManuscriptFile;
    expect(next.settings.bibliography?.groups?.[0]?.documentIds).toEqual(['doc-en']);
    expect(next.settings.bibliography?.groups?.[1]?.documentIds).toEqual([]);
  });

  it('拖到「其他」：条目从所有自定义分组移出', () => {
    const manuscriptFile = manuscript({
      groups: [{ id: 'g1', title: '重点文献', kinds: [], documentIds: ['doc-book'] }]
    });
    const onChange = vi.fn();
    render(
      <PaperEditor {...baseProps} manuscript={manuscriptFile} render={renderResult()} onChange={onChange} />
    );
    fireEvent.drop(screen.getByText('其他'), { dataTransfer: dataTransferWith('["doc-book"]') });
    const next = onChange.mock.calls[0]![0] as ManuscriptFile;
    expect(next.settings.bibliography?.groups?.[0]?.documentIds).toEqual([]);
  });

  it('显式指派优先于类型命中：拖进 g1 的条目重渲染后不再落入按 kinds 命中的 g2', () => {
    const manuscriptFile = manuscript({
      groups: [
        { id: 'g1', title: '重点文献', kinds: [], documentIds: [] },
        { id: 'g2', title: '外文', kinds: ['article-journal'], documentIds: [] }
      ]
    });
    const onChange = vi.fn();
    const view = render(
      <PaperEditor {...baseProps} manuscript={manuscriptFile} render={renderResult()} onChange={onChange} />
    );
    fireEvent.drop(screen.getByText('重点文献'), { dataTransfer: dataTransferWith('["doc-en"]') });
    const assigned = onChange.mock.calls[0]![0] as ManuscriptFile;
    // 用指派后的稿件重渲染：doc-en 留在 g1，g2 变成空组占位。
    view.rerender(
      <PaperEditor {...baseProps} manuscript={assigned} render={renderResult()} onChange={onChange} />
    );
    expect(screen.getByText('[2] John. English article. 2021.')).toBeTruthy();
    expect(screen.getByText('暂无条目：把其他条目拖到「外文」上')).toBeTruthy();
  });

  it('双击分组标题可直接改名（Enter 提交，Esc 取消）', () => {
    const manuscriptFile = manuscript({
      groups: [{ id: 'g1', title: '重点文献', kinds: ['book'], documentIds: [] }]
    });
    const onChange = vi.fn();
    const view = render(
      <PaperEditor {...baseProps} manuscript={manuscriptFile} render={renderResult()} onChange={onChange} />
    );
    fireEvent.doubleClick(screen.getByText('重点文献'));
    const input = screen.getByLabelText('分组标题') as HTMLInputElement;
    expect(input.value).toBe('重点文献');
    fireEvent.change(input, { target: { value: '核心文献' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledTimes(1);
    const next = onChange.mock.calls[0]![0] as ManuscriptFile;
    expect(next.settings.bibliography?.groups?.[0]?.title).toBe('核心文献');

    // 用改名后的稿件重渲染，再验证 Esc 取消不改标题。
    view.rerender(
      <PaperEditor {...baseProps} manuscript={next} render={renderResult()} onChange={onChange} />
    );
    expect(screen.getByText('核心文献')).toBeTruthy();

    // Esc 取消：不改标题。
    fireEvent.doubleClick(screen.getByText('核心文献'));
    fireEvent.change(screen.getByLabelText('分组标题'), { target: { value: '不该生效' } });
    fireEvent.keyDown(screen.getByLabelText('分组标题'), { key: 'Escape' });
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('标题行上的按钮可直接上移 / 下移 / 删除分组', () => {
    const manuscriptFile = manuscript({
      groups: [
        { id: 'g1', title: '重点文献', kinds: ['book'], documentIds: [] },
        { id: 'g2', title: '外文', kinds: ['article-journal'], documentIds: [] }
      ]
    });
    const onChange = vi.fn();
    render(
      <PaperEditor {...baseProps} manuscript={manuscriptFile} render={renderResult()} onChange={onChange} />
    );
    // 上移：第一个组的上移按钮禁用。
    const up = screen.getByLabelText('上移分组 重点文献') as HTMLButtonElement;
    expect(up.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText('下移分组 重点文献'));
    let next = onChange.mock.calls[0]![0] as ManuscriptFile;
    expect(next.settings.bibliography?.groups?.map((group) => group.id)).toEqual(['g2', 'g1']);

    // 删除分组：显式指派随组删除，条目回落。
    fireEvent.click(screen.getByLabelText('删除分组 重点文献'));
    next = onChange.mock.calls[1]![0] as ManuscriptFile;
    expect(next.settings.bibliography?.groups?.map((group) => group.id)).toEqual(['g2']);
  });
});
