/**
 * 投稿台「快捷提醒」纯函数回归：预填、校验、PATCH 载荷与一句话摘要。
 *
 * 这些口径决定列表行和详情卡片保存后是否真的按预期提醒，
 * 尤其是「按日期提醒」必须省略 reminderNextOn、交给服务端按阶段日期派生。
 */
import { describe, expect, it } from 'vitest';
import type { SubmissionRecord } from '@studianda/shared';
import {
  isReminderDue,
  nextIntervalDate,
  reminderDraftError,
  reminderDraftFromRecord,
  reminderDraftPatch,
  reminderSummary
} from '../src/submission-reminder.js';

function record(overrides: Partial<SubmissionRecord> = {}): SubmissionRecord {
  return {
    id: 's1',
    manuscriptTitle: '测试稿件',
    reminderEnabled: true,
    reminderMode: 'interval',
    reminderIntervalDays: 14,
    reminderTime: '09:00',
    reminderNextOn: '2026-12-21',
    expectedOn: '',
    submittedOn: '2026-12-07',
    ...overrides
  } as unknown as SubmissionRecord;
}

describe('reminderDraftFromRecord', () => {
  it('prefills the stored next reminder date', () => {
    const draft = reminderDraftFromRecord(record());
    expect(draft).toEqual({
      enabled: true,
      mode: 'interval',
      intervalDays: '14',
      time: '09:00',
      nextOn: '2026-12-21'
    });
  });

  it('derives a next date from submittedOn when the record has none', () => {
    const draft = reminderDraftFromRecord(record({ reminderNextOn: '' }));
    expect(draft.nextOn).toBe('2026-12-21');
  });

  it('uses the stage expected date for date mode', () => {
    const draft = reminderDraftFromRecord(
      record({ reminderMode: 'date', reminderNextOn: '', expectedOn: '2027-01-05' })
    );
    expect(draft.nextOn).toBe('2027-01-05');
  });
});

describe('reminderDraftError', () => {
  it('accepts a valid interval draft', () => {
    expect(reminderDraftError(reminderDraftFromRecord(record()))).toBe('');
  });

  it('rejects out-of-range intervals', () => {
    const base = reminderDraftFromRecord(record());
    expect(reminderDraftError({ ...base, intervalDays: '0' })).toContain('1–365');
    expect(reminderDraftError({ ...base, intervalDays: '366' })).toContain('1–365');
    expect(reminderDraftError({ ...base, intervalDays: '7.5' })).toContain('1–365');
  });

  it('requires a next date in interval mode', () => {
    const base = reminderDraftFromRecord(record());
    expect(reminderDraftError({ ...base, nextOn: '' })).toBe('请填写下次提醒日期');
  });

  it('rejects a malformed reminder time', () => {
    const base = reminderDraftFromRecord(record());
    expect(reminderDraftError({ ...base, time: '9:00' })).toContain('HH:mm');
  });

  it('ignores interval and date checks in date mode', () => {
    const base = reminderDraftFromRecord(record({ reminderMode: 'date' }));
    expect(reminderDraftError({ ...base, intervalDays: '', nextOn: '' })).toBe('');
  });

  it('allows saving a disabled reminder without validating fields', () => {
    const base = reminderDraftFromRecord(record());
    expect(reminderDraftError({ ...base, enabled: false, time: '', intervalDays: '' })).toBe('');
  });
});

describe('reminderDraftPatch', () => {
  it('sends the explicit next date for interval mode', () => {
    const patch = reminderDraftPatch(reminderDraftFromRecord(record()));
    expect(patch).toEqual({
      reminderEnabled: true,
      reminderMode: 'interval',
      reminderIntervalDays: 14,
      reminderTime: '09:00',
      reminderNextOn: '2026-12-21'
    });
  });

  it('omits reminderNextOn in date mode so the server derives it from the stage', () => {
    const patch = reminderDraftPatch(
      reminderDraftFromRecord(record({ reminderMode: 'date', expectedOn: '2027-01-05' }))
    );
    expect(patch.reminderMode).toBe('date');
    expect('reminderNextOn' in patch).toBe(false);
  });

  it('still persists the rule values when the reminder is disabled', () => {
    const base = reminderDraftFromRecord(record());
    const patch = reminderDraftPatch({ ...base, enabled: false, intervalDays: '30' });
    expect(patch.reminderEnabled).toBe(false);
    expect(patch.reminderIntervalDays).toBe(30);
  });

  it('clamps an out-of-range interval defensively', () => {
    const base = reminderDraftFromRecord(record());
    expect(reminderDraftPatch({ ...base, intervalDays: '999' }).reminderIntervalDays).toBe(365);
    expect(reminderDraftPatch({ ...base, intervalDays: '0' }).reminderIntervalDays).toBe(14);
  });
});

describe('nextIntervalDate', () => {
  it('adds days across month boundaries', () => {
    expect(nextIntervalDate(7, '2026-12-28')).toBe('2027-01-04');
  });

  it('falls back to 14 days for a bad interval', () => {
    expect(nextIntervalDate('', '2026-12-07')).toBe('2026-12-21');
    expect(nextIntervalDate('abc', '2026-12-07')).toBe('2026-12-21');
  });
});

describe('reminderSummary', () => {
  it('describes an enabled interval reminder', () => {
    expect(reminderSummary(record())).toBe('每 14 天 · 09:00 · 下次 2026-12-21');
  });

  it('describes a date-mode reminder', () => {
    expect(reminderSummary(record({ reminderMode: 'date', reminderNextOn: '2027-01-05' }))).toBe(
      '按阶段预计日期 · 09:00 · 下次 2027-01-05'
    );
  });

  it('marks a disabled reminder', () => {
    expect(reminderSummary(record({ reminderEnabled: false }))).toBe('检查提醒已关闭');
  });
});
describe('isReminderDue', () => {
  const today = '2026-12-07';

  it('is due when the next date is today or earlier', () => {
    expect(isReminderDue(record({ reminderNextOn: today }), today)).toBe(true);
    expect(isReminderDue(record({ reminderNextOn: '2026-12-01' }), today)).toBe(true);
  });

  it('is not due before the next date', () => {
    expect(isReminderDue(record({ reminderNextOn: '2026-12-10' }), today)).toBe(false);
  });

  it('is not due when the reminder is disabled or has no next date', () => {
    expect(isReminderDue(record({ reminderEnabled: false }), today)).toBe(false);
    expect(isReminderDue(record({ reminderNextOn: '' }), today)).toBe(false);
  });

  it('is not due after acknowledging today', () => {
    expect(
      isReminderDue(record({ reminderNextOn: '2026-12-01', reminderLastNotifiedOn: today }), today)
    ).toBe(false);
  });

  it('is not due while snoozed into the future', () => {
    expect(
      isReminderDue(
        record({ reminderNextOn: '2026-12-01', reminderSnoozedUntil: '2026-12-10' }),
        today
      )
    ).toBe(false);
    expect(
      isReminderDue(
        record({ reminderNextOn: '2026-12-01', reminderSnoozedUntil: '2026-12-06' }),
        today
      )
    ).toBe(true);
  });

  it('never fires for terminal submissions', () => {
    for (const status of ['accepted', 'rejected', 'withdrawn', 'published'] as const) {
      expect(isReminderDue(record({ reminderNextOn: '2026-12-01', status }), today)).toBe(false);
    }
  });
});

