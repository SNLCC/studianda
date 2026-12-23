// @vitest-environment happy-dom
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { DocumentSummary } from '@studianda/shared';
import { MarkdownEditor } from '../src/MarkdownEditor.js';

afterEach(cleanup);

function makeDocument(id: string, name: string, extra: Partial<DocumentSummary> = {}): DocumentSummary {
  return {
    id,
    name,
    pages: 10,
    currentPage: 0,
    created: '2026-12-13T00:00:00.000Z',
    author: '作者',
    publication: '期刊',
    year: '2024',
    sizeBytes: 1024,
    tags: [],
    deleted: false,
    fileState: { state: 'ok', detail: '', storageKind: 'copy' },
    ...extra
  };
}

const alpha = makeDocument('doc-a', '甲文献');
const beta = makeDocument('doc-b', '乙文献');

/** 受控外壳：把 onChange 真正写回 value，才能断言插入后的正文。 */
function Harness({ initial }: { initial: string }): React.JSX.Element {
  const [value, setValue] = useState(initial);
  return <MarkdownEditor value={value} onChange={setValue} documents={[alpha, beta]} />;
}

/** 侧栏笔记/批注用的紧凑形态（compact + 3 行）。 */
function CompactHarness(): React.JSX.Element {
  const [value, setValue] = useState('');
  return (
    <MarkdownEditor value={value} onChange={setValue} documents={[alpha, beta]} compact rows={3} />
  );
}

function editor(): HTMLTextAreaElement {
  return screen.getByLabelText('Markdown 编辑器') as HTMLTextAreaElement;
}

function typeBracketOpen(initial: string, text: string): void {
  const next = `${initial}${text}`;
  fireEvent.change(editor(), {
    target: { value: next, selectionStart: next.length, selectionEnd: next.length }
  });
}

describe('MarkdownEditor 内部引用浮层', () => {
  it('源码里输入 [[ 直接开浮层，并按「本篇已引用 / 文献库」分组', () => {
    render(<Harness initial="见 [[doc:doc-a|甲文献]]。" />);
    typeBracketOpen('见 [[doc:doc-a|甲文献]]。', ' [[');
    expect(screen.getByRole('dialog', { name: '插入内部引用' })).toBeTruthy();
    expect(screen.getByText('本篇已引用')).toBeTruthy();
    expect(screen.getByText('文献库')).toBeTruthy();
    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(2);
    expect(options[0]?.getAttribute('aria-selected')).toBe('true');
    expect(options[0]?.textContent).toContain('甲文献');
    expect(options[1]?.textContent).toContain('乙文献');
  });

  it('↑↓ 移动、回车插入，把 [[ 换成引用标记', () => {
    const initial = '正文 ';
    render(<Harness initial={initial} />);
    typeBracketOpen(initial, '[[');
    fireEvent.keyDown(editor(), { key: 'ArrowDown' });
    fireEvent.keyDown(editor(), { key: 'Enter' });
    expect(editor().value).toBe('正文 [[doc:doc-b|乙文献]]');
    expect(screen.queryByRole('dialog', { name: '插入内部引用' })).toBeNull();
  });

  it('Esc 关闭浮层，正文保持用户敲下的两个方括号', () => {
    render(<Harness initial="" />);
    typeBracketOpen('', '[[');
    fireEvent.keyDown(editor(), { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: '插入内部引用' })).toBeNull();
    expect(editor().value).toBe('[[');
  });

  it('工具栏打开后可搜索、点选插入，并在一处撤销', () => {
    render(<Harness initial="正文" />);
    const area = editor();
    area.focus();
    area.setSelectionRange(4, 4);
    fireEvent.click(screen.getByRole('button', { name: '插入内部引用' }));
    const search = screen.getByLabelText('搜索文献') as HTMLInputElement;
    fireEvent.change(search, { target: { value: '乙' } });
    fireEvent.click(screen.getByRole('option'));
    expect(editor().value).toBe('正文 [[doc:doc-b|乙文献]]');
    const undoBar = screen.getByRole('status');
    expect(undoBar.textContent).toContain('已插入引用：乙文献');
    fireEvent.click(within(undoBar).getByRole('button', { name: '撤销' }));
    expect(editor().value).toBe('正文');
  });

  it('compact（侧栏笔记框）里输入 [[ 同样能插，浮层挂在紧凑编辑器内', () => {
    render(<CompactHarness />);
    const area = editor();
    fireEvent.change(area, { target: { value: '[[', selectionStart: 2, selectionEnd: 2 } });
    const dialog = screen.getByRole('dialog', { name: '插入内部引用' });
    expect(dialog.closest('.kr-md-editor')?.className).toContain('is-compact');
    fireEvent.keyDown(area, { key: 'Enter' });
    expect(area.value).toBe('[[doc:doc-a|甲文献]]');
  });

  it('工具栏的引用/任务/撤销/重做用自绘 SVG，不再依赖字符字形', () => {
    render(<Harness initial="" />);
    for (const name of ['引用', '任务清单', '撤销', '重做']) {
      const button = screen.getByRole('button', { name });
      expect(button.querySelector('svg')).toBeTruthy();
      expect((button.textContent ?? '').trim()).toBe('');
    }
  });
});
