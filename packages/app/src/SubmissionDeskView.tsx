import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from 'react';
import type { ApiClient } from '@studianda/api-client';
import { appDialogs } from './dialogs.js';
import { IconBell } from './submission-icons.js';
import {
  isReminderDue,
  nextIntervalDate,
  reminderDraftError,
  reminderDraftFromRecord,
  reminderDraftPatch,
  reminderSummary,
  type ReminderDraft
} from './submission-reminder.js';
import type {
  CreateSubmissionInput,
  CreateSubmissionStageInput,
  JournalRecord,
  SubmissionRecord,
  SubmissionStageKind,
  SubmissionStats,
  SubmissionStatus,
  UpdateSubmissionInput
} from '@studianda/shared';

export const STATUS_LABELS: Record<SubmissionStatus, string> = {
  submitted: '已投稿',
  with_editor: '编辑初审',
  under_review: '外审中',
  revision: '返修',
  accepted: '已录用',
  rejected: '已拒稿',
  withdrawn: '已撤稿',
  published: '已见刊'
};
const STAGE_LABELS: Record<SubmissionStageKind, string> = {
  submitted: '已投稿',
  with_editor: '编辑初审',
  under_review: '外审中',
  reviews_received: '审稿意见返回',
  minor_revision: '小修',
  major_revision: '大修',
  resubmitted: '返修提交',
  accepted: '录用',
  rejected: '拒稿',
  withdrawn: '撤稿',
  published: '见刊',
  other: '其他'
};
const LEVELS = ['CSSCI', 'CSSCI扩展版'];
const TERMINAL = new Set<SubmissionStatus>(['accepted', 'rejected', 'withdrawn', 'published']);

function today(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
}

function daysFrom(date: string, end = today()): number {
  if (!date) return 0;
  const start = Date.parse(`${date}T00:00:00`);
  const finish = Date.parse(`${end}T00:00:00`);
  if (!Number.isFinite(start) || !Number.isFinite(finish)) return 0;
  return Math.max(0, Math.round((finish - start) / 86_400_000));
}

function statusClass(status: SubmissionStatus): string {
  if (status === 'accepted' || status === 'published') return 'ok';
  if (status === 'rejected') return 'no';
  if (status === 'revision') return 'warn';
  return 'live';
}

function stageName(stage: SubmissionRecord['stages'][number]): string {
  return stage.label || STAGE_LABELS[stage.kind];
}

interface FormState {
  id?: string;
  manuscriptId: string;
  manuscriptTitle: string;
  /** 关联的语义写作稿 id；'' = 不关联。 */
  writingId: string;
  journalName: string;
  journalLevel: string;
  journalUrl: string;
  status: SubmissionStatus;
  submittedOn: string;
  expectedOn: string;
  tags: string;
  notes: string;
  reminderMode: 'interval' | 'date';
  reminderIntervalDays: string;
  reminderTime: string;
  reminderNextOn: string;
  reminderEnabled: boolean;
}

function emptyForm(): FormState {
  return {
    manuscriptId: '',
    manuscriptTitle: '',
    writingId: '',
    journalName: '',
    journalLevel: '',
    journalUrl: '',
    status: 'submitted',
    submittedOn: today(),
    expectedOn: '',
    tags: '',
    notes: '',
    reminderMode: 'interval',
    reminderIntervalDays: '14',
    reminderTime: '09:00',
    reminderNextOn: '',
    reminderEnabled: true
  };
}

function formFromRecord(record: SubmissionRecord): FormState {
  return {
    id: record.id,
    manuscriptId: record.manuscriptId,
    manuscriptTitle: record.manuscriptTitle,
    writingId: record.writingId ?? '',
    journalName: record.journalName,
    journalLevel: record.journalLevel,
    journalUrl: record.journalUrl,
    status: record.status,
    submittedOn: record.submittedOn,
    expectedOn: record.expectedOn,
    tags: record.tags.join(', '),
    notes: record.notes,
    reminderMode: record.reminderMode,
    reminderIntervalDays: String(record.reminderIntervalDays),
    reminderTime: record.reminderTime,
    reminderNextOn: record.reminderNextOn,
    reminderEnabled: record.reminderEnabled
  };
}

export interface SubmissionDeskFocus {
  writingId?: string;
  manuscriptId?: string;
}

