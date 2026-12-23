/**
 * 工作台「每日学习」热力图：近 12 个月、周一起始、53 周 × 7 天。
 *
 * 设计口径（见 dev-notes/roadmap/ROADMAP.md §1.12「工作台」）：
 * - 每列是一周（周一到周日），最后一列是本周；格子只按时长着色，五档：
 *   0 分钟 / 1–9 / 10–29 / 30–59 / ≥60 分钟；
 * - 月份刻度在首行（跨年带年份、右端贴边标当前月；首列空间足够时带年份）、星期标签（一/三/五/日）在首列、
 *   图例在右下；今日格加描边；
 * - 悬停与聚焦显示当日浮层；格子是带 aria-label 的按钮，方向键在格子间移动、Esc 关闭；
 * - 无数据时整片纸色 + 居中一句「从今天开始记录。读一页也算。」，不画假数据。
 *
 * 纯函数（levelForSeconds / buildHeatmapWeeks / buildMonthLabels / 日期工具）导出让
 * test/dashboard-heatmap.test.ts 覆盖；本文件不引入图表库，全部 CSS grid 手写。
 */
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type JSX,
  type KeyboardEvent as ReactKeyboardEvent
} from 'react';
import type { DailyStudyBucket, DailyStudyCounts } from '@studianda/shared';

/** 热力图色阶：0 = 纸底，1–4 = 青瓷绿逐步加深。 */
export type HeatmapLevel = 0 | 1 | 2 | 3 | 4;

/** 热力图的一格；future 格（今天之后）只占位、不可交互。 */
export interface HeatmapCell {
  /** 本地日期 YYYY-MM-DD。 */
  day: string;
  seconds: number;
  counts: DailyStudyCounts;
  level: HeatmapLevel;
  isToday: boolean;
  /** 晚于 today；只渲染成空格子，不被筛选、不可聚焦。 */
  isFuture: boolean;
  /** 当天有阅读时长或产出动作（任意一项 > 0），用于「无数据占位」。 */
  hasData: boolean;
}

/** 一列一周，周一到周日共 7 格；外层 53 列。 */
export type HeatmapWeek = HeatmapCell[];

/** 宽窗显示近一年（53 周）；容器窄于阈值时显示近半年（26 周），保证格子可读。 */
export const HEATMAP_WEEKS_WIDE = 53;
export const HEATMAP_WEEKS_NARROW = 26;
const EMPTY_COUNTS: DailyStudyCounts = { annotation: 0, note: 0, bookmark: 0, chat: 0 };
const WEEKDAY_CN = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;
/** 左侧星期标签标一/三/五/日（行号从 0 = 周一起算），四行之间能看出星期走向。 */
const WEEKDAY_LABEL_ROWS: ReadonlyArray<{ row: number; text: string }> = [
  { row: 0, text: '一' },
  { row: 2, text: '三' },
  { row: 4, text: '五' },
  { row: 6, text: '日' }
];

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

function dayParts(day: string): { year: number; month: number; date: number } {
  const parts = day.split('-');
  return {
    year: Number(parts[0] ?? 0),
    month: Number(parts[1] ?? 1),
    date: Number(parts[2] ?? 1)
  };
}

function dayToUtc(day: string): number {
  const { year, month, date } = dayParts(day);
  return Date.UTC(year, month - 1, date);
}

