// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { AnnotationRecord, ContentOrigin, NoteRecord } from '@studianda/shared';
import {
  IdentityBadge,
  IdentityFilterControl,
  type IdentityFilterControlProps
} from '../src/IdentityBadge.js';
import {
  filterByIdentity,
  identityEmptyText,
  identityKindOf,
  identityOf,
  matchesIdentityFilter,
  type IdentityFilter
} from '../src/identity.js';
import { NotesPanel, type NotesPanelProps } from '../src/NotesPanel.js';
import { AnnotationPanel, type AnnotationPanelProps } from '../src/AnnotationPanel.js';
import { StandaloneNotesView, type StandaloneNotesViewProps } from '../src/StandaloneNotesView.js';

afterEach(cleanup);

const CREATED = '2026-12-18T08:00:00.000Z';

/* ------------------------------------------------------------------ */
/* 纯函数                                                              */
/* ------------------------------------------------------------------ */

describe('identityOf / identityKindOf（来源身份纯函数）', () => {
  it('用户来源显示「我」，带完整 aria-label 与说明', () => {
    const view = identityOf('user');
    expect(view).toMatchObject({
      kind: 'user',
      agentName: '',
      label: '我',
      ariaLabel: '我'
    });
    expect(view.title).toContain('用户');
  });

  it('缺失、null 与未知 origin 一律归用户「我」；只有严格 origin=ai 才是 Agent', () => {
    expect(identityOf(undefined).label).toBe('我');
    expect(identityOf(null).label).toBe('我');
    expect(identityOf('legacy' as unknown as ContentOrigin).label).toBe('我');
    expect(identityOf('AI' as unknown as ContentOrigin).label).toBe('我');
    expect(identityKindOf(undefined)).toBe('user');
    expect(identityKindOf('zotero')).toBe('user');
    expect(identityKindOf('ai')).toBe('agent');
    expect(identityKindOf('user')).toBe('user');
  });

  it('AI 无名称显示「Agent」，名称 trim 后拼接为「Agent · 名字」', () => {
    expect(identityOf('ai')).toMatchObject({
      kind: 'agent',
      agentName: '',
      label: 'Agent',
      ariaLabel: 'Agent'
    });
    expect(identityOf('ai', '   ').label).toBe('Agent');
    expect(identityOf('ai', null).label).toBe('Agent');
    const named = identityOf('ai', '  文献助手  ');
    expect(named).toMatchObject({
      kind: 'agent',
      agentName: '文献助手',
      label: 'Agent · 文献助手',
      ariaLabel: 'Agent · 文献助手'
    });
    // 名称只是展示：说明里明确「自报、仅作展示、不代表权限或真伪」。
    expect(named.title).toContain('文献助手');
    expect(named.title).toContain('自报');
    expect(named.title).toContain('仅作展示');
    expect(named.title).toContain('不代表权限或真伪');
  });
});

describe('filterByIdentity / matchesIdentityFilter', () => {
  const items = [
    { id: 'u1', origin: 'user' as ContentOrigin },
    { id: 'u2' },
    { id: 'u3', origin: 'legacy' as unknown as ContentOrigin },
    { id: 'a1', origin: 'ai' as ContentOrigin, agentName: '甲' },
    { id: 'a2', origin: 'ai' as ContentOrigin }
  ];

  it('all 返回全部（新数组），mine 只保留非 ai（含缺失/未知），agent 只保留 origin=ai', () => {
    const all = filterByIdentity(items, 'all');
    expect(all.map((item) => item.id)).toEqual(['u1', 'u2', 'u3', 'a1', 'a2']);
    expect(all).not.toBe(items);
    expect(filterByIdentity(items, 'mine').map((item) => item.id)).toEqual(['u1', 'u2', 'u3']);
    expect(filterByIdentity(items, 'agent').map((item) => item.id)).toEqual(['a1', 'a2']);
    // 入参不被修改。
    expect(items).toHaveLength(5);
  });

  it('支持自定义取值函数（嵌套结构）并安全处理 null 项', () => {
    const nested = [
      { key: 'x', payload: { origin: 'ai' as ContentOrigin } },
      { key: 'y', payload: { origin: 'user' as ContentOrigin } },
      { key: 'z', payload: null as { origin?: ContentOrigin } | null }
    ];
    expect(
      filterByIdentity(nested, 'agent', (item) => item.payload).map((item) => item.key)
    ).toEqual(['x']);
    expect(
      filterByIdentity(nested, 'mine', (item) => item.payload).map((item) => item.key)
    ).toEqual(['y', 'z']);
    expect(matchesIdentityFilter(null, 'mine')).toBe(true);
    expect(matchesIdentityFilter(null, 'agent')).toBe(false);
    expect(matchesIdentityFilter(null, 'all')).toBe(true);
  });

  it('空态文案按筛选区分，all 保留通用文案', () => {
    const filters: IdentityFilter[] = ['all', 'mine', 'agent'];
    expect(filters.map((filter) => identityEmptyText(filter, '笔记'))).toEqual([
      '还没有笔记。',
      '没有「我的」笔记。',
      '没有 Agent 来源的笔记。'
    ]);
  });
});

