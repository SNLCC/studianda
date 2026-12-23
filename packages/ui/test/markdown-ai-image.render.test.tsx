// @vitest-environment happy-dom
import { createElement } from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { MarkdownContent } from '../src/MarkdownContent.js';

afterEach(cleanup);

describe('MarkdownContent 图片级 AI 来源角标', () => {
  it('只为带来源快照的图片叠加边角标识，非 AI 图片与原图地址保持不变', () => {
    const aiUrl = 'studianda-asset://note-assets/ai-image.jpg';
    const plainUrl = 'studianda-asset://note-assets/plain-image.jpg';
    const source = `![AI 图](${aiUrl})\n\n![普通图](${plainUrl})`;
    const { container } = render(
      createElement(MarkdownContent, {
        source,
        aiImageFiles: ['ai-image.jpg']
      })
    );

    const frames = container.querySelectorAll('.kr-ai-image-frame');
    expect(frames).toHaveLength(1);
    expect(frames[0]!.getAttribute('data-ai-image-frame')).toBe('ai-image.jpg');
    expect(frames[0]!.querySelector('.kr-ai-image-badge')?.textContent).toBe('含 AI 图片');
    const flagged = frames[0]!.querySelector('img.kr-md-image') as HTMLImageElement;
    expect(flagged.getAttribute('data-ai-image')).toBe('true');
    // 只叠加 DOM 标识，不把角标写回原图地址或 Markdown 数据。
    expect(flagged.getAttribute('src')).toBe(aiUrl);

    const plain = container.querySelector(`img[src="${plainUrl}"]`);
    expect(plain?.closest('.kr-ai-image-frame')).toBeNull();
    expect(plain?.getAttribute('data-ai-image')).toBeNull();
  });

  it('来源快照为空时不添加任何图片级标识', () => {
    const url = 'studianda-asset://note-assets/ai-image.jpg';
    const { container } = render(
      createElement(MarkdownContent, { source: `![图](${url})`, aiImageFiles: [] })
    );
    expect(container.querySelector('.kr-ai-image-frame')).toBeNull();
    expect(container.querySelector('.kr-ai-image-badge')).toBeNull();
  });
});