export function SubmissionDeskView({ api, onDueCountChange, initialFocus, onFocusHandled, onOpenWriting }: {
  api: ApiClient;
  onDueCountChange?(count: number): void;
  /** 从写作台「投稿」跳转：定位关联系列，未关联则打开已预填的新建投稿。 */
  initialFocus?: SubmissionDeskFocus | null;
  onFocusHandled?(): void;
  /** 从投稿详情 / 系列列表回到关联的语义写作稿。 */
  onOpenWriting?(writingId: string): void;
}): JSX.Element {
  const [view, setView] = useState<'records' | 'stats'>('records');
  const [records, setRecords] = useState<SubmissionRecord[]>([]);
  const [stats, setStats] = useState<SubmissionStats | null>(null);
  const [journals, setJournals] = useState<JournalRecord[]>([]);
  const [manuscripts, setManuscripts] = useState<
    Array<{ id: string; title: string; submissionCount: number; writingId?: string }>
  >([]);
  const [writings, setWritings] = useState<Array<{ id: string; title: string }>>([]);
  const [listsReady, setListsReady] = useState(false);
  const [selected, setSelected] = useState<SubmissionRecord | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [stageForm, setStageForm] = useState<(CreateSubmissionStageInput & { stageId?: string }) | null>(
    null
  );
  const [query, setQuery] = useState('');
  const [manuscriptFilter, setManuscriptFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [levelFilter, setLevelFilter] = useState('');
  const [tagFilter, setTagFilter] = useState('');
  const [archived, setArchived] = useState(false);
  const [tab, setTab] = useState<'all' | 'active' | 'due' | 'done'>('all');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [due, setDue] = useState<SubmissionRecord[]>([]);
  const [reminderOpen, setReminderOpen] = useState(false);
  const [seriesOpen, setSeriesOpen] = useState(false);
  const [seriesRename, setSeriesRename] = useState<{ id: string; title: string } | null>(null);
  const [quickReminder, setQuickReminder] = useState<{
    id: string;
    title: string;
    expectedOn: string;
    draft: ReminderDraft;
  } | null>(null);
  const [quickReminderError, setQuickReminderError] = useState('');

  const loadLists = useCallback(async () => {
    try {
      const [journalRows, manuscriptRows, writingRows] = await Promise.all([
        api.listJournals(),
        api.listManuscripts(),
        typeof api.listWritings === 'function' ? api.listWritings() : Promise.resolve([])
      ]);
      setJournals(journalRows);
      setManuscripts(manuscriptRows);
      setWritings(writingRows.map((item) => ({ id: item.id, title: item.title })));
      setListsReady(true);
    } catch {
      // 辅助列表失败不阻塞主列表。
    }
  }, [api]);

  const focusAppliedRef = useRef('');
  useEffect(() => {
    if (!initialFocus || !listsReady) return;
    const writingId = initialFocus.writingId?.trim() ?? '';
    const manuscriptId = initialFocus.manuscriptId?.trim() ?? '';
    const key = `${writingId}|${manuscriptId}`;
    if (!key) return;
    if (focusAppliedRef.current === key) return;
    focusAppliedRef.current = key;
    const linked = manuscriptId
      ? manuscripts.find((item) => item.id === manuscriptId)
      : writingId
        ? manuscripts.find((item) => item.writingId === writingId)
        : undefined;
    if (linked) {
      setManuscriptFilter(linked.id);
      setSelected(null);
      setView('records');
      setTab('all');
    } else if (writingId) {
      const writing = writings.find((item) => item.id === writingId);
      setForm({ ...emptyForm(), writingId, manuscriptTitle: writing?.title ?? '' });
      setStageForm(null);
      setSelected(null);
      setView('records');
    }
    onFocusHandled?.();
  }, [initialFocus, listsReady, manuscripts, writings, onFocusHandled]);

  const loadRecords = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const dueOnly = tab === 'due';
      const result = await api.listSubmissions({
        q: query.trim() || undefined,
        manuscriptId: manuscriptFilter || undefined,
        status: tab === 'active' || tab === 'done' ? undefined : statusFilter || undefined,
        level: levelFilter || undefined,
        tag: tagFilter || undefined,
        archived,
        due: dueOnly,
        limit: 200
      });
      let rows = result.submissions;
      if (tab === 'active') rows = rows.filter((row) => !TERMINAL.has(row.status));
      if (tab === 'done') rows = rows.filter((row) => TERMINAL.has(row.status));
      setRecords(rows);
      setDue(await api.listDueSubmissions());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '加载投稿记录失败');
    } finally {
      setLoading(false);
    }
  }, [api, archived, levelFilter, manuscriptFilter, query, statusFilter, tab, tagFilter]);

  const loadStats = useCallback(async () => {
    try {
      setStats(await api.submissionStats());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '加载统计失败');
    }
  }, [api]);

  useEffect(() => {
    void loadLists();
  }, [loadLists]);

  useEffect(() => {
    if (view === 'records') void loadRecords();
  }, [loadRecords, view]);

  useEffect(() => {
    void loadStats();
  }, [loadStats]);

  const refreshDue = async (): Promise<void> => {
    try {
      const rows = await api.listDueSubmissions();
      setDue(rows);
      onDueCountChange?.(rows.length);
    } catch {
      // 提醒查询失败时保留旧角标，下一次轮询会再试。
    }
  };

  useEffect(() => {
    void refreshDue();
    const timer = window.setInterval(() => void refreshDue(), 60_000);
    return () => window.clearInterval(timer);
  }, [api]);


  const openCreate = (): void => {
    setForm(emptyForm());
    setStageForm(null);
  };

  const openEdit = (record: SubmissionRecord): void => {
    setForm(formFromRecord(record));
    setStageForm(null);
  };

  const closeForm = (): void => setForm(null);

  const submitForm = async (): Promise<void> => {
    if (!form) return;
    if (!form.journalName.trim()) {
      setError('期刊名称不能为空');
      return;
    }
    const payload: CreateSubmissionInput = {
      manuscriptId: form.manuscriptId || undefined,
      manuscriptTitle: form.manuscriptTitle,
      writingId: form.writingId,
      journalName: form.journalName,
      journalLevel: form.journalLevel,
      journalUrl: form.journalUrl,
      status: form.status,
      submittedOn: form.submittedOn,
      expectedOn: form.expectedOn || undefined,
      tags: form.tags.split(',').map((tag) => tag.trim()).filter(Boolean),
      notes: form.notes,
      reminderMode: form.reminderMode,
      reminderIntervalDays: Number(form.reminderIntervalDays) || 14,
      reminderTime: form.reminderTime,
      // 按日期提醒由「当前阶段预计日期」派生，不再提交手动日期；按间隔才需要保留下次提醒。
      reminderNextOn: form.reminderMode === 'interval' ? form.reminderNextOn || undefined : undefined,
      reminderEnabled: form.reminderEnabled
    };
    try {
      const saved = form.id
        ? await api.updateSubmission(form.id, payload as UpdateSubmissionInput)
        : await api.createSubmission(payload);
      setSelected(saved);
      setForm(null);
      await loadLists();
      await loadRecords();
      if (view === 'stats') await loadStats();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '保存投稿失败');
    }
  };

  const addStage = async (): Promise<void> => {
    if (!selected || !stageForm) return;
    try {
      const updated = stageForm.stageId
        ? await api.updateSubmissionStage(selected.id, stageForm.stageId, stageForm)
        : await api.addSubmissionStage(selected.id, stageForm);
      setSelected(updated);
      setStageForm(null);
      await loadRecords();
      if (view === 'stats') await loadStats();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '记录阶段失败');
    }
  };

  const removeSubmission = async (record: SubmissionRecord): Promise<void> => {
    if (!appDialogs.confirm(`删除投稿「${record.manuscriptTitle || record.journalName}」？`)) return;
    try {
      await api.deleteSubmission(record.id);
      if (selected?.id === record.id) setSelected(null);
      await loadRecords();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '删除失败');
    }
  };

  const renameSeries = async (id: string, title: string): Promise<void> => {
    if (!title.trim()) return;
    try {
      await api.renameManuscript(id, title.trim());
      setSeriesRename(null);
      await loadLists();
      await loadRecords();
      if (selected?.manuscriptId === id) {
        const refreshed = await api.getSubmission(selected.id);
        setSelected(refreshed);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '重命名系列失败');
    }
  };

  const deleteSeries = async (id: string, count: number): Promise<void> => {
    const message =
      count > 0
        ? `删除这个系列会同时删除系列下的 ${count} 条投稿记录，确定吗？`
        : '删除这个空的稿件系列？';
    if (!appDialogs.confirm(message)) return;
    try {
      await api.deleteManuscript(id, count > 0);
      if (manuscriptFilter === id) setManuscriptFilter('');
      if (selected?.manuscriptId === id) setSelected(null);
      await loadLists();
      await loadRecords();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '删除系列失败');
    }
  };

  const filterSeries = (id: string): void => {
    setManuscriptFilter(id);
    setView('records');
    setSelected(null);
    setTab('all');
  };

  const ack = async (id: string): Promise<void> => {
    try {
      const updated = await api.ackSubmissionReminder(id);
      if (selected?.id === id) setSelected(updated);
      await loadRecords();
      await refreshDue();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '更新提醒失败');
    }
  };

  const snooze = async (id: string): Promise<void> => {
    try {
      const updated = await api.snoozeSubmissionReminder(id, 3);
      if (selected?.id === id) setSelected(updated);
      await loadRecords();
      await refreshDue();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '稍后提醒失败');
    }
  };

  const openQuickReminder = (record: SubmissionRecord): void => {
    setQuickReminderError('');
    setQuickReminder({
      id: record.id,
      title: record.manuscriptTitle || record.journalName,
      expectedOn: record.expectedOn,
      draft: reminderDraftFromRecord(record)
    });
  };

  const saveQuickReminder = async (): Promise<void> => {
    if (!quickReminder) return;
    const message = reminderDraftError(quickReminder.draft);
    if (message) {
      setQuickReminderError(message);
      return;
    }
    try {
      const updated = await api.updateSubmission(
        quickReminder.id,
        reminderDraftPatch(quickReminder.draft)
      );
      if (selected?.id === updated.id) setSelected(updated);
      setQuickReminder(null);
      setQuickReminderError('');
      await loadRecords();
      await refreshDue();
    } catch (cause) {
      setQuickReminderError(cause instanceof Error ? cause.message : '保存提醒失败');
    }
  };

  const levelOptions = useMemo(
    () => [...new Set([...LEVELS, ...journals.map((journal) => journal.level).filter(Boolean)])],
    [journals]
  );

  return (
    <section className="kr-submissions" aria-label="投稿台">
      <header className="kr-submissions__head">
        <div>
          <h2>投稿台</h2>
          <p>记录每一次投稿的去向，也记录等待的时间。</p>
        </div>
        <div className="kr-submissions__head-actions">
          <button type="button" className="kr-submissions__bell" onClick={() => setReminderOpen((open) => !open)}>
            提醒
            {due.length > 0 ? <b>{due.length}</b> : null}
          </button>
          <button type="button" className="kr-submissions__btn" onClick={openCreate}>
            ＋ 新建投稿
          </button>
        </div>
      </header>

      <div className="kr-submissions__tabs">
        <button
          type="button"
          className={view === 'records' ? 'is-active' : ''}
          onClick={() => {
            setView('records');
            setSelected(null);
          }}
        >
          记录
        </button>
        <button
          type="button"
          className={view === 'stats' ? 'is-active' : ''}
          onClick={() => {
            setView('stats');
            setSelected(null);
          }}
        >
          统计
        </button>
      </div>

      {error ? (
        <div className="kr-submissions__error" role="alert">
          {error}
          <button type="button" onClick={() => setError('')}>
            关闭
          </button>
        </div>
      ) : null}

      {reminderOpen ? (
        <aside className="kr-submissions__reminder-panel" aria-label="提醒">
          <div className="kr-submissions__reminder-head">
            <b>待检查</b>
            <button type="button" onClick={() => setReminderOpen(false)}>
              关闭
            </button>
          </div>
          {due.length === 0 ? <p className="kr-submissions__muted">今天没有需要检查的稿件。</p> : null}
          {due.map((record) => (
            <div className="kr-submissions__due" key={record.id}>
              <button type="button" className="kr-submissions__due-title" onClick={() => { setSelected(record); setView('records'); }}>
                {record.manuscriptTitle || record.journalName}
              </button>
              <span>
                {record.journalName} · {STATUS_LABELS[record.status]} · {record.reminderNextOn}
              </span>
              <div>
                <button type="button" onClick={() => void ack(record.id)}>
                  已检查
                </button>
                <button type="button" onClick={() => void snooze(record.id)}>
                  稍后 3 天
                </button>
              </div>
            </div>
          ))}
          <p className="kr-submissions__muted">应用关闭时不会推送系统通知；下次打开会补一次摘要。</p>
        </aside>
      ) : null}

      {selected ? (
        <SubmissionDetail
          record={selected}
          onBack={() => setSelected(null)}
          onEdit={() => openEdit(selected)}
          onDelete={() => void removeSubmission(selected)}
          onSelectSeries={(id) => {
            const row = records.find((entry) => entry.id === id);
            if (row) setSelected(row);
          }}
          onRenameSeries={() =>
            setSeriesRename({ id: selected.manuscriptId, title: selected.manuscriptTitle })
          }
          onFilterSeries={() => filterSeries(selected.manuscriptId)}
          onAddStage={() =>
            setStageForm({
              kind: 'reviews_received',
              occurredOn: today(),
              expectedOn: '',
              feedback: '',
              note: '',
              label: ''
            })
          }
          onEditStage={(stage) =>
            setStageForm({
              stageId: stage.id,
              kind: stage.kind,
              occurredOn: stage.occurredOn,
              expectedOn: stage.expectedOn,
              feedback: stage.feedback,
              note: stage.note,
              label: stage.label
            })
          }
          onAck={() => void ack(selected.id)}
          onSnooze={() => void snooze(selected.id)}
          onEditReminder={() => openQuickReminder(selected)}
          onOpenWriting={(writingId) => onOpenWriting?.(writingId)}
        />
      ) : view === 'stats' ? (
        <StatsPanel stats={stats} />
      ) : (
        <>
          {stats ? (
            <div className="kr-submissions__stats-cards kr-submissions__summary-cards">
              <Metric label="总投稿" value={stats.total} hint={`${stats.active} 篇进行中`} />
              <Metric label="待检查" value={stats.dueReminders} hint="应用打开时提醒" />
              <Metric label="已录用" value={stats.accepted} hint={`已决 ${stats.decided} 篇`} />
              <Metric
                label="录用率"
                value={stats.acceptanceRate === null ? '—' : `${stats.acceptanceRate}%`}
                hint={`${stats.accepted} / ${stats.decided} 已决`}
              />
              <Metric label="平均首次决定" value={stats.avgFirstDecisionDays ?? '—'} hint="天" />
            </div>
          ) : null}
          <div className="kr-submissions__toolbar">
            <input
              className="kr-submissions__search"
              value={query}
              placeholder="搜索稿件、期刊、反馈、备注、标签…"
              onChange={(event) => setQuery(event.target.value)}
            />
            <select
              value={manuscriptFilter}
              onChange={(event) => setManuscriptFilter(event.target.value)}
              aria-label="按稿件系列筛选"
            >
              <option value="">全部系列</option>
              {manuscripts.map((manuscript) => (
                <option key={manuscript.id} value={manuscript.id}>
                  {manuscript.title || '未命名稿件'}（{manuscript.submissionCount} 次投稿）
                </option>
              ))}
            </select>
            <button
              type="button"
              className="kr-submissions__btn"
              onClick={() => setSeriesOpen(true)}
            >
              管理系列
            </button>
            <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
              <option value="">全部状态</option>
              {Object.entries(STATUS_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            <select value={levelFilter} onChange={(event) => setLevelFilter(event.target.value)}>
              <option value="">全部级别</option>
              {levelOptions.map((level) => (
                <option key={level} value={level}>
                  {level}
                </option>
              ))}
            </select>
            <input
              className="kr-submissions__tag-filter"
              value={tagFilter}
              placeholder="标签"
              onChange={(event) => setTagFilter(event.target.value)}
            />
            <label className="kr-submissions__check">
              <input type="checkbox" checked={archived} onChange={(event) => setArchived(event.target.checked)} />
              归档
            </label>
          </div>
          <div className="kr-submissions__tabs kr-submissions__tabs--sub">
            {(
              [
                ['all', '全部'],
                ['active', '进行中'],
                ['due', '待检查'],
                ['done', '已结束']
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={tab === value ? 'is-active' : ''}
                onClick={() => setTab(value)}
              >
                {label}
              </button>
            ))}
            <span className="kr-submissions__count">{loading ? '加载中…' : `${records.length} 条`}</span>
          </div>
          <div className="kr-submissions__table" role="table">
            <div className="kr-submissions__thead" role="row">
              <span>稿件 / 期刊</span>
              <span>级别</span>
              <span>投稿</span>
              <span>当前阶段</span>
              <span>停留</span>
              <span>下次提醒</span>
              <span>状态</span>
              <span>提醒</span>
            </div>
            {records.map((record) => {
              const stages = record.stages;
              const latest = stages[stages.length - 1];
              const stay = latest ? daysFrom(latest.occurredOn) : daysFrom(record.submittedOn);
              return (
                <div
                  className="kr-submissions__row"
                  role="row"
                  key={record.id}
                  tabIndex={0}
                  onClick={() => setSelected(record)}
                  onKeyDown={(event) => {
                    if (event.target !== event.currentTarget) return;
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      setSelected(record);
                    }
                  }}
                >
                  <span className="kr-submissions__paper">
                    <b>{record.manuscriptTitle || '未命名稿件'}</b>
                    <small>{record.journalName}</small>
                  </span>
                  <span>
                    <i className="kr-submissions__level">{record.journalLevel || '未分级'}</i>
                  </span>
                  <span className="kr-submissions__date">{record.submittedOn}</span>
                  <span className="kr-submissions__stage">
                    {latest ? stageName(latest) : '已投稿'}
                    <small>
                      {latest?.expectedOn ? `预计 ${latest.expectedOn}` : `${record.stages.length} 个阶段`}
                    </small>
                  </span>
                  <span className="kr-submissions__date">{stay} 天</span>
                  <span className="kr-submissions__date">
                    {record.reminderEnabled ? record.reminderNextOn || '—' : '已关闭'}
                  </span>
                  <span className="kr-submissions__status-wrap">
                    <span className={`kr-submissions__status is-${statusClass(record.status)}`}>
                      {STATUS_LABELS[record.status]}
                    </span>
                  </span>
                  <button
                    type="button"
                    className={`kr-submissions__row-reminder${record.reminderEnabled ? ' is-on' : ''}`}
                    title={reminderSummary(record)}
                    aria-label={`设置检查提醒：${reminderSummary(record)}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      openQuickReminder(record);
                    }}
                  >
                    <IconBell />
                    提醒
                  </button>
                </div>
              );
            })}
            {!loading && records.length === 0 ? (
              <div className="kr-submissions__empty">
                <b>还没有投稿记录</b>
                <span>从「新建投稿」开始，先把最近一次投稿放进来。</span>
                <button type="button" className="kr-submissions__btn" onClick={openCreate}>
                  新建第一条
                </button>
              </div>
            ) : null}
          </div>
        </>
      )}

      {seriesRename ? (
        <SeriesRenameDialog
          initialTitle={seriesRename.title}
          onCancel={() => setSeriesRename(null)}
          onSubmit={(title) => void renameSeries(seriesRename.id, title)}
        />
      ) : null}

      {seriesOpen ? (
        <SeriesManager
          manuscripts={manuscripts}
          onClose={() => setSeriesOpen(false)}
          onRename={(id, title) => {
            setSeriesOpen(false);
            setSeriesRename({ id, title });
          }}
          onDelete={(id, count) => void deleteSeries(id, count)}
          onFilter={(id) => {
            filterSeries(id);
            setSeriesOpen(false);
          }}
          onOpenWriting={(writingId) => {
            setSeriesOpen(false);
            onOpenWriting?.(writingId);
          }}
        />
      ) : null}

      {form ? (
        <SubmissionForm
          form={form}
          manuscripts={manuscripts}
          writings={writings}
          journals={journals}
          onChange={setForm}
          onCancel={closeForm}
          onSubmit={() => void submitForm()}
        />
      ) : null}

      {stageForm && selected ? (
        <StageForm
          value={stageForm}
          onChange={setStageForm}
          onCancel={() => setStageForm(null)}
          onSubmit={() => void addStage()}
        />
      ) : null}

      {quickReminder ? (
        <ReminderQuickForm
          title={quickReminder.title}
          expectedOn={quickReminder.expectedOn}
          draft={quickReminder.draft}
          error={quickReminderError}
          onChange={(draft) => {
            setQuickReminderError('');
            setQuickReminder({ ...quickReminder, draft });
          }}
          onCancel={() => {
            setQuickReminder(null);
            setQuickReminderError('');
          }}
          onSubmit={() => void saveQuickReminder()}
        />
      ) : null}
    </section>
  );
}

function SeriesRenameDialog(props: {
  initialTitle: string;
  onCancel(): void;
  onSubmit(title: string): void;
}): JSX.Element {
  const [title, setTitle] = useState(props.initialTitle);
  return (
    <div className="kr-submissions__modal" role="dialog" aria-modal="true" aria-label="重命名稿件系列">
      <div className="kr-submissions__modal-card kr-submissions__modal-card--small">
        <header>
          <h3>重命名稿件系列</h3>
          <button type="button" onClick={props.onCancel}>
            关闭
          </button>
        </header>
        <label className="kr-submissions__field">
          <span>系列名称（稿件标题）</span>
          <input
            autoFocus
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') props.onCancel();
              if (event.key === 'Enter' && title.trim()) props.onSubmit(title);
            }}
          />
        </label>
        <p className="kr-submissions__muted">重命名会同步更新该系列下所有投稿的展示名称。</p>
        <footer>
          <button type="button" className="kr-submissions__btn" onClick={props.onCancel}>
            取消
          </button>
          <button
            type="button"
            className="kr-submissions__btn is-primary"
            disabled={!title.trim()}
            onClick={() => props.onSubmit(title)}
          >
            保存
          </button>
        </footer>
      </div>
    </div>
  );
}

function SeriesManager(props: {
  manuscripts: Array<{ id: string; title: string; submissionCount: number; writingId?: string }>;
  onClose(): void;
  onRename(id: string, title: string): void;
  onDelete(id: string, count: number): void;
  onFilter(id: string): void;
  onOpenWriting?(writingId: string): void;
}): JSX.Element {
  return (
    <div className="kr-submissions__modal" role="dialog" aria-modal="true" aria-label="管理稿件系列">
      <div className="kr-submissions__modal-card">
        <header>
          <h3>稿件系列</h3>
          <button type="button" onClick={props.onClose}>
            关闭
          </button>
        </header>
        <p className="kr-submissions__muted">
          系列代表同一篇稿件的多次投稿（例如改投其他期刊）。同一期刊的不同论文不算同一系列。
        </p>
        <div className="kr-submissions__series-list">
          {props.manuscripts.map((manuscript) => (
            <div className="kr-submissions__series-row" key={manuscript.id}>
              <div>
                <b>{manuscript.title || '未命名稿件'}</b>
                <small>{manuscript.submissionCount} 次投稿</small>
              </div>
              <button type="button" onClick={() => props.onFilter(manuscript.id)}>
                筛选
              </button>
              {manuscript.writingId ? (
                <button type="button" onClick={() => props.onOpenWriting?.(manuscript.writingId!)}>
                  写作稿
                </button>
              ) : null}
              <button type="button" onClick={() => props.onRename(manuscript.id, manuscript.title)}>
                重命名
              </button>
              <button
                type="button"
                onClick={() => props.onDelete(manuscript.id, manuscript.submissionCount)}
                title={
                  manuscript.submissionCount > 0
                    ? '删除系列并同时删除其下所有投稿记录'
                    : '删除空系列'
                }
              >
                删除
              </button>
            </div>
          ))}
          {props.manuscripts.length === 0 ? (
            <p className="kr-submissions__muted">还没有稿件系列；新建投稿时填写稿件标题即可。</p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function SubmissionDetail(props: {
  record: SubmissionRecord;
  onBack(): void;
  onEdit(): void;
  onDelete(): void;
  onSelectSeries(id: string): void;
  onRenameSeries(): void;
  onFilterSeries(): void;
  onAddStage(): void;
  onEditStage(stage: SubmissionRecord['stages'][number]): void;
  onAck(): void;
  onSnooze(): void;
  onEditReminder(): void;
  onOpenWriting?(writingId: string): void;
}): JSX.Element {
  const { record } = props;
  const reminderDue = isReminderDue(record);
  const stages = [...record.stages].sort((a, b) => {
    const byDate = a.occurredOn.localeCompare(b.occurredOn);
    return byDate !== 0 ? byDate : a.sortOrder - b.sortOrder;
  });
  return (
    <div className="kr-submissions__detail">
      <div className="kr-submissions__detail-head">
        <button type="button" className="kr-submissions__back" onClick={props.onBack}>
          ‹ 返回记录
        </button>
        <div>
          <h3>{record.manuscriptTitle || '未命名稿件'}</h3>
          <p>
            {record.journalName}
            {record.journalLevel ? ` · ${record.journalLevel}` : ''} · 投稿于 {record.submittedOn}
            {record.journalUrl ? (
              <>
                {' · '}
                <a href={record.journalUrl} target="_blank" rel="noreferrer">
                  期刊官网 ↗
                </a>
              </>
            ) : null}
          </p>
        </div>
        <div className="kr-submissions__detail-actions">
          <button type="button" className="kr-submissions__btn" onClick={props.onEdit}>
            编辑
          </button>
          <button type="button" className="kr-submissions__btn" onClick={props.onDelete}>
            删除
          </button>
        </div>
      </div>
      <div className="kr-submissions__detail-grid">
        <div className="kr-submissions__timeline">
          <div className="kr-submissions__timeline-head">
            <b>投稿轨迹</b>
            <span>{stages.length} 个阶段</span>
          </div>
          {stages.map((stage, index) => (
            <div className="kr-submissions__step" key={stage.id}>
              <span>{stage.occurredOn}</span>
              <i className={index === stages.length - 1 ? 'is-current' : ''} />
              <div>
                <b>{stageName(stage)}</b>
                <button
                  type="button"
                  className="kr-submissions__stage-edit"
                  onClick={() => props.onEditStage(stage)}
                >
                  编辑
                </button>
                {stage.expectedOn ? (
                  <small
                    className={
                      index === stages.length - 1 && stage.expectedOn < today() ? 'is-overdue' : undefined
                    }
                  >
                    预计完成 {stage.expectedOn}
                    {index === stages.length - 1 && stage.expectedOn < today() ? '（已逾期）' : ''}
                  </small>
                ) : null}
                {stage.feedback ? <p>{stage.feedback}</p> : null}
                {stage.note ? <small>{stage.note}</small> : null}
              </div>
            </div>
          ))}
          <button type="button" className="kr-submissions__add-stage" onClick={props.onAddStage}>
            ＋ 记录新阶段
          </button>
        </div>
        <aside className="kr-submissions__side">
          <div className="kr-submissions__card">
            <b>检查提醒</b>
            {record.reminderEnabled ? (
              <>
                <p>
                  {record.reminderMode === 'date'
                    ? `按当前阶段预计日期 · ${record.reminderTime}`
                    : `每 ${record.reminderIntervalDays} 天 · ${record.reminderTime}`}
                </p>
                <strong>{record.reminderNextOn || '未设置'}</strong>
                {record.reminderMode === 'date' && !record.expectedOn ? (
                  <p className="kr-submissions__muted">
                    当前阶段没填预计日期：在「投稿轨迹」里编辑当前阶段补上。
                  </p>
                ) : null}
                {reminderDue ? null : (
                  <p className="kr-submissions__muted">
                    还没到期：到期后才能「已检查 / 稍后 3 天」。
                  </p>
                )}
                <div className="kr-submissions__card-actions">
                  <button
                    type="button"
                    disabled={!reminderDue}
                    title={reminderDue ? undefined : '还没到下次提醒日期'}
                    onClick={props.onAck}
                  >
                    已检查
                  </button>
                  <button
                    type="button"
                    disabled={!reminderDue}
                    title={reminderDue ? undefined : '还没到下次提醒日期'}
                    onClick={props.onSnooze}
                  >
                    稍后 3 天
                  </button>
                  <button type="button" className="kr-submissions__card-edit" onClick={props.onEditReminder}>
                    设置提醒
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="kr-submissions__muted">已关闭提醒</p>
                <div className="kr-submissions__card-actions">
                  <button type="button" className="kr-submissions__card-edit" onClick={props.onEditReminder}>
                    开启提醒
                  </button>
                </div>
              </>
            )}
          </div>
          <div className="kr-submissions__card">
            <b>个人备注</b>
            <p>{record.notes || '暂无备注'}</p>
          </div>
          <div className="kr-submissions__card">
            <b>稿件系列</b>
            <p>{record.manuscriptTitle || '未命名稿件'}</p>
            <div className="kr-submissions__card-actions">
              <button type="button" onClick={props.onRenameSeries}>
                重命名系列
              </button>
              <button type="button" onClick={props.onFilterSeries}>
                只看此系列
              </button>
              {record.writingId ? (
                <button type="button" onClick={() => props.onOpenWriting?.(record.writingId!)}>
                  回到写作稿
                </button>
              ) : null}
            </div>
            {record.series.length === 0 ? (
              <p className="kr-submissions__muted">还没有同一稿件的其他投稿。</p>
            ) : (
              <ul>
                {record.series.map((item) => (
                  <li key={item.id}>
                    <button type="button" onClick={() => props.onSelectSeries(item.id)}>
                      {item.journalName} · {item.submittedOn} · {STATUS_LABELS[item.status]}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="kr-submissions__card">
            <b>标签</b>
            <p>{record.tags.length > 0 ? record.tags.join(' · ') : '暂无标签'}</p>
          </div>
        </aside>
      </div>
    </div>
  );
}

function StatsPanel({ stats }: { stats: SubmissionStats | null }): JSX.Element {
  if (!stats) return <p className="kr-submissions__muted">正在加载统计…</p>;
  const maxJournal = Math.max(1, ...stats.byJournal.map((row) => row.count));
  // 月度图用同一个刻度画「投稿」和「决定」两行，便于对比；空数组时给 1 避免除零。
  const maxMonthly = Math.max(
    1,
    ...stats.monthly.map((row) => Math.max(row.submitted, row.decided))
  );
  return (
    <div className="kr-submissions__stats">
      <div className="kr-submissions__stats-cards">
        <Metric label="总投稿" value={stats.total} hint={`${stats.active} 篇进行中`} />
        <Metric label="已决" value={stats.decided} hint={`录用 ${stats.accepted} · 拒稿 ${stats.rejected}`} />
        <Metric
          label="录用率"
          value={stats.acceptanceRate === null ? '—' : `${stats.acceptanceRate}%`}
          hint={`${stats.accepted} / ${stats.decided} 已决`}
        />
        <Metric
          label="平均首次决定"
          value={stats.avgFirstDecisionDays ?? '—'}
          hint="天 · 有阶段记录才计入"
        />
        <Metric
          label="待检查"
          value={stats.dueReminders}
          hint="应用打开时提醒"
        />
      </div>
      <div className="kr-submissions__chart-grid">
        <div className="kr-submissions__chart">
          <b>状态分布</b>
          {stats.byStatus.map((row) => (
            <div className="kr-submissions__bar-row" key={row.status}>
              <span>{STATUS_LABELS[row.status]}</span>
              <i>
                <b style={{ width: `${stats.total ? (row.count / stats.total) * 100 : 0}%` }} />
              </i>
              <em>{row.count}</em>
            </div>
          ))}
        </div>
        <div className="kr-submissions__chart">
          <b>级别分布</b>
          {stats.byLevel.map((row) => (
            <div className="kr-submissions__bar-row" key={row.level}>
              <span>{row.level}</span>
              <i>
                <b style={{ width: `${stats.total ? (row.count / stats.total) * 100 : 0}%` }} />
              </i>
              <em>
                {row.count} / {row.accepted}
              </em>
            </div>
          ))}
        </div>
        <div className="kr-submissions__chart kr-submissions__chart--wide">
          <b>各阶段平均停留</b>
          <div className="kr-submissions__stage-stats">
            {stats.byStage.map((row) => (
              <div key={row.kind}>
                <span>{row.label}</span>
                <strong>{row.avgDays === null ? '—' : `${row.avgDays} 天`}</strong>
                <small>{row.count} 段记录</small>
              </div>
            ))}
          </div>
        </div>
        <div className="kr-submissions__chart kr-submissions__chart--wide">
          <b>按期刊</b>
          <div className="kr-submissions__journal-stats">
            {stats.byJournal.map((row) => (
              <div key={row.journalId}>
                <span>
                  <b>{row.journalName}</b>
                  <small>
                    投稿 {row.count} · 录用 {row.accepted} · 最近 {row.lastSubmittedOn || '—'}
                  </small>
                </span>
                <i>
                  <b style={{ width: `${(row.count / maxJournal) * 100}%` }} />
                </i>
                <em>{row.avgDecisionDays === null ? '—' : `${row.avgDecisionDays} 天`}</em>
              </div>
            ))}
            {stats.byJournal.length === 0 ? <p className="kr-submissions__muted">还没有期刊数据。</p> : null}
          </div>
        </div>
        <div className="kr-submissions__chart kr-submissions__chart--wide">
          <b>月度投稿与决定</b>
          {stats.monthly.length === 0 ? (
            <p className="kr-submissions__muted">还没有可统计的月份。</p>
          ) : (
            stats.monthly.map((row) => (
              <div key={row.month}>
                <div className="kr-submissions__bar-row">
                  <span>{row.month}</span>
                  <i>
                    <b style={{ width: `${(row.submitted / maxMonthly) * 100}%` }} />
                  </i>
                  <em>{row.submitted} 投</em>
                </div>
                <div className="kr-submissions__bar-row">
                  <span />
                  <i>
                    <b
                      className="kr-submissions__bar-decided"
                      style={{ width: `${(row.decided / maxMonthly) * 100}%` }}
                    />
                  </i>
                  <em>{row.decided} 决</em>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

function Metric({ label, value, hint }: { label: string; value: string | number; hint: string }): JSX.Element {
  return (
    <div className="kr-submissions__metric">
      <small>{label}</small>
      <strong>{value}</strong>
      <span>{hint}</span>
    </div>
  );
}

function SubmissionForm(props: {
  form: FormState;
  manuscripts: Array<{ id: string; title: string; submissionCount: number; writingId?: string }>;
  writings: Array<{ id: string; title: string }>;
  journals: JournalRecord[];
  onChange(form: FormState): void;
  onCancel(): void;
  onSubmit(): void;
}): JSX.Element {
  const { form, onChange } = props;
  return (
    <div className="kr-submissions__modal" role="dialog" aria-modal="true" aria-label="编辑投稿">
      <div className="kr-submissions__modal-card">
        <header>
          <h3>{form.id ? '编辑投稿' : '新建投稿'}</h3>
          <button type="button" onClick={props.onCancel}>
            关闭
          </button>
        </header>
        <div className="kr-submissions__form-grid">
          <label className="kr-submissions__field kr-submissions__field--wide">
            <span>关联写作稿</span>
            <select
              value={form.writingId}
              onChange={(event) => {
                const writingId = event.target.value;
                const writing = props.writings.find((item) => item.id === writingId);
                onChange({
                  ...form,
                  writingId,
                  ...(writing && !form.manuscriptId ? { manuscriptTitle: writing.title } : {})
                });
              }}
            >
              <option value="">不关联写作稿</option>
              {props.writings.map((writing) => (
                <option key={writing.id} value={writing.id}>
                  {writing.title || '未命名稿件'}
                </option>
              ))}
            </select>
            <small>关联后，可在写作台的「投稿」入口看到投稿状态，也可从投稿详情回到该写作稿。</small>
          </label>
          <label className="kr-submissions__field kr-submissions__field--wide">
            <span>稿件系列</span>
            <select
              value={form.manuscriptId}
              onChange={(event) => {
                const id = event.target.value;
                const manuscript = props.manuscripts.find((item) => item.id === id);
                onChange({
                  ...form,
                  manuscriptId: id,
                  manuscriptTitle: manuscript?.title ?? form.manuscriptTitle,
                  writingId: manuscript?.writingId || form.writingId
                });
              }}
            >
              <option value="">新建稿件系列</option>
              {props.manuscripts.map((manuscript) => (
                <option key={manuscript.id} value={manuscript.id}>
                  {manuscript.title || '未命名稿件'}（{manuscript.submissionCount} 次投稿）
                </option>
              ))}
            </select>
            <small>选择已有系列，表示这是同一篇稿件的另一次投稿；选择“新建”则新开系列。</small>
          </label>
          <label className="kr-submissions__field kr-submissions__field--wide">
            <span>稿件标题</span>
            <input
              value={form.manuscriptTitle}
              onChange={(event) => onChange({ ...form, manuscriptTitle: event.target.value })}
            />
          </label>
          <label className="kr-submissions__field">
            <span>期刊名称</span>
            <input
              value={form.journalName}
              list="kr-submission-journals"
              onChange={(event) => onChange({ ...form, journalName: event.target.value })}
            />
            <datalist id="kr-submission-journals">
              {props.journals.map((journal) => (
                <option key={journal.id} value={journal.name} />
              ))}
            </datalist>
          </label>
          <label className="kr-submissions__field">
            <span>级别</span>
            <input
              value={form.journalLevel}
              list="kr-submission-levels"
              onChange={(event) => onChange({ ...form, journalLevel: event.target.value })}
            />
            <datalist id="kr-submission-levels">
              {LEVELS.map((level) => (
                <option key={level} value={level} />
              ))}
            </datalist>
          </label>
          <label className="kr-submissions__field kr-submissions__field--wide">
            <span>官方网址</span>
            <input
              value={form.journalUrl}
              placeholder="https://…"
              onChange={(event) => onChange({ ...form, journalUrl: event.target.value })}
            />
          </label>
          <label className="kr-submissions__field">
            <span>投稿日期</span>
            <input
              type="date"
              value={form.submittedOn}
              onChange={(event) => onChange({ ...form, submittedOn: event.target.value })}
            />
          </label>
          <label className="kr-submissions__field">
            <span>当前阶段预计完成</span>
            <input
              type="date"
              value={form.expectedOn}
              onChange={(event) => onChange({ ...form, expectedOn: event.target.value })}
            />
            <small>预计日期属于阶段：新建时填的是「已投稿」阶段；编辑时改的是当前（最新）阶段。</small>
          </label>
          <label className="kr-submissions__field">
            <span>状态</span>
            <select
              value={form.status}
              onChange={(event) => onChange({ ...form, status: event.target.value as SubmissionStatus })}
            >
              {Object.entries(STATUS_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="kr-submissions__field">
            <span>标签（逗号分隔）</span>
            <input value={form.tags} onChange={(event) => onChange({ ...form, tags: event.target.value })} />
          </label>
          <label className="kr-submissions__field kr-submissions__field--wide">
            <span>个人备注</span>
            <textarea
              rows={3}
              value={form.notes}
              onChange={(event) => onChange({ ...form, notes: event.target.value })}
            />
          </label>
          <label className="kr-submissions__field">
            <span>提醒方式</span>
            <select
              value={form.reminderMode}
              onChange={(event) =>
                onChange({ ...form, reminderMode: event.target.value as 'interval' | 'date' })
              }
            >
              <option value="interval">按间隔重复</option>
              <option value="date">按当前阶段预计日期</option>
            </select>
          </label>
          {form.reminderMode === 'interval' ? (
            <label className="kr-submissions__field">
              <span>间隔（天）</span>
              <input
                type="number"
                min={1}
                max={365}
                value={form.reminderIntervalDays}
                onChange={(event) => onChange({ ...form, reminderIntervalDays: event.target.value })}
              />
            </label>
          ) : (
            <p className="kr-submissions__field kr-submissions__field--wide kr-submissions__muted">
              按「当前阶段」的预计完成日期提醒：在阶段里填预计日期，到该日期会进「待检查」。
            </p>
          )}
          <label className="kr-submissions__field">
            <span>提醒时间</span>
            <input
              type="time"
              value={form.reminderTime}
              onChange={(event) => onChange({ ...form, reminderTime: event.target.value })}
            />
          </label>
          <label className="kr-submissions__check kr-submissions__field--wide">
            <input
              type="checkbox"
              checked={form.reminderEnabled}
              onChange={(event) => onChange({ ...form, reminderEnabled: event.target.checked })}
            />
            启用提醒
          </label>
        </div>
        <footer>
          <button type="button" className="kr-submissions__btn" onClick={props.onCancel}>
            取消
          </button>
          <button type="button" className="kr-submissions__btn is-primary" onClick={props.onSubmit}>
            保存
          </button>
        </footer>
      </div>
    </div>
  );
}

function StageForm(props: {
  value: CreateSubmissionStageInput;
  onChange(value: CreateSubmissionStageInput): void;
  onCancel(): void;
  onSubmit(): void;
}): JSX.Element {
  const { value, onChange } = props;
  return (
    <div className="kr-submissions__modal" role="dialog" aria-modal="true" aria-label="记录阶段">
      <div className="kr-submissions__modal-card kr-submissions__modal-card--small">
        <header>
          <h3>{'stageId' in value ? '编辑阶段' : '记录新阶段'}</h3>
          <button type="button" onClick={props.onCancel}>
            关闭
          </button>
        </header>
        <div className="kr-submissions__form-grid">
          <label className="kr-submissions__field">
            <span>阶段</span>
            <select
              value={value.kind}
              onChange={(event) => onChange({ ...value, kind: event.target.value as SubmissionStageKind })}
            >
              {Object.entries(STAGE_LABELS).map(([kind, label]) => (
                <option key={kind} value={kind}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="kr-submissions__field">
            <span>日期</span>
            <input
              type="date"
              value={value.occurredOn}
              onChange={(event) => onChange({ ...value, occurredOn: event.target.value })}
            />
          </label>
          <label className="kr-submissions__field">
            <span>预计完成日期（可选）</span>
            <input
              type="date"
              value={value.expectedOn ?? ''}
              onChange={(event) => onChange({ ...value, expectedOn: event.target.value })}
            />
          </label>
          <label className="kr-submissions__field kr-submissions__field--wide">
            <span>阶段标题（可选）</span>
            <input
              value={value.label ?? ''}
              placeholder="例如：第二轮外审"
              onChange={(event) => onChange({ ...value, label: event.target.value })}
            />
          </label>
          <label className="kr-submissions__field kr-submissions__field--wide">
            <span>反馈意见</span>
            <textarea
              rows={4}
              value={value.feedback ?? ''}
              onChange={(event) => onChange({ ...value, feedback: event.target.value })}
            />
          </label>
          <label className="kr-submissions__field kr-submissions__field--wide">
            <span>阶段备注</span>
            <textarea
              rows={2}
              value={value.note ?? ''}
              onChange={(event) => onChange({ ...value, note: event.target.value })}
            />
          </label>
        </div>
        <footer>
          <button type="button" className="kr-submissions__btn" onClick={props.onCancel}>
            取消
          </button>
          <button type="button" className="kr-submissions__btn is-primary" onClick={props.onSubmit}>
            保存阶段
          </button>
        </footer>
      </div>
    </div>
  );
}

function ReminderQuickForm(props: {
  title: string;
  expectedOn: string;
  draft: ReminderDraft;
  error: string;
  onChange(draft: ReminderDraft): void;
  onCancel(): void;
  onSubmit(): void;
}): JSX.Element {
  const { draft, onChange } = props;
  const dateMode = draft.mode === 'date';
  return (
    <div className="kr-submissions__modal" role="dialog" aria-modal="true" aria-label="设置检查提醒">
      <div className="kr-submissions__modal-card kr-submissions__modal-card--small">
        <header>
          <h3>设置检查提醒</h3>
          <button type="button" onClick={props.onCancel}>
            关闭
          </button>
        </header>
        <p className="kr-submissions__muted">{props.title}</p>
        <label className="kr-submissions__check">
          <input
            type="checkbox"
            checked={draft.enabled}
            onChange={(event) => onChange({ ...draft, enabled: event.target.checked })}
          />
          启用提醒
        </label>
        <div className="kr-submissions__form-grid">
          <label className="kr-submissions__field">
            <span>提醒方式</span>
            <select
              value={draft.mode}
              disabled={!draft.enabled}
              onChange={(event) =>
                onChange({ ...draft, mode: event.target.value as ReminderDraft['mode'] })
              }
            >
              <option value="interval">按间隔重复</option>
              <option value="date">按当前阶段预计日期</option>
            </select>
          </label>
          {dateMode ? (
            <p className="kr-submissions__field kr-submissions__muted">
              {props.expectedOn
                ? `当前阶段预计 ${props.expectedOn}，到这一天会进入「待检查」。`
                : '当前阶段没有预计日期：先在「投稿轨迹」里编辑当前阶段补上，否则不会触发提醒。'}
            </p>
          ) : (
            <label className="kr-submissions__field">
              <span>间隔（天）</span>
              <input
                type="number"
                min={1}
                max={365}
                value={draft.intervalDays}
                disabled={!draft.enabled}
                onChange={(event) => onChange({ ...draft, intervalDays: event.target.value })}
              />
            </label>
          )}
          <label className="kr-submissions__field">
            <span>提醒时间</span>
            <input
              type="time"
              value={draft.time}
              disabled={!draft.enabled}
              onChange={(event) => onChange({ ...draft, time: event.target.value })}
            />
          </label>
          {dateMode ? null : (
            <div className="kr-submissions__field">
              <span>下次提醒</span>
              <span className="kr-submissions__field-inline">
                <input
                  type="date"
                  aria-label="下次提醒日期"
                  value={draft.nextOn}
                  disabled={!draft.enabled}
                  onChange={(event) => onChange({ ...draft, nextOn: event.target.value })}
                />
                <button
                  type="button"
                  className="kr-submissions__btn"
                  disabled={!draft.enabled}
                  title="按今天 + 间隔重算下次提醒日期"
                  onClick={() => onChange({ ...draft, nextOn: nextIntervalDate(draft.intervalDays) })}
                >
                  按今天
                </button>
              </span>
              {draft.enabled && draft.nextOn && draft.nextOn < today() ? (
                <small className="kr-submissions__hint-warn">
                  该日期已过：保存后会立即进入「待检查」
                </small>
              ) : null}
            </div>
          )}
        </div>
        {props.error ? (
          <p className="kr-submissions__modal-error" role="alert">
            {props.error}
          </p>
        ) : null}
        <footer>
          <button type="button" className="kr-submissions__btn" onClick={props.onCancel}>
            取消
          </button>
          <button type="button" className="kr-submissions__btn is-primary" onClick={props.onSubmit}>
            保存提醒
          </button>
        </footer>
      </div>
    </div>
  );
}