/* ------------------------------------------------------------------ */
/* 组件                                                                */
/* ------------------------------------------------------------------ */

describe('IdentityBadge（身份徽标）', () => {
  it('用户显示「我」：有符号图标、文字与 aria-label，不只靠颜色', () => {
    const { container } = render(<IdentityBadge origin="user" />);
    const badge = container.querySelector('.kr-identity-badge') as HTMLElement;
    expect(badge).toBeTruthy();
    expect(badge.getAttribute('aria-label')).toBe('我');
    expect(badge.getAttribute('data-identity-kind')).toBe('user');
    expect(badge.classList.contains('kr-identity-badge--user')).toBe(true);
    const icon = badge.querySelector('.kr-identity-badge__icon') as HTMLElement;
    expect(icon.getAttribute('aria-hidden')).toBe('true');
    expect((icon.textContent ?? '').trim().length).toBeGreaterThan(0);
    expect(within(badge).getByText('我')).toBeTruthy();
    expect(badge.title).toContain('用户');
  });

  it('Agent 名称可自报、仅展示：trim 后显示「Agent · 名字」，无名称显示「Agent」', () => {
    const { container, rerender } = render(<IdentityBadge origin="ai" agentName="  引用助手  " />);
    const badge = container.querySelector('.kr-identity-badge') as HTMLElement;
    expect(badge.getAttribute('aria-label')).toBe('Agent · 引用助手');
    expect(within(badge).getByText('Agent · 引用助手')).toBeTruthy();
    expect(badge.classList.contains('kr-identity-badge--agent')).toBe(true);
    expect(badge.title).toContain('引用助手');
    // 图标与用户态不同：两态不靠颜色也能区分。
    const agentIcon = (badge.querySelector('.kr-identity-badge__icon') as HTMLElement).textContent;

    rerender(<IdentityBadge origin="ai" agentName="   " />);
    expect(badge.getAttribute('aria-label')).toBe('Agent');
    expect(within(badge).getByText('Agent')).toBeTruthy();

    rerender(<IdentityBadge origin={undefined} />);
    expect(badge.getAttribute('aria-label')).toBe('我');
    const userIcon = (badge.querySelector('.kr-identity-badge__icon') as HTMLElement).textContent;
    expect(userIcon).not.toBe(agentIcon);
  });

  it('compact 与自定义 className 只追加样式类，不改文字与名称', () => {
    const { container } = render(
      <IdentityBadge origin="ai" agentName="助手" compact className="extra" />
    );
    const badge = container.querySelector('.kr-identity-badge') as HTMLElement;
    expect(badge.classList.contains('kr-identity-badge--compact')).toBe(true);
    expect(badge.classList.contains('extra')).toBe(true);
    expect(badge.getAttribute('aria-label')).toBe('Agent · 助手');
  });
});

describe('IdentityFilterControl（三态来源筛选）', () => {
  function renderControl(overrides: Partial<IdentityFilterControlProps> = {}) {
    const onChange = vi.fn();
    const view = render(<IdentityFilterControl value="all" onChange={onChange} {...overrides} />);
    return { onChange, ...view };
  }

  it('role=group + 三个按钮（全部 / 我的 / Agent）+ aria-pressed 反映当前值', () => {
    const { onChange } = renderControl();
    const group = screen.getByRole('group', { name: '按来源筛选' });
    const buttons = within(group).getAllByRole('button');
    expect(buttons.map((button) => button.textContent)).toEqual(['全部', '我的', 'Agent']);
    expect(buttons.map((button) => button.getAttribute('aria-pressed'))).toEqual([
      'true',
      'false',
      'false'
    ]);
    fireEvent.click(buttons[1]!);
    expect(onChange).toHaveBeenCalledWith('mine');
    fireEvent.click(buttons[2]!);
    expect(onChange).toHaveBeenCalledWith('agent');
    fireEvent.click(buttons[0]!);
    expect(onChange).toHaveBeenCalledWith('all');
  });

  it('受控更新 aria-pressed / is-active，支持自定义分组名', () => {
    const onChange = vi.fn();
    const { rerender, container } = render(
      <IdentityFilterControl value="all" onChange={onChange} label="筛选来源" />
    );
    const group = screen.getByRole('group', { name: '筛选来源' });
    rerender(<IdentityFilterControl value="agent" onChange={onChange} label="筛选来源" />);
    const buttons = within(group).getAllByRole('button');
    expect(buttons.map((button) => button.getAttribute('aria-pressed'))).toEqual([
      'false',
      'false',
      'true'
    ]);
    expect(buttons[2]!.classList.contains('is-active')).toBe(true);
    expect(container.querySelectorAll('.kr-identity-filter__button')).toHaveLength(3);
  });
});

