/**
 * 工作台（默认首页）：页头 + 四张数字卡 + 每日学习热力图 + 分项数据 + 待办/投稿提醒。
 *
 * 契约（Lead 定义，StudiandaApp 只按这些 props 接线）：
 * - api：ApiClient，自己请求 dashboard / todos / 到期投稿提醒；
 * - onOpenLibrary：打开文献库（数字卡「文献库」与分项数据跳转）；
 * - onOpenSubmissions：打开投稿台（投稿待检查提醒的跳转）；
 * - onOpenNotes：打开独立笔记（可选）；
 * - onDueCountChange：待检查数变化时同步全局侧栏角标（可选）。
 *
 * 口径（见 dev-notes/roadmap/ROADMAP.md §1.12「工作台」）：
 * - 页头在组件内渲染（父级会隐藏共享 heading）；
 * - 数字全部来自 DashboardOverview / TodoListResult，不造字段；日期用本地日；
 * - 待办「投稿待检查」分组与手动待办分区，投稿记录不混进勾选列表；
 * - 加载骨架、失败重试、空状态都有；某个请求失败不拖垮整页。
 */
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type JSX,
  type ReactNode,
  type RefObject
} from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ApiClient } from '@studianda/api-client';
import type {
  DailyStudyBucket,
  DailyStudyCounts,
  DashboardOverview,
  SubmissionRecord,
  TodoRecord
} from '@studianda/shared';
import {
  DashboardHeatmap,
  addDays,
  mondayOf,
  weekdayLabel
} from './DashboardHeatmap.js';

/** 待办卡最多显示的未完成条数，超过的合并成「还有 N 条」。 */
const MAX_VISIBLE_TODOS = 20;
/** 「投稿待检查」分组最多列出的条数。 */
const MAX_VISIBLE_REMINDERS = 3;
/** 排序权重：Core 新建待办从 1 递增；0 只作「未手动排序」兜底，排到已排序项之后。 */
const UNSET_SORT_ORDER = Number.MAX_SAFE_INTEGER;

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

