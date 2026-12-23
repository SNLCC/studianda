// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { AnnotationRecord, NoteRecord } from '@studianda/shared';
import { AnnotationPanel } from '../src/AnnotationPanel.js';
import { NotesPanel } from '../src/NotesPanel.js';

afterEach(cleanup);

describe('批注和笔记的提问入口', () => {
  it('批注卡片提供「就这条批注提问」按钮', () => {
    const annotation: AnnotationRecord = {
      id: 'ann-ask',
      documentId: 'doc-1',
      page: 4,
      quote: '一段原文',
      content: '一条批注',
      rects: '[]',
      color: 'yellow',
      style: 'highlight',
      created: '2026-12-22T00:00:00.000Z'
    };
    const onAsk = vi.fn();
    render(
      <AnnotationPanel
        annotations={[annotation]}
        onCreate={vi.fn()}
        onUpdate={vi.fn()}
        onLocate={vi.fn()}
        onDelete={vi.fn()}
        onRestore={vi.fn()}
        onPurge={vi.fn()}
        onAsk={onAsk}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: '就这条批注提问' }));
    expect(onAsk).toHaveBeenCalledWith(annotation);
  });

  it('笔记卡片提供「提问」按钮', () => {
    const note: NoteRecord = {
      id: 'note-ask',
      documentId: 'doc-1',
      page: 2,
      quote: '一段摘录',
      content: '一条可以拿来提问的笔记',
      created: '2026-12-22T00:00:00.000Z'
    };
    const onAsk = vi.fn();
    render(
      <NotesPanel
        notes={[note]}
        currentPage={2}
        onCreate={vi.fn()}
        onUpdate={vi.fn()}
        onDelete={vi.fn()}
        onRestore={vi.fn()}
        onPurge={vi.fn()}
        onAsk={onAsk}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: '提问' }));
    expect(onAsk).toHaveBeenCalledWith(note);
  });
});
