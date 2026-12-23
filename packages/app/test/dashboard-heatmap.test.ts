/**
 * 工作台热力图纯函数回归网：色阶分档、周一起始的日期补齐、月份刻度。
 *
 * 这些口径直接决定用户看到的「今天/连续」与色块深浅，用 node 环境跑，不渲染组件。
 */
import { describe, expect, it } from 'vitest';
import type { DailyStudyBucket } from '@studianda/shared';
import {
  addDays,
  buildHeatmapWeeks,
  buildMonthLabels,
  levelForSeconds,
  mondayOf,
  weekdayLabel
} from '../src/DashboardHeatmap.js';

function bucket(
  day: string,
  seconds: number,
  counts: Partial<DailyStudyBucket['counts']> = {}
): DailyStudyBucket {
  return {
    day,
    seconds,
    counts: { annotation: 0, note: 0, bookmark: 0, chat: 0, ...counts }
  };
}

describe('levelForSeconds', () => {
  it('maps minutes to the five design levels (0 / 1–9 / 10–29 / 30–59 / ≥60)', () => {
    expect(levelForSeconds(0)).toBe(0);
    expect(levelForSeconds(59)).toBe(0);
    expect(levelForSeconds(60)).toBe(1);
    expect(levelForSeconds(599)).toBe(1);
    expect(levelForSeconds(600)).toBe(2);
    expect(levelForSeconds(1_799)).toBe(2);
    expect(levelForSeconds(1_800)).toBe(3);
    expect(levelForSeconds(3_599)).toBe(3);
    expect(levelForSeconds(3_600)).toBe(4);
    expect(levelForSeconds(99_999)).toBe(4);
  });

  it('treats negative and non-finite input as zero minutes', () => {
    expect(levelForSeconds(-1)).toBe(0);
    expect(levelForSeconds(Number.NaN)).toBe(0);
    expect(levelForSeconds(Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe('local-day helpers', () => {
  it('treats Monday as the first day of the week', () => {
    expect(mondayOf('2026-12-07')).toBe('2026-12-07');
    expect(mondayOf('2026-12-09')).toBe('2026-12-07');
    expect(mondayOf('2026-12-06')).toBe('2026-11-30');
  });

  it('adds days across month and year boundaries', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-01-01', -1)).toBe('2026-12-31');
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
    expect(addDays('2026-11-30', 7)).toBe('2026-12-07');
  });

  it('formats weekday labels with Sunday first', () => {
    expect(weekdayLabel('2026-12-06')).toBe('周日');
    expect(weekdayLabel('2026-12-07')).toBe('周一');
    expect(weekdayLabel('2026-12-12')).toBe('周六');
  });
});

describe('buildHeatmapWeeks padding', () => {
  it('starts on Monday and ends with the Sunday of the current week (53 weeks)', () => {
    const weeks = buildHeatmapWeeks('2026-12-06', [], 53);
    expect(weeks).toHaveLength(53);
    expect(weeks.every((week) => week.length === 7)).toBe(true);
    // 2026-12-06 是周日：本周一 11-30，向前 52 周 = 2025-12-01。
    expect(weeks[0]?.[0]?.day).toBe('2025-12-01');
    expect(weeks[52]?.[0]?.day).toBe('2026-11-30');
    expect(weeks[52]?.[6]?.day).toBe('2026-12-06');
  });

  it('marks exactly one today cell and every later day as future', () => {
    const weeks = buildHeatmapWeeks('2026-12-09', [], 53);
    const all = weeks.flat();
    expect(all.filter((cell) => cell.isToday)).toHaveLength(1);
    expect(weeks[52]?.map((cell) => cell.day)).toEqual([
      '2026-12-07',
      '2026-12-08',
      '2026-12-09',
      '2026-12-10',
      '2026-12-11',
      '2026-12-12',
      '2026-12-13'
    ]);
    const lastWeek = weeks[52] ?? [];
    expect(lastWeek[2]?.isToday).toBe(true);
    expect(lastWeek.slice(0, 3).every((cell) => !cell.isFuture)).toBe(true);
    expect(lastWeek.slice(3).every((cell) => cell.isFuture)).toBe(true);
    expect(all.filter((cell) => cell.isFuture).every((cell) => cell.day > '2026-12-09')).toBe(true);
  });

  it('supports the narrow 26-week layout (near half a year)', () => {
    const weeks = buildHeatmapWeeks('2026-12-09', [], 26);
    expect(weeks).toHaveLength(26);
    expect(weeks[0]?.[0]?.day).toBe('2026-06-15');
    expect(weeks[25]?.[6]?.day).toBe('2026-12-13');
  });
});

describe('buildHeatmapWeeks data mapping', () => {
  const daily: DailyStudyBucket[] = [
    bucket('2026-12-09', 42 * 60, { annotation: 2, note: 1 }),
    bucket('2026-11-30', 5 * 60, { bookmark: 1 })
  ];
  const weeks = buildHeatmapWeeks('2026-12-09', daily, 53);
  const byDay = new Map(weeks.flat().map((cell) => [cell.day, cell]));

  it('fills sparse days with zero minutes and zero counts', () => {
    expect(byDay.get('2026-12-08')).toMatchObject({
      seconds: 0,
      level: 0,
      hasData: false
    });
    expect(byDay.get('2026-12-08')?.counts).toEqual({
      annotation: 0,
      note: 0,
      bookmark: 0,
      chat: 0
    });
  });

  it('keeps seconds, counts and level from the Core buckets', () => {
    expect(byDay.get('2026-12-09')).toMatchObject({
      seconds: 2_520,
      level: 3,
      isToday: true,
      hasData: true
    });
    expect(byDay.get('2026-12-09')?.counts).toEqual({
      annotation: 2,
      note: 1,
      bookmark: 0,
      chat: 0
    });
    expect(byDay.get('2026-11-30')).toMatchObject({ seconds: 300, level: 1, hasData: true });
  });

  it('counts action-only days as data even with zero reading seconds', () => {
    const actionOnly = buildHeatmapWeeks(
      '2026-12-09',
      [bucket('2026-12-09', 0, { annotation: 1 })],
      53
    );
    const cell = actionOnly.flat().find((item) => item.day === '2026-12-09');
    expect(cell?.seconds).toBe(0);
    expect(cell?.level).toBe(0);
    expect(cell?.hasData).toBe(true);
  });
});

describe('buildMonthLabels', () => {
  const weeks = buildHeatmapWeeks('2026-12-06', [], 53);
  const labels = buildMonthLabels(weeks);

  it('starts with the range month, including the year', () => {
    const monday = weeks[0]?.[0]?.day ?? '';
    expect(labels[0]?.index).toBe(0);
    expect(labels[0]?.align).toBe('start');
    expect(labels[0]?.label).toBe(`${monday.slice(0, 4)}.${Number(monday.slice(5, 7))}`);
  });

  it('marks a new month on the week containing its 1st', () => {
    for (const label of labels) {
      if (label.index === 0 || label.align === 'end') continue;
      const week = weeks[label.index] ?? [];
      expect(week.some((cell) => cell.day.endsWith('-01'))).toBe(true);
    }
    for (let index = 1; index < labels.length; index += 1) {
      expect(labels[index]!.index).toBeGreaterThan(labels[index - 1]!.index);
    }
  });

  it('anchors the current month at the right edge so December is not read as November', () => {
    const last = labels.at(-1);
    expect(last?.index).toBe(weeks.length - 1);
    expect(last?.align).toBe('end');
    const endMonth = Number(weeks.at(-1)?.at(-1)?.day.slice(5, 7));
    expect(last?.label).toBe(`${endMonth}月`);
  });

  it('keeps a readable gap before the end label', () => {
    for (let index = 1; index < labels.length; index += 1) {
      expect(labels[index]!.index - labels[index - 1]!.index).toBeGreaterThanOrEqual(3);
    }
    const beforeEnd = labels.at(-2);
    const last = labels.at(-1);
    if (beforeEnd && last) expect(last.index - beforeEnd.index).toBeGreaterThanOrEqual(4);
  });

  it('shortens or drops the start label when the next month is too close', () => {
    // 2026-12-21 的首周是 2025-12-22：2026.1 落在下一列，不能再并排画 2025.12。
    const oneColumnApart = buildMonthLabels(buildHeatmapWeeks('2026-12-21', [], 53));
    expect(oneColumnApart[0]).toMatchObject({ index: 1, label: '2026.1', align: 'start' });
    expect(oneColumnApart.some((label) => label.index === 0)).toBe(false);

    const twoColumnsApart = buildMonthLabels(buildHeatmapWeeks('2026-12-15', [], 53));
    expect(twoColumnsApart[0]).toMatchObject({ index: 2, label: '2026.1', align: 'start' });

    // 留出 3 列时仍可放短标签；再宽才放得下带年份的起始标签。
    const threeColumnsApart = buildMonthLabels(buildHeatmapWeeks('2026-12-07', [], 53));
    expect(threeColumnsApart.slice(0, 2)).toMatchObject([
      { index: 0, label: '12月', align: 'start' },
      { index: 3, label: '2026.1', align: 'start' }
    ]);
    expect(labels[0]).toMatchObject({ index: 0, label: '2025.12', align: 'start' });
  });

  it('drops a wide year label that would collide with the right-aligned end month', () => {
    // 2026-01-29：2026.1 在倒数第 4 列，紧挨着右对齐的 2月，应让位。
    const labels = buildMonthLabels(buildHeatmapWeeks('2026-01-29', [], 53));
    expect(labels.some((label) => label.label === '2026.1')).toBe(false);
    expect(labels.at(-1)).toMatchObject({ index: 52, label: '2月', align: 'end' });
  });

  it('keeps every label clear of its neighbour for all start days', () => {
    for (let offset = 0; offset < 366; offset += 1) {
      const today = addDays('2026-01-01', offset);
      for (const weeksCount of [53, 26]) {
        const labels = buildMonthLabels(buildHeatmapWeeks(today, [], weeksCount));
        expect(labels.length).toBeGreaterThan(0);
        for (let index = 1; index < labels.length; index += 1) {
          const previous = labels[index - 1]!;
          const current = labels[index]!;
          const gap = current.index - previous.index;
          expect(gap).toBeGreaterThanOrEqual(3);
          if (previous.label.includes('.')) expect(gap).toBeGreaterThanOrEqual(4);
          if (current.align === 'end') {
            expect(gap).toBeGreaterThanOrEqual(previous.label.includes('.') ? 6 : 4);
          }
        }
      }
    }
  });
});
