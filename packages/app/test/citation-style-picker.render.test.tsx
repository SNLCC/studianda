// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { CitationStyleOption } from '@studianda/shared';
import { CitationStylePicker, splitCitationPreview } from '../src/CitationStylePicker.js';

afterEach(cleanup);

function makeStyles(count: number): CitationStyleOption[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `style-${index}`,
    title: index === count - 1 ? 'APA Style 7th edition' : `期刊样式 ${index + 1}`,
    citationFormat: index % 2 === 0 ? 'numeric' : 'author-date',
    noteStyle: false,
    defaultLocale: 'zh-CN',
    locales: ['zh-CN', 'en-US']
  }));
}

describe('CitationStylePicker（样式数量多时可滚动 + 可搜索）', () => {
  it('20 个样式全部渲染在可滚动容器里，搜索能过滤', async () => {
    const styles = makeStyles(20);
    render(
      <CitationStylePicker styles={styles} value="style-0" onChange={vi.fn()} />
    );

    const list = screen.getByRole('radiogroup', { name: '引用样式' });
    expect(list.className).toContain('kr-cite-style-picker__list');
    expect(screen.getAllByRole('radio')).toHaveLength(20);
    // 固定高度 + overflow:auto：样式多于 4~5 个时列表滚动，而不是把面板撑高。
    expect(list).toBeTruthy();

    fireEvent.change(screen.getByLabelText('搜索引用样式'), {
      target: { value: 'apa' }
    });
    const remaining = screen.getAllByRole('radio');
    expect(remaining).toHaveLength(1);
    expect(screen.getByRole('radio', { name: 'APA Style 7th edition' })).toBeTruthy();

    fireEvent.change(screen.getByLabelText('搜索引用样式'), {
      target: { value: '没有这个样式' }
    });
    expect(screen.queryAllByRole('radio')).toHaveLength(0);
    expect(screen.getByText('没有匹配的样式。')).toBeTruthy();
  });

  it('注释体样式在加载项未支持前可见但不可选', () => {
    const styles: CitationStyleOption[] = [
      {
        id: 'gbt7714-numeric',
        title: 'GB/T 7714',
        citationFormat: 'numeric',
        noteStyle: false,
        defaultLocale: 'zh-CN',
        locales: ['zh-CN', 'en-US']
      },
      {
        id: 'chicago-note',
        title: 'Chicago full note',
        citationFormat: 'note',
        noteStyle: true,
        defaultLocale: 'en-US',
        locales: ['zh-CN', 'en-US']
      }
    ];
    render(
      <CitationStylePicker
        styles={styles}
        value="gbt7714-numeric"
        onChange={vi.fn()}
        disableNoteStyles
      />
    );
    expect(
      (screen.getByRole('radio', { name: 'Chicago full note' }) as HTMLInputElement).disabled
    ).toBe(true);
    expect(screen.getByText(/注释体（脚注，暂未支持）/)).toBeTruthy();
    expect(
      (screen.getByRole('radio', { name: 'GB/T 7714' }) as HTMLInputElement).disabled
    ).toBe(false);
  });

  it('预览去掉参考文献条目开头的 [n] 前缀，避免重复序号', () => {
    expect(splitCitationPreview('[1]', '[1]示例作者丙. 示例论文题名[J]. 2021.')).toEqual({
      citation: '[1]',
      entry: '示例作者丙. 示例论文题名[J]. 2021.'
    });
    expect(splitCitationPreview('(张三, 2024)', '张三. (2024). 题名.')).toEqual({
      citation: '(张三, 2024)',
      entry: '张三. (2024). 题名.'
    });
  });
});
