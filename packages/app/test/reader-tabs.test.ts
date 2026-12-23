import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ReaderTabs } from '../src/ReaderTabs.js';

const tab = {
  id: 'doc-1',
  document: {
    id: 'doc-1',
    name: '测试文献',
    currentPage: 3
  }
} as never;

describe('ReaderTabs accessibility markup', () => {
  it('renders home tab, document tabs and tablist semantics', () => {
    const html = renderToStaticMarkup(
      React.createElement(ReaderTabs, {
        tabs: [tab],
        activeId: null,
        homeActive: true,
        onHome: () => undefined,
        onActivate: () => undefined,
        onClose: () => undefined
      })
    );
    expect(html).toContain('role="tablist"');
    expect(html).toContain('主页');
    expect(html).toContain('测试文献');
    expect(html).toContain('aria-selected="true"');
  });

  it('marks only the active document tab as selected', () => {
    const html = renderToStaticMarkup(
      React.createElement(ReaderTabs, {
        tabs: [tab],
        activeId: 'doc-1',
        onHome: () => undefined,
        onActivate: () => undefined,
        onClose: () => undefined
      })
    );
    expect(html.match(/aria-selected="true"/g)?.length).toBe(1);
    expect(html).toContain('aria-selected="false"');
    expect(html).toContain('关闭');
  });

  it('hides the home tab in a popout window', () => {
    const html = renderToStaticMarkup(
      React.createElement(ReaderTabs, {
        tabs: [tab],
        activeId: 'doc-1',
        showHome: false,
        onHome: () => undefined,
        onActivate: () => undefined,
        onClose: () => undefined
      })
    );
    expect(html).not.toContain('主页');
  });

  it('always allows drag reorder, and advertises popout only when supported', () => {
    const withPopout = renderToStaticMarkup(
      React.createElement(ReaderTabs, {
        tabs: [tab],
        activeId: 'doc-1',
        canPopOut: true,
        onPopOut: () => undefined,
        onHome: () => undefined,
        onActivate: () => undefined,
        onClose: () => undefined
      })
    );
    expect(withPopout).toContain('draggable="true"');
    expect(withPopout).toContain('右键可移到新窗口');

    const singleWindow = renderToStaticMarkup(
      React.createElement(ReaderTabs, {
        tabs: [tab],
        activeId: 'doc-1',
        onHome: () => undefined,
        onActivate: () => undefined,
        onClose: () => undefined
      })
    );
    expect(singleWindow).toContain('draggable="true"');
    expect(singleWindow).toContain('拖动可调整顺序');
    expect(singleWindow).not.toContain('右键可移到新窗口');
  });

  it('renders a group chip and group colour for grouped tabs', () => {
    const grouped = {
      ...(tab as object),
      groupId: 'g1'
    } as never;
    const html = renderToStaticMarkup(
      React.createElement(ReaderTabs, {
        tabs: [grouped],
        groups: [{ id: 'g1', name: '毕业论文', color: '#4f6f5a' }],
        activeId: 'doc-1',
        canPopOut: true,
        onPopOut: () => undefined,
        onGroupChange: () => undefined,
        onHome: () => undefined,
        onActivate: () => undefined,
        onClose: () => undefined
      })
    );
    expect(html).toContain('毕业论文');
    expect(html).toContain('is-grouped');
    expect(html).toContain('--kr-tab-group-color:#4f6f5a');
  });
});