/** 当前本地日 YYYY-MM-DD；只在拿不到 DashboardOverview.today.day 时兜底。 */
function localToday(): string {
  const now = new Date();
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

/** 「2026年12月6日 周日」。 */
function formatDateLine(day: string): string {
  const parts = day.split('-');
  return `${Number(parts[0] ?? 0)}年${Number(parts[1] ?? 0)}月${Number(parts[2] ?? 0)}日 ${weekdayLabel(day)}`;
}

/** 「12月9日」。 */
function formatMonthDay(day: string): string {
  const parts = day.split('-');
  return `${Number(parts[1] ?? 0)}月${Number(parts[2] ?? 0)}日`;
}

function daysBetween(from: string, to: string): number {
  if (!from) return 0;
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
  return Math.round((end - start) / 86_400_000);
}

function errorText(error: unknown): string {
  return error instanceof Error && error.message ? error.message : '请稍后重试。';
}

function todayStudyLine(seconds: number): string {
  if (seconds <= 0) return '今天还没有学习记录';
  const minutes = Math.floor(seconds / 60);
  return minutes <= 0 ? '今天已学不足 1 分钟' : `今天已学 ${minutes} 分钟`;
}

function weekDeltaText(currentSeconds: number, previousSeconds: number): string {
  const diff = Math.round((currentSeconds - previousSeconds) / 60);
  if (diff === 0) return '与上周持平';
  return `较上周 ${diff > 0 ? '+' : ''}${diff} 分钟`;
}

type TodoGroupKey = 'overdue' | 'today' | 'later' | 'none';

interface TodoGroup {
  key: TodoGroupKey;
  label: string;
  todos: TodoRecord[];
}

const TODO_GROUP_DEFS: ReadonlyArray<{ key: TodoGroupKey; label: string }> = [
  { key: 'overdue', label: '已逾期' },
  { key: 'today', label: '今天' },
  { key: 'later', label: '之后' },
  { key: 'none', label: '无日期' }
];

function orderKey(todo: TodoRecord): number {
  return todo.sortOrder > 0 ? todo.sortOrder : UNSET_SORT_ORDER;
}

/** 手动顺序优先；都没排过（sortOrder = 0）时按截止日、再按创建时间（Core 口径同向）。 */
function sortTodos(todos: readonly TodoRecord[]): TodoRecord[] {
  return [...todos].sort((left, right) => {
    const leftOrder = orderKey(left);
    const rightOrder = orderKey(right);
    if (leftOrder !== rightOrder) return leftOrder - rightOrder;
    const leftDue = left.dueOn || '9999-12-31';
    const rightDue = right.dueOn || '9999-12-31';
    if (leftDue !== rightDue) return leftDue < rightDue ? -1 : 1;
    return left.created.localeCompare(right.created);
  });
}

function todoGroupKey(todo: TodoRecord, today: string): TodoGroupKey {
  if (!todo.dueOn) return 'none';
  if (todo.dueOn < today) return 'overdue';
  if (todo.dueOn === today) return 'today';
  return 'later';
}

function dueChip(
  dueOn: string,
  today: string
): { text: string; tone: 'plain' | 'today' | 'overdue' } {
  if (!dueOn) return { text: '', tone: 'plain' };
  if (dueOn < today) {
    return { text: `已逾期 ${Math.max(1, daysBetween(dueOn, today))} 天`, tone: 'overdue' };
  }
  if (dueOn === today) return { text: '今天', tone: 'today' };
  if (dueOn === addDays(today, 1)) return { text: '明天', tone: 'plain' };
  return { text: formatMonthDay(dueOn), tone: 'plain' };
}

function sumWeekCounts(
  daily: readonly DailyStudyBucket[],
  weekStart: string,
  key: keyof DailyStudyCounts
): number {
  let total = 0;
  for (const bucket of daily) {
    if (bucket.day >= weekStart) total += bucket.counts[key];
  }
  return total;
}

interface NumberCardProps {
  label: string;
  value: string;
  unit: string;
  foot: ReactNode;
  onClick?: () => void;
}

function NumberCard({ label, value, unit, foot, onClick }: NumberCardProps): JSX.Element {
  const inner = (
    <>
      <span className="kr-dashboard-card__label">{label}</span>
      <span className="kr-dashboard-card__value">
        {value}
        <small>{unit}</small>
      </span>
      <span className="kr-dashboard-card__foot">{foot}</span>
    </>
  );
  if (onClick) {
    return (
      <button type="button" className="kr-dashboard-card is-clickable" onClick={onClick}>
        {inner}
      </button>
    );
  }
  return <div className="kr-dashboard-card">{inner}</div>;
}

interface StatProps {
  label: string;
  value: string;
  unit?: string;
  foot: ReactNode;
  onClick?: () => void;
}

function Stat({ label, value, unit, foot, onClick }: StatProps): JSX.Element {
  const inner = (
    <>
      <span className="kr-dashboard-stat__label">{label}</span>
      <span className="kr-dashboard-stat__value">
        {value}
        {unit ? <small>{unit}</small> : null}
      </span>
      <span className="kr-dashboard-stat__foot">{foot}</span>
    </>
  );
  if (onClick) {
    return (
      <button type="button" className="kr-dashboard-stat is-clickable" onClick={onClick}>
        {inner}
      </button>
    );
  }
  return <div className="kr-dashboard-stat">{inner}</div>;
}

function DashboardCardsSkeleton(): JSX.Element {
  return (
    <div className="kr-dashboard__cards" aria-hidden="true">
      {[0, 1, 2, 3].map((index) => (
        <div key={index} className="kr-dashboard-card is-skeleton">
          <span className="kr-dashboard__skeleton-line is-label" />
          <span className="kr-dashboard__skeleton-line is-value" />
          <span className="kr-dashboard__skeleton-line" />
        </div>
      ))}
    </div>
  );
}

function DashboardPanelSkeleton(): JSX.Element {
  return (
    <section className="kr-dashboard__panel kr-dashboard__panel--skeleton" role="status">
      <span className="kr-dashboard__sr-only">正在读取学习统计…</span>
      <div className="kr-dashboard__panel-head">
        <h2>每日学习</h2>
        <span>正在读取…</span>
      </div>
      <div className="kr-dashboard__skeleton-heat" aria-hidden="true" />
      <div className="kr-dashboard__skeleton-lines" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
    </section>
  );
}

interface DashboardStudyPanelProps {
  dashboard: DashboardOverview;
  dueCount: number | null;
  dueFailed: boolean;
  onOpenSubmissions(): void;
}

function DashboardStudyPanel({
  dashboard,
  dueCount,
  dueFailed,
  onOpenSubmissions
}: DashboardStudyPanelProps): JSX.Element {
  const today = dashboard.today.day;
  const weekStart = mondayOf(today);
  const weekAnnotations = sumWeekCounts(dashboard.daily, weekStart, 'annotation');
  const weekNotes = sumWeekCounts(dashboard.daily, weekStart, 'note');
  const weekBookmarks = sumWeekCounts(dashboard.daily, weekStart, 'bookmark');
  const dueFoot = dueFailed
    ? '提醒读取失败'
    : dueCount === 0
      ? '暂无到期提醒'
      : '打开投稿台 ›';

  return (
    <section className="kr-dashboard__panel" aria-label="每日学习与分项数据">
      <div className="kr-dashboard__panel-head">
        <h2>每日学习</h2>
        <span>按阅读分钟着色</span>
      </div>
      <DashboardHeatmap daily={dashboard.daily} today={today} />
      <div className="kr-dashboard__stats">
        <Stat
          label="批注"
          value={String(dashboard.totals.annotations)}
          unit="条"
          foot={`本周 +${weekAnnotations}`}
        />
        <Stat
          label="笔记"
          value={String(dashboard.totals.notes)}
          unit="条"
          foot={`本周 +${weekNotes}`}
        />
        <Stat
          label="书签"
          value={String(dashboard.totals.bookmarks)}
          unit="个"
          foot={`本周 +${weekBookmarks}`}
        />
        <Stat
          label="累计阅读页"
          value={String(dashboard.totals.pagesRead)}
          unit="页"
          foot="按各文献当前进度相加"
        />
        <Stat
          label="阅读进度"
          value={String(dashboard.totals.reading)}
          unit="在读"
          foot={`已读完 ${dashboard.totals.finished} 篇`}
        />
        <Stat
          label="投稿待检查"
          value={dueCount === null ? '—' : String(dueCount)}
          unit="篇"
          foot={dueFoot}
          onClick={onOpenSubmissions}
        />
      </div>
    </section>
  );
}

interface DashboardTodoPanelProps {
  api: ApiClient;
  todos: readonly TodoRecord[];
  loading: boolean;
  queryError: string;
  onRetryTodos(): void;
  today: string;
  addInputRef: RefObject<HTMLInputElement | null>;
  due: readonly SubmissionRecord[];
  dueLoading: boolean;
  dueError: string;
  onRetryDue(): void;
  onOpenSubmissions(): void;
}

function DashboardTodoPanel({
  api,
  todos,
  loading,
  queryError,
  onRetryTodos,
  today,
  addInputRef,
  due,
  dueLoading,
  dueError,
  onRetryDue,
  onOpenSubmissions
}: DashboardTodoPanelProps): JSX.Element {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState('');
  const [dueOn, setDueOn] = useState('');
  const [error, setError] = useState('');
  const [showDone, setShowDone] = useState(false);

  const refreshTodos = (): void => {
    void queryClient.invalidateQueries({ queryKey: ['todos'] });
  };

  const createMutation = useMutation({
    mutationFn: (input: { title: string; dueOn?: string }) => api.createTodo(input),
    onSuccess: () => {
      refreshTodos();
      setError('');
      setTitle('');
      setDueOn('');
      addInputRef.current?.focus();
    },
    onError: (mutationError: Error) => setError(errorText(mutationError))
  });

  const toggleMutation = useMutation({
    mutationFn: (todo: TodoRecord) => api.updateTodo(todo.id, { done: !todo.done }),
    onSuccess: () => {
      refreshTodos();
      setError('');
    },
    onError: (mutationError: Error) => setError(errorText(mutationError))
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deleteTodo(id),
    onSuccess: () => {
      refreshTodos();
      setError('');
    },
    onError: (mutationError: Error) => setError(errorText(mutationError))
  });

  // 上移/下移：把该分组按新顺序重编号（sortOrder = 100/200/…），一次点击只改有变化的行。
  const moveMutation = useMutation({
    mutationFn: async (ordered: readonly TodoRecord[]) => {
      for (let index = 0; index < ordered.length; index += 1) {
        const todo = ordered[index];
        if (!todo) continue;
        const sortOrder = (index + 1) * 100;
        if (todo.sortOrder !== sortOrder) await api.updateTodo(todo.id, { sortOrder });
      }
    },
    onSuccess: () => {
      refreshTodos();
      setError('');
    },
    onError: (mutationError: Error) => setError(errorText(mutationError))
  });

  const reminderMutation = useMutation({
    mutationFn: (input: { id: string; action: 'ack' | 'snooze' }) =>
      input.action === 'ack'
        ? api.ackSubmissionReminder(input.id)
        : api.snoozeSubmissionReminder(input.id, 3),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['dashboard-due'] });
      setError('');
    },
    onError: (mutationError: Error) => setError(errorText(mutationError))
  });

  const { groups, doneTodos } = useMemo(() => {
    const open = sortTodos(todos.filter((todo) => !todo.done));
    const done = todos
      .filter((todo) => todo.done)
      .sort((left, right) => right.doneAt.localeCompare(left.doneAt));
    const grouped: TodoGroup[] = [];
    for (const definition of TODO_GROUP_DEFS) {
      const items = open.filter((todo) => todoGroupKey(todo, today) === definition.key);
      if (items.length > 0) grouped.push({ ...definition, todos: items });
    }
    return { groups: grouped, doneTodos: done };
  }, [todos, today]);

  const openTotal = groups.reduce((total, group) => total + group.todos.length, 0);
  const limitedGroups = useMemo(() => {
    let budget = MAX_VISIBLE_TODOS;
    const visibleGroups = groups
      .map((group) => {
        const visible = group.todos.slice(0, Math.max(0, budget));
        budget -= visible.length;
        return { ...group, visible };
      })
      .filter((group) => group.visible.length > 0);
    return { groups: visibleGroups, hidden: Math.max(0, openTotal - MAX_VISIBLE_TODOS) };
  }, [groups, openTotal]);

  const submitCreate = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (createMutation.isPending) return;
    const value = title.trim();
    if (!value) {
      setError('先写一句待办内容。');
      return;
    }
    setError('');
    createMutation.mutate({ title: value, dueOn: dueOn || undefined });
  };

  const moveTodo = (
    groupTodos: readonly TodoRecord[],
    id: string,
    direction: -1 | 1
  ): void => {
    const index = groupTodos.findIndex((todo) => todo.id === id);
    if (index < 0) return;
    const target = index + direction;
    if (target < 0 || target >= groupTodos.length) return;
    const next = [...groupTodos];
    const moved = next.splice(index, 1);
    const item = moved[0];
    if (!item) return;
    next.splice(target, 0, item);
    setError('');
    moveMutation.mutate(next);
  };

  const renderRow = (
    todo: TodoRecord,
    groupTodos: readonly TodoRecord[] | null,
    index: number,
    total: number
  ): JSX.Element => {
    const chip = todo.done ? null : dueChip(todo.dueOn, today);
    const togglePending = toggleMutation.isPending && toggleMutation.variables?.id === todo.id;
    const deletePending = deleteMutation.isPending && deleteMutation.variables === todo.id;
    return (
      <li key={todo.id} className={`kr-dashboard-todo__row${todo.done ? ' is-done' : ''}`}>
        <input
          type="checkbox"
          className="kr-dashboard-todo__check"
          checked={todo.done}
          disabled={togglePending}
          onChange={() => toggleMutation.mutate(todo)}
          aria-label={todo.done ? `取消完成「${todo.title}」` : `完成「${todo.title}」`}
        />
        <span className="kr-dashboard-todo__title">{todo.title}</span>
        {chip && chip.text ? (
          <span className={`kr-dashboard-todo__chip is-${chip.tone}`}>{chip.text}</span>
        ) : null}
        <span className="kr-dashboard-todo__row-actions">
          {groupTodos ? (
            <>
              <button
                type="button"
                className="kr-dashboard-todo__icon"
                disabled={index === 0 || moveMutation.isPending}
                onClick={() => moveTodo(groupTodos, todo.id, -1)}
                aria-label={`上移「${todo.title}」`}
                title="上移"
              >
                ↑
              </button>
              <button
                type="button"
                className="kr-dashboard-todo__icon"
                disabled={index >= total - 1 || moveMutation.isPending}
                onClick={() => moveTodo(groupTodos, todo.id, 1)}
                aria-label={`下移「${todo.title}」`}
                title="下移"
              >
                ↓
              </button>
            </>
          ) : null}
          <button
            type="button"
            className="kr-dashboard-todo__icon is-danger"
            disabled={deletePending}
            onClick={() => deleteMutation.mutate(todo.id)}
            aria-label={`删除「${todo.title}」`}
            title="删除"
          >
            ×
          </button>
        </span>
      </li>
    );
  };

  return (
    <section className="kr-dashboard__panel kr-dashboard__panel--todo" aria-label="待办">
      <div className="kr-dashboard__panel-head">
        <h2>待办</h2>
        <span>{openTotal} 项未完成</span>
      </div>
      <form className="kr-dashboard-todo__add" onSubmit={submitCreate}>
        <input
          ref={addInputRef}
          className="kr-dashboard-todo__input"
          type="text"
          value={title}
          maxLength={200}
          placeholder="加一条待办…"
          aria-label="新待办"
          onChange={(event) => setTitle(event.target.value)}
        />
        <input
          className="kr-dashboard-todo__due"
          type="date"
          value={dueOn}
          aria-label="截止日（可选）"
          title="截止日（可选）"
          onChange={(event) => setDueOn(event.target.value)}
        />
        <button
          type="submit"
          className="kr-dashboard-todo__add-button"
          disabled={createMutation.isPending}
        >
          添加
        </button>
      </form>
      {error ? (
        <p className="kr-dashboard-todo__error" role="alert">
          {error}
        </p>
      ) : null}
      {queryError ? (
        <div className="kr-dashboard-todo__error" role="alert">
          <span>待办读取失败：{queryError}</span>
          <button type="button" onClick={onRetryTodos}>
            重试
          </button>
        </div>
      ) : null}
      {loading ? (
        <div className="kr-dashboard-todo__skeleton" aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
      ) : null}
      {!loading && !queryError ? (
        <>
          {limitedGroups.groups.length === 0 ? (
            <p className="kr-dashboard-todo__empty">
              今天没有待办。把下一步要读、要写的事记下来。
            </p>
          ) : (
            limitedGroups.groups.map((group) => (
              <div key={group.key} className={`kr-dashboard-todo__group is-${group.key}`}>
                <h3>{group.label}</h3>
                <ul className="kr-dashboard-todo__list">
                  {group.visible.map((todo) => {
                    const index = group.todos.findIndex((item) => item.id === todo.id);
                    return renderRow(todo, group.todos, index, group.todos.length);
                  })}
                </ul>
              </div>
            ))
          )}
          {limitedGroups.hidden > 0 ? (
            <p className="kr-dashboard-todo__more">还有 {limitedGroups.hidden} 条未显示</p>
          ) : null}
          {!dueLoading && !dueError && due.length > 0 ? (
            <div className="kr-dashboard-todo__reminder">
              <h3>
                投稿待检查
                <span className="kr-dashboard-todo__reminder-count">{due.length}</span>
              </h3>
              <ul className="kr-dashboard-todo__list">
                {due.slice(0, MAX_VISIBLE_REMINDERS).map((submission) => {
                  const waitingDays = submission.submittedOn
                    ? Math.max(0, daysBetween(submission.submittedOn, today))
                    : 0;
                  const busy =
                    reminderMutation.isPending &&
                    reminderMutation.variables?.id === submission.id;
                  return (
                    <li key={submission.id} className="kr-dashboard-todo__reminder-row">
                      <button
                        type="button"
                        className="kr-dashboard-todo__reminder-main"
                        onClick={onOpenSubmissions}
                        title="打开投稿台"
                      >
                        <span className="kr-dashboard-todo__reminder-title">
                          {submission.manuscriptTitle || submission.journalName}
                        </span>
                        <span className="kr-dashboard-todo__reminder-meta">
                          {submission.journalName}
                          {waitingDays > 0 ? ` · 等待 ${waitingDays} 天` : ''}
                        </span>
                      </button>
                      <span className="kr-dashboard-todo__reminder-actions">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            reminderMutation.mutate({ id: submission.id, action: 'ack' })
                          }
                        >
                          已检查
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            reminderMutation.mutate({ id: submission.id, action: 'snooze' })
                          }
                        >
                          稍后 3 天
                        </button>
                      </span>
                    </li>
                  );
                })}
              </ul>
              {due.length > MAX_VISIBLE_REMINDERS ? (
                <button
                  type="button"
                  className="kr-dashboard-todo__reminder-more"
                  onClick={onOpenSubmissions}
                >
                  还有 {due.length - MAX_VISIBLE_REMINDERS} 条
                </button>
              ) : null}
            </div>
          ) : null}
          {dueLoading ? (
            <p className="kr-dashboard-todo__reminder-loading">正在读取投稿提醒…</p>
          ) : null}
          {dueError ? (
            <div className="kr-dashboard-todo__error" role="alert">
              <span>投稿提醒读取失败：{dueError}</span>
              <button type="button" onClick={onRetryDue}>
                重试
              </button>
            </div>
          ) : null}
          {doneTodos.length > 0 ? (
            <div className="kr-dashboard-todo__done">
              <button
                type="button"
                className="kr-dashboard-todo__done-toggle"
                aria-expanded={showDone}
                onClick={() => setShowDone((current) => !current)}
              >
                已完成 {doneTodos.length}
                <span aria-hidden="true">{showDone ? '收起' : '展开'}</span>
              </button>
              {showDone ? (
                <ul className="kr-dashboard-todo__list">
                  {doneTodos.map((todo) => renderRow(todo, null, 0, 0))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

export interface DashboardViewProps {
  api: ApiClient;
  onOpenLibrary(): void;
  onOpenSubmissions(): void;
  /** 打开灵感收件箱（未整理 > 0 时页面上有入口）。 */
  onOpenIdeas(): void;
  onDueCountChange?(count: number): void;
}

export function DashboardView({
  api,
  onOpenLibrary,
  onOpenSubmissions,
  onOpenIdeas,
  onDueCountChange
}: DashboardViewProps): JSX.Element {
  const todoInputRef = useRef<HTMLInputElement | null>(null);
  const dashboardQuery = useQuery({
    queryKey: ['dashboard', 365],
    queryFn: () => api.getDashboard(365)
  });
  // 待办卡要展示「已完成 N」并支持展开，所以一次取全量（open + done），在界面上再分组。
  const todosQuery = useQuery({
    queryKey: ['todos', 'all'],
    queryFn: () => api.listTodos('all')
  });
  const dueQuery = useQuery({
    queryKey: ['dashboard-due'],
    queryFn: () => api.listDueSubmissions()
  });
  // 灵感收件箱未处理计数：与侧栏角标共用缓存键（['ideas','counts']），空态不显示入口。
  const ideasQuery = useQuery({
    queryKey: ['ideas', 'counts'],
    queryFn: () => api.listIdeas('inbox', 1),
    staleTime: 10_000
  });
  const ideasInboxCount = ideasQuery.data?.counts.inbox ?? 0;

  const dashboard = dashboardQuery.data;
  const todos = todosQuery.data?.todos ?? [];
  const dueSubmissions = dueQuery.data ?? [];
  const today = dashboard?.today.day ?? localToday();
  const openTodos = todos.filter((todo) => !todo.done);
  const todayTodoCount = openTodos.filter((todo) => todo.dueOn === today).length;
  const todoCountText = todosQuery.isError ? '—' : String(openTodos.length);

  useEffect(() => {
    if (!dueQuery.data) return;
    onDueCountChange?.(dueQuery.data.length);
  }, [dueQuery.data, onDueCountChange]);

  const subtitleParts = [formatDateLine(today)];
  if (dashboard) {
    subtitleParts.push(todayStudyLine(dashboard.today.seconds));
    if (dashboard.streak.current > 0) subtitleParts.push(`连续 ${dashboard.streak.current} 天`);
  } else if (dashboardQuery.isError) {
    subtitleParts.push('学习统计读取失败');
  } else {
    subtitleParts.push('正在读取学习记录…');
  }

  return (
    <section className="kr-dashboard" aria-label="工作台">
      <header className="kr-dashboard__head">
        <h1 className="kr-dashboard__title">工作台</h1>
        <p className="kr-dashboard__subtitle">{subtitleParts.join(' · ')}</p>
      </header>

      {dashboardQuery.isPending ? <DashboardCardsSkeleton /> : null}
      {dashboard ? (
        <div className="kr-dashboard__cards">
          <NumberCard
            label="连续学习"
            value={String(dashboard.streak.current)}
            unit="天"
            foot={
              <>
                最长 <b>{dashboard.streak.longest}</b> 天
              </>
            }
          />
          <NumberCard
            label="本周学习"
            value={String(Math.floor(dashboard.week.currentSeconds / 60))}
            unit="分钟"
            foot={weekDeltaText(dashboard.week.currentSeconds, dashboard.week.previousSeconds)}
          />
          <NumberCard
            label="文献库"
            value={String(dashboard.totals.documents)}
            unit="篇"
            foot={
              <>
                在读 <b>{dashboard.totals.reading}</b> 篇
              </>
            }
            onClick={onOpenLibrary}
          />
          <NumberCard
            label="待办"
            value={todoCountText}
            unit="项"
            foot={
              <>
                其中今天 <b>{todayTodoCount}</b> 项
              </>
            }
            onClick={() => todoInputRef.current?.focus()}
          />
        </div>
      ) : null}

      {ideasInboxCount > 0 ? (
        <div className="kr-dashboard__ideas" role="status">
          <span>
            灵感收件箱 · <b>{ideasInboxCount}</b> 条未处理
          </span>
          <button type="button" onClick={onOpenIdeas}>
            去整理 ›
          </button>
        </div>
      ) : null}

      <div className="kr-dashboard__grid">
        <div className="kr-dashboard__main">
          {dashboardQuery.isPending ? (
            <DashboardPanelSkeleton />
          ) : dashboardQuery.isError ? (
            <div className="kr-dashboard__error" role="alert">
              <p>学习统计读取失败：{errorText(dashboardQuery.error)}</p>
              <button
                type="button"
                className="kr-secondary"
                onClick={() => void dashboardQuery.refetch()}
              >
                重试
              </button>
            </div>
          ) : dashboard ? (
            <DashboardStudyPanel
              dashboard={dashboard}
              dueCount={dueQuery.data ? dueQuery.data.length : null}
              dueFailed={dueQuery.isError}
              onOpenSubmissions={onOpenSubmissions}
            />
          ) : null}
        </div>
        <DashboardTodoPanel
          api={api}
          todos={todos}
          loading={todosQuery.isPending}
          queryError={todosQuery.isError ? errorText(todosQuery.error) : ''}
          onRetryTodos={() => void todosQuery.refetch()}
          today={today}
          addInputRef={todoInputRef}
          due={dueSubmissions}
          dueLoading={dueQuery.isPending}
          dueError={dueQuery.isError ? errorText(dueQuery.error) : ''}
          onRetryDue={() => void dueQuery.refetch()}
          onOpenSubmissions={onOpenSubmissions}
        />
      </div>
    </section>
  );
}
