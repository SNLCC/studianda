// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { ShelfIcon, SHELF_ICON_PALETTE } from '../src/ShelfIcons.js';

afterEach(cleanup);

describe('勘读印记图标组', () => {
  const kinds = ['folder', 'document', 'note', 'idea', 'writing', 'external'] as const;

  it('六类内容使用各自 SVG 形制', () => {
    const modifiers = kinds.map((kind) => {
      const { container, unmount } = render(<ShelfIcon kind={kind} />);
      const svg = container.querySelector('svg.kr-shelf-icon');
      expect(svg).toBeTruthy();
      expect(svg?.getAttribute('viewBox')).toBe('0 0 48 48');
      // 纯内联矢量：不嵌入位图、不引用外部 sprite / 网络资源 / 图标字体。
      expect(svg?.querySelector('image, use, foreignObject')).toBeNull();
      expect(svg?.innerHTML).toContain('fill="#b84734"');
      const modifier = svg?.getAttribute('data-icon') ?? '';
      unmount();
      return modifier;
    });
    expect(new Set(modifiers).size).toBe(kinds.length);
    expect(modifiers).toEqual([
      'folder',
      'document',
      'note',
      'idea',
      'writing-native',
      'writing-external'
    ]);
  });

  it('原生稿与外部稿同形制但用朱砂红 / 青蓝两套配色区分', () => {
    const native = render(<ShelfIcon kind="writing" />);
    const nativeMarkup = native.container.querySelector('svg')?.innerHTML ?? '';
    native.unmount();
    const external = render(<ShelfIcon kind="external" />);
    const externalMarkup = external.container.querySelector('svg')?.innerHTML ?? '';
    expect(nativeMarkup).toContain('#b84734');
    expect(nativeMarkup).not.toContain('#3f7891');
    expect(externalMarkup).toContain('#3f7891');
    expect(nativeMarkup).not.toBe(externalMarkup);
    expect(SHELF_ICON_PALETTE.nativeWriting).toBe('#b84734');
    expect(SHELF_ICON_PALETTE.externalWriting).toBe('#3f7891');
  });
});
