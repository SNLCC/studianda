/**
 * 投稿台提醒的纯函数：把「快捷提醒」草稿与投稿记录互转，并做保存前校验。
 *
 * 列表行和详情卡片共用同一个对话框，这里集中放预填、校验和 PATCH 载荷，
 * 避免两处入口对「按日期提醒」派生日期的口径不一致。
 */
import type { SubmissionRecord, SubmissionReminderMode, UpdateSubmissionInput } from '@studianda/shared';

export interface ReminderDraft {
  enabled: boolean;
  mode: SubmissionReminderMode;
  intervalDays: string;
  time: string;
  nextOn: string;
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

function todayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
}

/** 从投稿记录预填草稿：下次提醒优先用记录里的日期，没有就按投稿日期 + 间隔推一个。 */
export function reminderDraftFromRecord(record: SubmissionRecord): ReminderDraft {
  const intervalDays = record.reminderIntervalDays > 0 ? record.reminderIntervalDays : 14;
  return {
    enabled: record.reminderEnabled,
    mode: record.reminderMode,
    intervalDays: String(intervalDays),
    time: record.reminderTime || '09:00',
    nextOn:
      record.reminderNextOn ||
      (record.reminderMode === 'date' ? record.expectedOn : addDays(record.submittedOn, intervalDays))
  };
}

/** 按「今天 + 间隔」算出下一次检查日期，供对话框里的「按今天重算」使用。 */
export function nextIntervalDate(intervalDays: string | number, from = todayIso()): string {
  const days = Math.trunc(Number(intervalDays));
  return addDays(from, Number.isFinite(days) && days > 0 ? days : 14);
}

export function addDays(date: string, days: number): string {
  const start = Date.parse(`${date}T00:00:00`);
  if (!Number.isFinite(start)) return date;
  const next = new Date(start + days * 86_400_000);
  return `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-${String(
    next.getDate()
  ).padStart(2, '0')}`;
}

/** 保存前校验；返回空串表示可以保存。 */
export function reminderDraftError(draft: ReminderDraft): string {
  if (!draft.enabled) return '';
  if (!TIME_PATTERN.test(draft.time)) return '提醒时间格式应为 HH:mm';
  if (draft.mode === 'date') return '';
  const days = Number(draft.intervalDays);
  if (!Number.isInteger(days) || days < 1 || days > 365) return '提醒间隔需要在 1–365 天之间';
  if (!DATE_PATTERN.test(draft.nextOn)) return '请填写下次提醒日期';
  return '';
}

/**
 * 生成 PATCH 载荷。
 *
 * 按日期提醒时不传 reminderNextOn：服务端会按当前阶段的预计日期派生，
 * 否则会把阶段日期改掉后留下的旧日期固定下来。
 */
export function reminderDraftPatch(draft: ReminderDraft): UpdateSubmissionInput {
  const days = Math.min(365, Math.max(1, Math.trunc(Number(draft.intervalDays)) || 14));
  const patch: UpdateSubmissionInput = {
    reminderEnabled: draft.enabled,
    reminderMode: draft.mode,
    reminderIntervalDays: days,
    reminderTime: TIME_PATTERN.test(draft.time) ? draft.time : '09:00'
  };
  if (draft.mode === 'interval') patch.reminderNextOn = draft.nextOn;
  return patch;
}

/**
 * 是否「现在该检查了」——与核心 listDueSubmissions 的 SQL 条件保持一致：
 * 提醒开着、有下次日期且不晚于今天、没在稍后提醒期内、今天还没点过已检查、
 * 且稿件已结束状态不再提醒。
 *
 * UI 用它决定「已检查 / 稍后 3 天」是否可点：还没到期时这两个动作既无意义又容易误触。
 */
export function isReminderDue(record: SubmissionRecord, today = todayIso()): boolean {
  if (!record.reminderEnabled) return false;
  if (!record.reminderNextOn || record.reminderNextOn > today) return false;
  if (record.reminderSnoozedUntil && record.reminderSnoozedUntil > today) return false;
  if (record.reminderLastNotifiedOn === today) return false;
  return !TERMINAL_SUBMISSION_STATUS.has(record.status);
}

const TERMINAL_SUBMISSION_STATUS = new Set(['accepted', 'rejected', 'withdrawn', 'published']);

/** 列表行、提示文案共用的一句话摘要。 */
export function reminderSummary(record: SubmissionRecord): string {
  if (!record.reminderEnabled) return '检查提醒已关闭';
  const rule =
    record.reminderMode === 'date' ? '按阶段预计日期' : `每 ${record.reminderIntervalDays} 天`;
  return `${rule} · ${record.reminderTime || '09:00'} · 下次 ${record.reminderNextOn || '未设置'}`;
}