function utcToDay(time: number): string {
  const date = new Date(time);
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

/** 在本地日 YYYY-MM-DD 上加减天数；用 UTC 运算避免夏令时把「自然日」算歪。 */
export function addDays(day: string, delta: number): string {
  return utcToDay(dayToUtc(day) + delta * 86_400_000);
}

/** 该日所在周的周一（周一为一周第一天，中文习惯）。 */
export function mondayOf(day: string): string {
  const weekDay = new Date(dayToUtc(day)).getUTCDay();
  return addDays(day, weekDay === 0 ? -6 : 1 - weekDay);
}

/** 「周日 / 周一 …」；参数是本地日 YYYY-MM-DD。 */
export function weekdayLabel(day: string): string {
  return WEEKDAY_CN[new Date(dayToUtc(day)).getUTCDay()] ?? '';
}

/** 「12月6日 周日」；浮层与 aria-label 共用。 */
export function formatHeatmapDayLabel(day: string): string {
  const { month, date } = dayParts(day);
  return `${month}月${date}日 ${weekdayLabel(day)}`;
}

/**
 * 秒数 → 五档色阶。
 *
 * 用「整分钟」判定：不足 60 秒算 0 档（与 Core「学习日 = 当日 ≥60 秒」口径一致），
 * 59:59 仍是 0 档，60 秒进入 1 档。
 */
export function levelForSeconds(seconds: number): HeatmapLevel {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const minutes = Math.floor(safe / 60);
  if (minutes <= 0) return 0;
  if (minutes < 10) return 1;
  if (minutes < 30) return 2;
  if (minutes < 60) return 3;
  return 4;
}

/**
 * 把 Core 返回的稀疏 daily 数据补齐成 53 周 × 7 天（周一起始、结束于本周）。
 *
 * @param today 今天的本地日 YYYY-MM-DD（用 DashboardOverview.today.day，保证与 Core 口径一致）
 * @param daily 只有有数据的日期；缺失的格子按 0 分钟、零产出补空
 * @param weeksCount 周数；默认 53（近 12 个月），窄窗传 26
 */
export function buildHeatmapWeeks(
  today: string,
  daily: readonly DailyStudyBucket[],
  weeksCount: number = HEATMAP_WEEKS_WIDE
): HeatmapWeek[] {
  const count = Math.max(1, Math.trunc(weeksCount) || HEATMAP_WEEKS_WIDE);
  const buckets = new Map<string, DailyStudyBucket>();
  for (const bucket of daily) {
    if (bucket && typeof bucket.day === 'string') buckets.set(bucket.day, bucket);
  }
  const firstMonday = addDays(mondayOf(today), -(count - 1) * 7);

  const weeks: HeatmapWeek[] = [];
  for (let weekIndex = 0; weekIndex < count; weekIndex += 1) {
    const week: HeatmapCell[] = [];
    for (let dayIndex = 0; dayIndex < 7; dayIndex += 1) {
      const day = addDays(firstMonday, weekIndex * 7 + dayIndex);
      const bucket = buckets.get(day);
      const seconds = Math.max(0, bucket?.seconds ?? 0);
      const counts = bucket?.counts ?? EMPTY_COUNTS;
      const hasData =
        seconds > 0 ||
        counts.annotation > 0 ||
        counts.note > 0 ||
        counts.bookmark > 0 ||
        counts.chat > 0;
      week.push({
        day,
        seconds,
        counts,
        level: levelForSeconds(seconds),
        isToday: day === today,
        isFuture: day > today,
        hasData
      });
    }
    weeks.push(week);
  }
  return weeks;
}

/** 月份刻度：`index` 是周列号；`align=end` 表示贴着右缘、右对齐。 */
export interface HeatmapMonthLabel {
  index: number;
  label: string;
  align: 'start' | 'end';
}

// 月份刻度是「宽标签不越界」的保守列距：每列最窄约 11.5px、标签最大 12px 时，
// 短标签（12月）约 26px、跨年标签（2026.1）约 44px。首列和下一个月之间可能是 1–3 列，
// 只靠固定 2 列间距仍会相撞，所以按标签类型分别留足列数。
const MONTH_LABEL_START_GAP = 3;
const MONTH_LABEL_START_YEAR_GAP = 4;
const MONTH_LABEL_END_GAP = 4;
const MONTH_LABEL_YEAR_END_GAP = 6;

function monthLabelHasYear(label: string): boolean {
  return label.includes('.');
}

/**
 * 月份刻度。规则：刻度落在「包含该月 1 号的周」那一列——跨月的周在两个月交界处标一次，
 * 不会因为某个月只在周末出现就完全没刻度；跨年处带年份（2026.1）消歧，右端固定补一个
 * 当月刻度。首列只在后面留足 4 列时带年份，只留 3 列时退回短标签，不足 3 列时让位给
 * 下一个月（底部日期范围仍给出准确起点），避免 2025.12 与 2026.1 叠在一起。
 */
export function buildMonthLabels(weeks: readonly HeatmapWeek[]): HeatmapMonthLabel[] {
  const lastIndex = weeks.length - 1;
  if (lastIndex < 0) return [];
  const firstDay = weeks[0]?.[0]?.day;
  const lastCell = weeks[lastIndex]?.[6] ?? weeks[lastIndex]?.at(-1);
  if (!firstDay || !lastCell) return [];

  const firstParts = dayParts(firstDay);
  const labels: HeatmapMonthLabel[] = [
    { index: 0, label: `${firstParts.month}月`, align: 'start' }
  ];
  let previousYear = firstParts.year;
  for (let index = 1; index <= lastIndex; index += 1) {
    const week = weeks[index] ?? [];
    const firstOfMonth = week.find((cell) => dayParts(cell.day).date === 1);
    if (!firstOfMonth) continue;
    const parts = dayParts(firstOfMonth.day);
    const withYear = parts.year !== previousYear;
    labels.push({
      index,
      label: withYear ? `${parts.year}.${parts.month}` : `${parts.month}月`,
      align: 'start'
    });
    previousYear = parts.year;
  }
  // 首列标签比月份刻度更靠左：空间不够时先去掉年份，再不行就省略首列，保留后面的月份。
  const nextLabel = labels[1];
  if (nextLabel) {
    const gap = nextLabel.index;
    if (gap < MONTH_LABEL_START_GAP) labels.shift();
    else if (gap >= MONTH_LABEL_START_YEAR_GAP) {
      labels[0]!.label = `${firstParts.year}.${firstParts.month}`;
    }
  } else {
    labels[0]!.label = `${firstParts.year}.${firstParts.month}`;
  }

  const endParts = dayParts(lastCell.day);
  // 结束月份贴右对齐，实际占用最后一列左侧的若干像素；挤到它的标签一律让位。
  while (labels.length > 0) {
    const last = labels[labels.length - 1]!;
    const required = monthLabelHasYear(last.label)
      ? MONTH_LABEL_YEAR_END_GAP
      : MONTH_LABEL_END_GAP;
    if (lastIndex - last.index >= required) break;
    labels.pop();
  }
  labels.push({ index: lastIndex, label: `${endParts.month}月`, align: 'end' });
  return labels;
}

interface HeatmapTip {
  x: number;
  y: number;
  align: 'start' | 'center' | 'end';
  /** 靠近顶部两行时浮层放到格子下方，避免盖住卡片标题。 */
  side: 'above' | 'below';
  day: string;
}

/** 「学习 42 分钟」/「学习不足 1 分钟」/「没有学习记录」。 */
function studyText(seconds: number): string {
  if (seconds <= 0) return '没有学习记录';
  const minutes = Math.floor(seconds / 60);
  return minutes <= 0 ? '学习不足 1 分钟' : `学习 ${minutes} 分钟`;
}

function cellAriaLabel(cell: HeatmapCell): string {
  return `${formatHeatmapDayLabel(cell.day)} · ${studyText(cell.seconds)} · 批注 ${cell.counts.annotation} · 笔记 ${cell.counts.note} · 书签 ${cell.counts.bookmark}`;
}

export interface DashboardHeatmapProps {
  /** Core 返回的稀疏每日学习数据。 */
  daily: readonly DailyStudyBucket[];
  /** 今天的本地日期 YYYY-MM-DD（DashboardOverview.today.day）。 */
  today: string;
}

export function DashboardHeatmap({ daily, today }: DashboardHeatmapProps): JSX.Element {
  // 按容器实际宽度选周数：53 周需要约 620px 才放得下可读的格子；
  // 窗口窄或侧栏展开时退到 26 周（近半年），而不是把格子压到 5–6px。
  const [availableWidth, setAvailableWidth] = useState(0);
  const weeksCount =
    availableWidth > 0 && availableWidth < 630 ? HEATMAP_WEEKS_NARROW : HEATMAP_WEEKS_WIDE;
  const weeks = useMemo(
    () => buildHeatmapWeeks(today, daily, weeksCount),
    [today, daily, weeksCount]
  );
  const monthLabels = useMemo(() => buildMonthLabels(weeks), [weeks]);
  const cellsByDay = useMemo(() => {
    const map = new Map<string, HeatmapCell>();
    for (const week of weeks) {
      for (const cell of week) map.set(cell.day, cell);
    }
    return map;
  }, [weeks]);
  const positionsByDay = useMemo(() => {
    const map = new Map<string, { week: number; day: number }>();
    weeks.forEach((week, weekIndex) => {
      week.forEach((cell, dayIndex) => map.set(cell.day, { week: weekIndex, day: dayIndex }));
    });
    return map;
  }, [weeks]);

  const canvasRef = useRef<HTMLDivElement | null>(null);
  const cellRefs = useRef(new Map<string, HTMLButtonElement>());
  // 容器宽度变化（侧栏收展、窗口缩放）时切换 53/26 周。
  useEffect(() => {
    const element = canvasRef.current;
    if (!element) return undefined;
    const update = (): void => setAvailableWidth(element.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const [hoverDay, setHoverDay] = useState<string | null>(null);
  const [focusDay, setFocusDay] = useState<string | null>(null);
  const [tip, setTip] = useState<HeatmapTip | null>(null);
  const activeDay = hoverDay ?? focusDay;
  const activeCell = activeDay ? cellsByDay.get(activeDay) : undefined;
  const firstDay = weeks[0]?.[0]?.day ?? today;
  // 实际显示的区间：首列周一 → 今天（右端月份刻度与它一致）。
  const visibleRange = `${firstDay.replaceAll('-', '.')} – ${today.replaceAll('-', '.')}`;
  const hasAnyData = weeks.some((week) => week.some((cell) => cell.hasData));

  // 列数随容器宽度换档，聚焦日可能落在显示窗口外；回到今天，避免 tabIndex 全为 -1。
  useEffect(() => {
    if (focusDay && !cellRefs.current.has(focusDay)) setFocusDay(today);
  }, [weeks, focusDay, today]);

  useLayoutEffect(() => {
    if (!activeDay) {
      setTip(null);
      return;
    }
    const canvas = canvasRef.current;
    const cell = cellRefs.current.get(activeDay);
    if (!canvas || !cell) {
      setTip(null);
      return;
    }
    const canvasRect = canvas.getBoundingClientRect();
    const cellRect = cell.getBoundingClientRect();
    const x = cellRect.left - canvasRect.left + cellRect.width / 2;
    const top = cellRect.top - canvasRect.top;
    const side: HeatmapTip['side'] = top < 60 ? 'below' : 'above';
    const y = side === 'below' ? cellRect.bottom - canvasRect.top : top;
    const align: HeatmapTip['align'] =
      x < 120 ? 'start' : canvasRect.width - x < 120 ? 'end' : 'center';
    setTip({ x, y, align, side, day: activeDay });
  }, [activeDay, weeks]);

  const focusCell = (target: string): void => {
    setHoverDay(null);
    setFocusDay(target);
    cellRefs.current.get(target)?.focus();
  };

  const onCellKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, cell: HeatmapCell): void => {
    const position = positionsByDay.get(cell.day);
    if (!position) return;
    let target: string | null = null;
    switch (event.key) {
      case 'ArrowRight':
        if (position.week < weeks.length - 1) target = addDays(cell.day, 7);
        break;
      case 'ArrowLeft':
        if (position.week > 0) target = addDays(cell.day, -7);
        break;
      case 'ArrowDown':
        if (position.day < 6) target = addDays(cell.day, 1);
        break;
      case 'ArrowUp':
        if (position.day > 0) target = addDays(cell.day, -1);
        break;
      case 'Home':
        target = firstDay;
        break;
      case 'End':
        target = today;
        break;
      case 'Escape':
        setFocusDay(null);
        setHoverDay(null);
        return;
      default:
        return;
    }
    if (!target) return;
    event.preventDefault();
    const clamped = target < firstDay ? firstDay : target > today ? today : target;
    if (clamped === cell.day) return;
    focusCell(clamped);
  };

  const gridStyle = { '--kr-dashboard-heat-weeks': weeks.length } as CSSProperties;

  return (
    <div className="kr-dashboard-heat">
      <div
        className="kr-dashboard-heat__canvas"
        ref={canvasRef}
        onPointerLeave={() => setHoverDay(null)}
      >
        <div
          className="kr-dashboard-heat__grid"
          style={gridStyle}
          role="group"
          aria-label={`每日学习热力图，近 ${weeks.length} 周，按阅读分钟着色`}
        >
          {monthLabels.map((label) => (
            <span
              key={`month-${label.index}-${label.align}`}
              className={`kr-dashboard-heat__month${label.align === 'end' ? ' is-end' : ''}`}
              style={{ gridColumn: label.index + 2, gridRow: 1 }}
              aria-hidden="true"
            >
              {label.label}
            </span>
          ))}
          {WEEKDAY_LABEL_ROWS.map((item) => (
            <span
              key={`weekday-${item.row}`}
              className="kr-dashboard-heat__weekday"
              style={{ gridColumn: 1, gridRow: item.row + 2 }}
              aria-hidden="true"
            >
              {item.text}
            </span>
          ))}
          {weeks.map((week, weekIndex) =>
            week.map((cell, dayIndex) => {
              const placement = { gridColumn: weekIndex + 2, gridRow: dayIndex + 2 };
              if (cell.isFuture) {
                return (
                  <span
                    key={cell.day}
                    className="kr-dashboard-heat__cell is-future"
                    style={placement}
                    aria-hidden="true"
                  />
                );
              }
              const tabIndex =
                focusDay === null ? (cell.isToday ? 0 : -1) : focusDay === cell.day ? 0 : -1;
              return (
                <button
                  key={cell.day}
                  type="button"
                  ref={(element) => {
                    if (element) cellRefs.current.set(cell.day, element);
                    else cellRefs.current.delete(cell.day);
                  }}
                  className={`kr-dashboard-heat__cell${cell.isToday ? ' is-today' : ''}`}
                  data-level={cell.level}
                  style={placement}
                  tabIndex={tabIndex}
                  aria-label={cellAriaLabel(cell)}
                  aria-current={cell.isToday ? 'date' : undefined}
                  onPointerEnter={() => setHoverDay(cell.day)}
                  onFocus={() => setFocusDay(cell.day)}
                  onBlur={() => setFocusDay((current) => (current === cell.day ? null : current))}
                  onKeyDown={(event) => onCellKeyDown(event, cell)}
                />
              );
            })
          )}
        </div>
        {tip && activeCell && tip.day === activeCell.day ? (
          <div
            className={`kr-dashboard-heat__tip is-${tip.align} is-${tip.side}`}
            style={{ left: tip.x, top: tip.y }}
            role="status"
          >
            <span className="kr-dashboard-heat__tip-day">
              {formatHeatmapDayLabel(activeCell.day)}
            </span>
            <span>{studyText(activeCell.seconds)}</span>
            <span>
              批注 {activeCell.counts.annotation} · 笔记 {activeCell.counts.note} · 书签{' '}
              {activeCell.counts.bookmark}
            </span>
          </div>
        ) : null}
        {!hasAnyData ? (
          <p className="kr-dashboard-heat__empty">从今天开始记录。读一页也算。</p>
        ) : null}
      </div>
      <div className="kr-dashboard-heat__foot">
        <span className="kr-dashboard-heat__note">{visibleRange} · 只统计阅读页可见的时间。</span>
        <span className="kr-dashboard-heat__legend" aria-hidden="true">
          <span>少</span>
          {([0, 1, 2, 3, 4] as const).map((level) => (
            <span key={level} className="kr-dashboard-heat__legend-cell" data-level={level} />
          ))}
          <span>多</span>
        </span>
      </div>
    </div>
  );
}