/* ------------------------------------------------------------------ */
/* NotesPanel 接入                                                     */
/* ------------------------------------------------------------------ */

function makeNote(overrides: Partial<NoteRecord> & { id: string; content: string }): NoteRecord {
  return {
    documentId: 'doc-1',
    page: 3,
    quote: '',
    created: CREATED,
    ...overrides
  };
}

const notesFixture: NoteRecord[] = [
  makeNote({ id: 'note-mine', content: '用户手写的笔记正文', origin: 'user' }),
  makeNote({
    id: 'note-legacy',
    content: '没有 origin 的旧数据笔记',
    // 旧数据 / 脏数据：未知 origin 按用户处理。
    origin: 'legacy' as unknown as ContentOrigin,
    page: 0
  }),
  makeNote({
    id: 'note-agent',
    content: '名字被 trim 的 Agent 笔记',
    origin: 'ai',
    agentName: '  文献助手  '
  }),
  makeNote({ id: 'note-agent-unnamed', content: '没有名字的 Agent 笔记', origin: 'ai', page: 0 })
];

const trashNotesFixture: NoteRecord[] = [
  makeNote({ id: 'trash-mine', content: '回收站里的我的笔记', origin: 'user' }),
  makeNote({
    id: 'trash-agent',
    content: '回收站里的 Agent 笔记',
    origin: 'ai',
    agentName: '文献助手'
  })
];

function renderNotesPanel(overrides: Partial<NotesPanelProps> = {}) {
  const props: NotesPanelProps = {
    notes: notesFixture,
    currentPage: 3,
    onCreate: vi.fn(),
    onUpdate: vi.fn(),
    onDelete: vi.fn(),
    onRestore: vi.fn(),
    onPurge: vi.fn(),
    trashNotes: trashNotesFixture,
    ...overrides
  };
  return { props, ...render(<NotesPanel {...props} />) };
}

function noteCards(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>('.kr-note:not(.kr-note--trash)'));
}

