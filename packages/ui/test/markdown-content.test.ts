import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MarkdownContent } from '../src/MarkdownContent.js';

describe('MarkdownContent inline citations', () => {
  it('renders a clickable superscript for [[cite:<anchorId>]] when numbers are provided', () => {
    const html = renderToStaticMarkup(createElement(MarkdownContent, {
      source: '样本量是 128。[[cite:a1]]',
      citationNumbers: { a1: 3 }
    }));
    expect(html).toContain('class="kr-md-cite-btn"');
    expect(html).toContain('data-anchor-id="a1"');
    expect(html).toContain('>[3]</button>');
  });

  it('leaves the marker as text when no numbers are provided', () => {
    const html = renderToStaticMarkup(createElement(MarkdownContent, {
      source: '样本量是 128。[[cite:a1]]'
    }));
    expect(html).not.toContain('kr-md-cite-btn');
    expect(html).toContain('[[cite:a1]]');
  });
});