describe('NotesPanel：IdentityBadge 与来源筛选', () => {
  it('每条笔记都显示「我 / Agent · 名字」，AI 条目保留原「AI 生成」徽标与 data-ai-message', () => {
    const { container } = renderNotesPanel();
    const cards = noteCards(container);
    expect(cards).toHaveLength(4);
    expect(screen.getByText('用户手写的笔记正文')).toBeTruthy();
    expect(screen.getByText('没有 origin 的旧数据笔记')).toBeTruthy();

    const badges = cards.map((card) =>
      card.querySelector('.kr-identity-badge')
    ) as HTMLElement[];
    expect(badges.every(Boolean)).toBe(true);
    expect(badges.map((badge) => badge.getAttribute('aria-label'))).toEqual([
      '我',
      '我',
      'Agent · 文献助手',
      'Agent'
    ]);
    // 图标 + 文字都存在。
    for (const badge of badges) {
      expect(badge.querySelector('.kr-identity-badge__icon')?.textContent?.trim()).toBeTruthy();
    }

    // 现有 AI 标识不回归：仅两条 origin=ai 带 .kr-ai-badge / data-ai-message。
    const aiCards = cards.filter((card) => card.getAttribute('data-ai-message') === 'true');
    expect(aiCards).toHaveLength(2);
    expect(aiCards.map((card) => card.querySelector('.kr-ai-badge')?.textContent)).toEqual([
      'AI 生成',
      'AI 生成'
    ]);
    expect(screen.getAllByText('AI 生成')).toHaveLength(2);
    expect(cards[0]!.hasAttribute('data-ai-message')).toBe(false);
    expect(cards[1]!.hasAttribute('data-ai-message')).toBe(false);
  });

  it('三态筛选只改变列表展示：默认全部，我的 / Agent 各自只显示对应条目且 aria-pressed 正确', () => {
    const { container } = renderNotesPanel();
    const group = screen.getByRole('group', { name: '按来源筛选笔记' });
    const all = within(group).getByRole('button', { name: '全部' });
    const mine = within(group).getByRole('button', { name: '我的' });
    const agent = within(group).getByRole('button', { name: 'Agent' });
    expect(all.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(mine);
    expect(mine.getAttribute('aria-pressed')).toBe('true');
    expect(all.getAttribute('aria-pressed')).toBe('false');
    expect(agent.getAttribute('aria-pressed')).toBe('false');
    let cards = noteCards(container);
    expect(cards).toHaveLength(2);
    expect(screen.getByText('用户手写的笔记正文')).toBeTruthy();
    expect(screen.getByText('没有 origin 的旧数据笔记')).toBeTruthy();
    expect(screen.queryByText('名字被 trim 的 Agent 笔记')).toBeNull();
    expect(screen.queryByText('没有名字的 Agent 笔记')).toBeNull();
    // 隐藏 AI 条目后，列表里也不应残留它的「AI 生成」徽标。
    expect(screen.queryByText('AI 生成')).toBeNull();
    expect(cards.map((card) => card.querySelector('.kr-identity-badge')?.getAttribute('aria-label'))).toEqual([
      '我',
      '我'
    ]);

    fireEvent.click(agent);
    cards = noteCards(container);
    expect(cards).toHaveLength(2);
    expect(screen.queryByText('用户手写的笔记正文')).toBeNull();
    expect(screen.queryByText('没有 origin 的旧数据笔记')).toBeNull();
    expect(screen.getByText('名字被 trim 的 Agent 笔记')).toBeTruthy();
    expect(screen.getByText('没有名字的 Agent 笔记')).toBeTruthy();
    expect(screen.getAllByText('AI 生成')).toHaveLength(2);
    expect(cards.map((card) => card.querySelector('.kr-identity-badge')?.getAttribute('aria-label'))).toEqual([
      'Agent · 文献助手',
      'Agent'
    ]);

    fireEvent.click(all);
    expect(noteCards(container)).toHaveLength(4);
    expect(screen.getByText('用户手写的笔记正文')).toBeTruthy();
  });

  it('筛选后为空时显示对应空态文案，而不是误报「还没有笔记」', () => {
    const { container } = renderNotesPanel({ notes: [notesFixture[0]!] });
    const group = screen.getByRole('group', { name: '按来源筛选笔记' });
    fireEvent.click(within(group).getByRole('button', { name: 'Agent' }));
    expect(screen.getByText('没有 Agent 来源的笔记。')).toBeTruthy();
    expect(screen.queryByText('还没有笔记。')).toBeNull();
    expect(noteCards(container)).toHaveLength(0);

    fireEvent.click(within(group).getByRole('button', { name: '我的' }));
    expect(screen.getByText('用户手写的笔记正文')).toBeTruthy();
  });

  it('与回收站视图、新建表单共存：筛选只影响展示，写笔记与回收站操作照常', () => {
    const { props, container } = renderNotesPanel();
    const group = screen.getByRole('group', { name: '按来源筛选笔记' });

    // 回收站：同样显示身份徽标并保留 AI 标。
    fireEvent.click(screen.getByRole('button', { name: '回收站' }));
    expect(screen.getByRole('heading', { name: '笔记回收站' })).toBeTruthy();
    let trashCards = Array.from(container.querySelectorAll<HTMLElement>('.kr-note--trash'));
    expect(trashCards).toHaveLength(2);
    expect(
      trashCards.map((card) => card.querySelector('.kr-identity-badge')?.getAttribute('aria-label'))
    ).toEqual(['我', 'Agent · 文献助手']);
    expect(within(trashCards[1]!).getByText('AI 生成')).toBeTruthy();
    expect(trashCards[1]!.getAttribute('data-ai-message')).toBe('true');

    const mine = within(group).getByRole('button', { name: '我的' });
    const agent = within(group).getByRole('button', { name: 'Agent' });
    fireEvent.click(agent);
    trashCards = Array.from(container.querySelectorAll<HTMLElement>('.kr-note--trash'));
    expect(trashCards).toHaveLength(1);
    expect(within(trashCards[0]!).getByText('回收站里的 Agent 笔记')).toBeTruthy();
    fireEvent.click(mine);
    trashCards = Array.from(container.querySelectorAll<HTMLElement>('.kr-note--trash'));
    expect(trashCards).toHaveLength(1);
    expect(within(trashCards[0]!).getByText('回收站里的我的笔记')).toBeTruthy();

    // 返回笔记，保持当前「我的」筛选仍可正常新建（筛选不参与提交数据）。
    fireEvent.click(screen.getByRole('button', { name: '返回笔记' }));
    const editor = screen.getByLabelText('新笔记内容');
    fireEvent.change(editor, { target: { value: '筛选状态下写的新笔记' } });
    fireEvent.click(screen.getByRole('button', { name: '添加笔记' }));
    expect(props.onCreate).toHaveBeenCalledWith(3, '筛选状态下写的新笔记', undefined);
    expect(noteCards(container)).toHaveLength(2);
  });

  it('回收站非空但被来源筛选清空时给出对应空态', () => {
    const { container } = renderNotesPanel({
      notes: [notesFixture[0]!],
      // 回收站里只有 Agent 笔记：切到「我的」时应给出筛选空态，而不是「回收站为空」。
      trashNotes: [trashNotesFixture[1]!]
    });
    fireEvent.click(screen.getByRole('button', { name: '回收站' }));
    const group = screen.getByRole('group', { name: '按来源筛选笔记' });
    fireEvent.click(within(group).getByRole('button', { name: '我的' }));
    expect(
      screen.getByText('回收站里没有符合当前来源筛选的笔记。')
    ).toBeTruthy();
    expect(screen.queryByText('回收站为空。')).toBeNull();
    expect(container.querySelectorAll('.kr-note--trash')).toHaveLength(0);
  });
});

/* ------------------------------------------------------------------ */
/* AnnotationPanel 接入                                                */
/* ------------------------------------------------------------------ */

function makeAnnotation(
  overrides: Partial<AnnotationRecord> & { id: string; content: string }
): AnnotationRecord {
  return {
    documentId: 'doc-1',
    page: 3,
    quote: '',
    rects: '[[0.1,0.2,0.5,0.3]]',
    color: 'yellow',
    style: 'highlight',
    created: CREATED,
    ...overrides
  };
}

const annotationsFixture: AnnotationRecord[] = [
  makeAnnotation({ id: 'ann-mine', content: '用户手写的批注正文', origin: 'user' }),
  makeAnnotation({
    id: 'ann-legacy',
    content: '没有 origin 的旧批注正文',
    origin: 'legacy' as unknown as ContentOrigin
  }),
  makeAnnotation({
    id: 'ann-agent',
    content: '名字被 trim 的 Agent 批注',
    origin: 'ai',
    agentName: '  批注助手  '
  }),
  makeAnnotation({ id: 'ann-agent-unnamed', content: '没有名字的 Agent 批注', origin: 'ai' })
];

const trashAnnotationsFixture: AnnotationRecord[] = [
  makeAnnotation({ id: 'ann-trash-mine', content: '回收站里的我的批注', origin: 'user' }),
  makeAnnotation({
    id: 'ann-trash-agent',
    content: '回收站里的 Agent 批注',
    origin: 'ai',
    agentName: '批注助手'
  })
];

function renderAnnotationPanel(overrides: Partial<AnnotationPanelProps> = {}) {
  const props: AnnotationPanelProps = {
    annotations: annotationsFixture,
    onCreate: vi.fn(),
    onUpdate: vi.fn(),
    onLocate: vi.fn(),
    onDelete: vi.fn(),
    onRestore: vi.fn(),
    onPurge: vi.fn(),
    trashAnnotations: trashAnnotationsFixture,
    ...overrides
  };
  return { props, ...render(<AnnotationPanel {...props} />) };
}

function annotationCards(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>('.kr-annotation:not(.kr-annotation--trash)')
  );
}

describe('AnnotationPanel：IdentityBadge 与来源筛选', () => {
  it('每条批注都显示「我 / Agent · 名字」，AI 条目保留原「AI 生成」徽标与 data-ai-message', () => {
    const { container } = renderAnnotationPanel();
    const cards = annotationCards(container);
    expect(cards).toHaveLength(4);

    const badges = cards.map(
      (card) => card.querySelector('.kr-identity-badge') as HTMLElement
    );
    expect(badges.every(Boolean)).toBe(true);
    expect(badges.map((badge) => badge.getAttribute('aria-label'))).toEqual([
      '我',
      '我',
      'Agent · 批注助手',
      'Agent'
    ]);
    for (const badge of badges) {
      expect(badge.querySelector('.kr-identity-badge__icon')?.textContent?.trim()).toBeTruthy();
    }

    const aiCards = cards.filter((card) => card.getAttribute('data-ai-message') === 'true');
    expect(aiCards).toHaveLength(2);
    expect(aiCards.map((card) => card.querySelector('.kr-ai-badge')?.textContent)).toEqual([
      'AI 生成',
      'AI 生成'
    ]);
    expect(screen.getAllByText('AI 生成')).toHaveLength(2);
    expect(cards[0]!.hasAttribute('data-ai-message')).toBe(false);
  });

  it('三态筛选只改变列表展示：我的 / Agent / 全部 切换时 aria-pressed 与显示条目正确', () => {
    const { container } = renderAnnotationPanel();
    const group = screen.getByRole('group', { name: '按来源筛选批注' });
    const all = within(group).getByRole('button', { name: '全部' });
    const mine = within(group).getByRole('button', { name: '我的' });
    const agent = within(group).getByRole('button', { name: 'Agent' });
    expect(all.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(mine);
    expect(mine.getAttribute('aria-pressed')).toBe('true');
    expect(all.getAttribute('aria-pressed')).toBe('false');
    let cards = annotationCards(container);
    expect(cards).toHaveLength(2);
    expect(screen.getByText('用户手写的批注正文')).toBeTruthy();
    expect(screen.getByText('没有 origin 的旧批注正文')).toBeTruthy();
    expect(screen.queryByText('名字被 trim 的 Agent 批注')).toBeNull();
    expect(screen.queryByText('没有名字的 Agent 批注')).toBeNull();
    expect(screen.queryByText('AI 生成')).toBeNull();

    fireEvent.click(agent);
    expect(agent.getAttribute('aria-pressed')).toBe('true');
    expect(mine.getAttribute('aria-pressed')).toBe('false');
    cards = annotationCards(container);
    expect(cards).toHaveLength(2);
    expect(screen.queryByText('用户手写的批注正文')).toBeNull();
    expect(screen.queryByText('没有 origin 的旧批注正文')).toBeNull();
    expect(screen.getByText('名字被 trim 的 Agent 批注')).toBeTruthy();
    expect(screen.getByText('没有名字的 Agent 批注')).toBeTruthy();
    expect(screen.getAllByText('AI 生成')).toHaveLength(2);

    fireEvent.click(all);
    expect(annotationCards(container)).toHaveLength(4);
    expect(screen.getByText('用户手写的批注正文')).toBeTruthy();
  });

  it('与现有「本页/全部」范围筛选共存，互不覆盖', () => {
    const onScopeChange = vi.fn();
    const { container } = renderAnnotationPanel({
      scope: 'page',
      onScopeChange
    });
    const scopeGroup = screen.getByRole('group', { name: '批注范围' });
    const scopeButtons = within(scopeGroup).getAllByRole('button');
    expect(scopeButtons.map((button) => button.textContent)).toEqual(['本页', '全部']);
    expect(scopeButtons[0]!.classList.contains('is-active')).toBe(true);
    fireEvent.click(scopeButtons[1]!);
    expect(onScopeChange).toHaveBeenCalledWith('document');
    expect(screen.getByRole('heading', { name: '本页批注' })).toBeTruthy();

    const identityGroup = screen.getByRole('group', { name: '按来源筛选批注' });
    fireEvent.click(within(identityGroup).getByRole('button', { name: 'Agent' }));
    expect(annotationCards(container)).toHaveLength(2);
    // 范围筛选仍在且状态不变（scope 由上层控制）。
    expect(scopeGroup.isConnected).toBe(true);
    expect(scopeButtons[0]!.getAttribute('class')).toContain('is-active');
  });

  it('筛选后为空时显示对应空态文案', () => {
    const { container } = renderAnnotationPanel({ annotations: [annotationsFixture[0]!] });
    const group = screen.getByRole('group', { name: '按来源筛选批注' });
    fireEvent.click(within(group).getByRole('button', { name: 'Agent' }));
    expect(screen.getByText('没有 Agent 来源的批注。')).toBeTruthy();
    expect(screen.queryByText('这一页还没有批注。')).toBeNull();
    expect(annotationCards(container)).toHaveLength(0);
  });

  it('筛选只影响展示：隐藏条目的合并 / 关联候选仍是全集', () => {
    const onMerge = vi.fn();
    const onCreateLink = vi.fn();
    const { container } = renderAnnotationPanel({
      onMerge,
      onCreateLink,
      allAnnotations: annotationsFixture
    });
    const group = screen.getByRole('group', { name: '按来源筛选批注' });
    fireEvent.click(within(group).getByRole('button', { name: 'Agent' }));

    const cards = annotationCards(container);
    expect(cards).toHaveLength(2);
    const agentCard = cards[0]!;
    // 被筛掉的用户/旧数据批注仍然出现在「并入」候选中。
    fireEvent.click(within(agentCard).getByRole('button', { name: '并入其他批注' }));
    const mergeSelect = within(agentCard).getByLabelText(
      '选择要并入的批注'
    ) as HTMLSelectElement;
    expect(Array.from(mergeSelect.options).map((option) => option.value)).toEqual([
      '',
      'ann-mine',
      'ann-legacy',
      'ann-agent-unnamed'
    ]);

    // 关联候选也来自完整 allAnnotations，而不是当前筛选后的可见列表。
    fireEvent.click(within(agentCard).getByRole('button', { name: '关联其他批注' }));
    const linkSelect = within(agentCard).getByLabelText(
      '选择要关联的批注'
    ) as HTMLSelectElement;
    expect(Array.from(linkSelect.options).map((option) => option.value)).toEqual([
      '',
      'ann-mine',
      'ann-legacy',
      'ann-agent-unnamed'
    ]);

    // 即使只剩一条可见批注，合并 / 关联按钮仍按全集（4 条）判断为可用。
    fireEvent.click(within(agentCard).getByRole('button', { name: '并入其他批注' }));
    fireEvent.change(mergeSelect, { target: { value: 'ann-mine' } });
    fireEvent.click(within(agentCard).getByRole('button', { name: '并入' }));
    expect(onMerge).toHaveBeenCalledWith('ann-mine', 'ann-agent');
  });

  it('回收站视图：显示身份徽标、保留 AI 标，来源筛选同样作用于回收站', () => {
    const { container } = renderAnnotationPanel();
    fireEvent.click(screen.getByRole('button', { name: '回收站' }));
    expect(screen.getByRole('heading', { name: '批注回收站' })).toBeTruthy();
    let trashCards = Array.from(
      container.querySelectorAll<HTMLElement>('.kr-annotation--trash')
    );
    expect(trashCards).toHaveLength(2);
    expect(
      trashCards.map((card) => card.querySelector('.kr-identity-badge')?.getAttribute('aria-label'))
    ).toEqual(['我', 'Agent · 批注助手']);
    expect(within(trashCards[1]!).getByText('AI 生成')).toBeTruthy();
    expect(trashCards[1]!.getAttribute('data-ai-message')).toBe('true');

    const group = screen.getByRole('group', { name: '按来源筛选批注' });
    fireEvent.click(within(group).getByRole('button', { name: 'Agent' }));
    trashCards = Array.from(container.querySelectorAll<HTMLElement>('.kr-annotation--trash'));
    expect(trashCards).toHaveLength(1);
    expect(within(trashCards[0]!).getByText('回收站里的 Agent 批注')).toBeTruthy();

    fireEvent.click(within(group).getByRole('button', { name: '我的' }));
    trashCards = Array.from(container.querySelectorAll<HTMLElement>('.kr-annotation--trash'));
    expect(trashCards).toHaveLength(1);
    expect(within(trashCards[0]!).getByText('回收站里的我的批注')).toBeTruthy();
  });
});

/* ------------------------------------------------------------------ */
/* StandaloneNotesView 接入                                            */
/* ------------------------------------------------------------------ */

const standaloneNotes: NoteRecord[] = [
  makeNote({
    id: 'sa-mine',
    documentId: '',
    content: '我的独立笔记\n手写的一段内容',
    origin: 'user'
  }),
  makeNote({
    id: 'sa-agent',
    documentId: '',
    content: 'Agent 独立笔记\n由智能体整理',
    origin: 'ai',
    agentName: '  笔记助手  '
  }),
  makeNote({
    id: 'sa-agent-unnamed',
    documentId: '',
    content: '匿名代理独立笔记\n没有署名',
    origin: 'ai'
  })
];

function renderStandalone(overrides: Partial<StandaloneNotesViewProps> = {}) {
  const props: StandaloneNotesViewProps = {
    notes: standaloneNotes,
    selectedId: null,
    onSelect: vi.fn(),
    onCreate: vi.fn(),
    onSave: vi.fn(),
    onDelete: vi.fn(),
    onRestore: vi.fn(),
    onPurge: vi.fn(),
    ...overrides
  };
  const view = render(<StandaloneNotesView {...props} />);
  // happy-dom 默认窄屏（<1100px）：笔记栏初始收起，先展开侧栏再断言列表。
  const expand = view.queryByRole('button', { name: '展开笔记列表' });
  if (expand) fireEvent.click(expand);
  return { props, ...view };
}

describe('StandaloneNotesView：来源筛选与身份徽标', () => {
  it('默认显示全部并渲染身份徽标，保留原「AI 生成」徽标', () => {
    const { container } = renderStandalone();
    expect(screen.getByText('我的独立笔记')).toBeTruthy();
    expect(screen.getByText('Agent 独立笔记')).toBeTruthy();
    expect(screen.getByText('匿名代理独立笔记')).toBeTruthy();
    const badges = Array.from(
      container.querySelectorAll<HTMLElement>('.kr-standalone__item .kr-identity-badge')
    );
    expect(badges.map((badge) => badge.getAttribute('aria-label'))).toEqual([
      '我',
      'Agent · 笔记助手',
      'Agent'
    ]);
    expect(screen.getAllByText('AI 生成')).toHaveLength(2);
    expect(screen.getByRole('group', { name: '按来源筛选独立笔记' })).toBeTruthy();
  });

  it('来源筛选与搜索、全选当前筛选结果、清除筛选协同工作，不破坏选择行为', () => {
    const { container } = renderStandalone();
    const group = screen.getByRole('group', { name: '按来源筛选独立笔记' });
    const all = within(group).getByRole('button', { name: '全部' });
    const mine = within(group).getByRole('button', { name: '我的' });
    const agent = within(group).getByRole('button', { name: 'Agent' });
    expect(all.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(mine);
    expect(mine.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('我的独立笔记')).toBeTruthy();
    expect(screen.queryByText('Agent 独立笔记')).toBeNull();
    expect(screen.queryByText('匿名代理独立笔记')).toBeNull();
    expect(screen.queryByText('AI 生成')).toBeNull();
    expect(container.querySelectorAll('.kr-standalone__item .kr-identity-badge')).toHaveLength(1);

    fireEvent.click(agent);
    expect(screen.queryByText('我的独立笔记')).toBeNull();
    expect(screen.getByText('Agent 独立笔记')).toBeTruthy();
    expect(screen.getByText('匿名代理独立笔记')).toBeTruthy();
    expect(screen.getAllByText('AI 生成')).toHaveLength(2);
    expect(screen.getByText('2 篇')).toBeTruthy();

    // 批量选择：全选只选当前（来源筛选后）可见的两篇 Agent 笔记。
    const selectAll = screen.getByLabelText('全选当前筛选结果') as HTMLInputElement;
    fireEvent.click(selectAll);
    expect(screen.getByText('已选 2 篇')).toBeTruthy();

    // 与搜索叠加：Agent + 关键词「匿名」只剩一篇。
    fireEvent.change(screen.getByLabelText('搜索独立笔记'), { target: { value: '匿名' } });
    expect(screen.queryByText('Agent 独立笔记')).toBeNull();
    expect(screen.getByText('匿名代理独立笔记')).toBeTruthy();

    // 清除筛选一次重置来源、搜索与标签。
    fireEvent.click(screen.getByRole('button', { name: '清除筛选' }));
    expect(all.getAttribute('aria-pressed')).toBe('true');
    expect((screen.getByLabelText('搜索独立笔记') as HTMLInputElement).value).toBe('');
    expect(screen.getByText('我的独立笔记')).toBeTruthy();
    expect(screen.getByText('Agent 独立笔记')).toBeTruthy();
    expect(screen.getByText('匿名代理独立笔记')).toBeTruthy();
    // 批量选择不随筛选切换被清空：两篇 Agent 笔记仍处于选中态。
    expect(container.querySelector('.kr-standalone__tree-total')?.textContent).toBe(
      '共 3 篇 · 已选 2'
    );
  });
});

describe('AnnotationPanel：多段批注可逐段查看原文', () => {
  it('卡片直接展开各段原文，摘要切换不误触发定位', () => {
    const multi = makeAnnotation({
      id: 'ann-multi-visible',
      content: '跨页追加后的批注正文',
      page: 1,
      quote: '第一段原文……第二段原文',
      segments: JSON.stringify([
        { page: 1, rects: [[0.1, 0.2, 0.5, 0.3]], quote: '第一段原文' },
        { page: 2, rects: [[0.1, 0.4, 0.5, 0.5]], quote: '第二段原文' }
      ])
    });
    const { container, props } = renderAnnotationPanel({ annotations: [multi] });
    expect(screen.getByText('2 段')).toBeTruthy();
    const details = container.querySelector<HTMLDetailsElement>('details.kr-annotation__segments');
    expect(details).toBeTruthy();
    expect(details!.open).toBe(true);
    // 合并后的摘要不是唯一可见内容：另一段的页码与原文都直接可读。
    expect(screen.getByText('第 1 页 · 第 1 段')).toBeTruthy();
    expect(screen.getByText('第 2 页 · 第 2 段')).toBeTruthy();
    expect(screen.getByText('第一段原文')).toBeTruthy();
    expect(screen.getByText('第二段原文')).toBeTruthy();
    fireEvent.click(within(details!).getByText(/各段原文/));
    expect(props.onLocate).not.toHaveBeenCalled();
  });
});
