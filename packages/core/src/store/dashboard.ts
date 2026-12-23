import type { DatabaseSync } from 'node:sqlite';
import type {
  DailyStudyBucket,
  DailyStudyCounts,
  DashboardOverview,
  DashboardStreak,
  DashboardToday,
  DashboardTotals,
  DashboardWeek,
  LearningActivityKind,
  RecordLearningActivityResult,
  RecordReadingResult
} from '@studianda/shared';

/**
 * 工作台统计领域（纯 DB 函数）。
 * 口径（见 dev-notes/roadmap/ROADMAP.md §1.12「工作台」）：
 * - 阅读时长只由渲染层在「阅读界面可见且窗口聚焦」时心跳上报，按（本地日, 文献）累加秒数；
 * - 学习日 = 当日累计阅读 ≥ 60 秒；连续天数截至今天，今天还没学就从昨天往前数；
 * - 批注/笔记/书签/问答只统计未删除文献上的用户产出（origin='user'；问答只算 role='user'）；
 * - 独立笔记（notes.document_id=''）计入笔记；
 * - 日界一律用 Node 本地日期；内容按 SQLite date(created,'localtime') 归日（与 Node 本地时区一致）。
 */

const DEFAULT_DAYS = 365;
const MAX_DAYS = 366;
const STUDY_DAY_SECONDS = 60;
const READING_SECONDS_MIN = 1;
const READING_SECONDS_MAX = 300;

export interface DashboardOptions {
  /** 热力图区间天数（含今天）；默认 365，clamp 1..366。 */
  days?: number;
  /** 注入「现在」，测试用；默认 new Date()。 */
  now?: Date;
}

export interface RecordReadingOptions {
  documentId: string;
  seconds: number;
  /** 注入「现在」，测试用；默认 new Date()。 */
  now?: Date;
}

function localDay(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** 纯日历日加减（不碰时区，只做 YYYY-MM-DD 的日历运算）。 */
function addDays(day: string, delta: number): string {
  const [year, month, date] = day.split('-').map(Number);
  const value = new Date(Date.UTC(year!, month! - 1, date! + delta));
  const nextMonth = String(value.getUTCMonth() + 1).padStart(2, '0');
  const nextDay = String(value.getUTCDate()).padStart(2, '0');
  return `${value.getUTCFullYear()}-${nextMonth}-${nextDay}`;
}

/** 本周一（中文习惯：周一为一周第一天）。 */
function startOfWeek(day: string): string {
  const [year, month, date] = day.split('-').map(Number);
  const value = new Date(Date.UTC(year!, month! - 1, date!));
  const offset = (value.getUTCDay() + 6) % 7;
  return addDays(day, -offset);
}

function clampDays(value: unknown): number {
  if (value === undefined || value === null) return DEFAULT_DAYS;
  const days = Number(value);
  if (!Number.isFinite(days)) return DEFAULT_DAYS;
  return Math.min(MAX_DAYS, Math.max(1, Math.trunc(days)));
}

function emptyCounts(): DailyStudyCounts {
  return { annotation: 0, note: 0, bookmark: 0, chat: 0 };
}

function scalar(db: DatabaseSync, sql: string, params: Array<string | number> = []): number {
  const row = db.prepare(sql).get(...params) as { n?: number | null } | undefined;
  return Number(row?.n ?? 0);
}

/** 按 SQLite 本地日把「某类内容」聚合成 day → count。 */
function countByLocalDay(
  db: DatabaseSync,
  sql: string,
  params: Array<string | number>
): Map<string, number> {
  const rows = db.prepare(sql).all(...params) as unknown as Array<{
    day: string | null;
    n: number | null;
  }>;
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (!row.day) continue;
    counts.set(row.day, Number(row.n ?? 0));
  }
  return counts;
}

const DAILY_ANNOTATIONS = `
  SELECT date(a.created, 'localtime') AS day, COUNT(*) AS n
    FROM annotations a JOIN documents d ON d.id = a.document_id
   WHERE a.deleted = 0 AND a.origin = 'user' AND d.deleted = 0
     AND date(a.created, 'localtime') BETWEEN ? AND ?
   GROUP BY day
`;

const DAILY_NOTES = `
  SELECT date(n.created, 'localtime') AS day, COUNT(*) AS n
    FROM notes n
   WHERE n.deleted = 0 AND n.origin = 'user'
     AND (n.document_id = '' OR EXISTS (
           SELECT 1 FROM documents d WHERE d.id = n.document_id AND d.deleted = 0
         ))
     AND date(n.created, 'localtime') BETWEEN ? AND ?
   GROUP BY day
`;

const DAILY_BOOKMARKS = `
  SELECT date(b.created, 'localtime') AS day, COUNT(*) AS n
    FROM bookmarks b JOIN documents d ON d.id = b.document_id
   WHERE d.deleted = 0
     AND date(b.created, 'localtime') BETWEEN ? AND ?
   GROUP BY day
`;

const DAILY_MESSAGES = `
  SELECT date(m.created, 'localtime') AS day, COUNT(*) AS n
    FROM messages m JOIN documents d ON d.id = m.document_id
   WHERE m.role = 'user' AND d.deleted = 0
     AND date(m.created, 'localtime') BETWEEN ? AND ?
   GROUP BY day
`;

const TOTAL_ANNOTATIONS = `
  SELECT COUNT(*) AS n
    FROM annotations a JOIN documents d ON d.id = a.document_id
   WHERE a.deleted = 0 AND a.origin = 'user' AND d.deleted = 0
`;

const TOTAL_NOTES = `
  SELECT COUNT(*) AS n
    FROM notes n
   WHERE n.deleted = 0 AND n.origin = 'user'
     AND (n.document_id = '' OR EXISTS (
           SELECT 1 FROM documents d WHERE d.id = n.document_id AND d.deleted = 0
         ))
`;

const TOTAL_BOOKMARKS = `
  SELECT COUNT(*) AS n
    FROM bookmarks b JOIN documents d ON d.id = b.document_id
   WHERE d.deleted = 0
`;

/**
 * 学习时长 = 阅读时长（reading_minutes）+ 写作台/研究助手等主动学习时长（learning_minutes）。
 * 两类来源在同一时刻互斥（前端只上报一个活动目标），相加不会重复计算。
 */
function sumReadingSeconds(db: DatabaseSync, from: string, to: string): number {
  return scalar(
    db,
    `SELECT COALESCE(SUM(seconds), 0) AS n FROM (
       SELECT seconds FROM reading_minutes WHERE day >= ? AND day <= ?
       UNION ALL
       SELECT seconds FROM learning_minutes WHERE day >= ? AND day <= ?
     )`,
    [from, to, from, to]
  );
}

function totalsOf(db: DatabaseSync): DashboardTotals {
  return {
    documents: scalar(db, 'SELECT COUNT(*) AS n FROM documents WHERE deleted = 0'),
    annotations: scalar(db, TOTAL_ANNOTATIONS),
    notes: scalar(db, TOTAL_NOTES),
    bookmarks: scalar(db, TOTAL_BOOKMARKS),
    pagesRead: scalar(
      db,
      'SELECT COALESCE(SUM(COALESCE(current_page, 0)), 0) AS n FROM documents WHERE deleted = 0'
    ),
    reading: scalar(
      db,
      `SELECT COUNT(*) AS n FROM documents
        WHERE deleted = 0 AND COALESCE(pages, 0) > 0 AND current_page > 0 AND current_page < pages`
    ),
    finished: scalar(
      db,
      `SELECT COUNT(*) AS n FROM documents
        WHERE deleted = 0 AND COALESCE(pages, 0) > 0 AND current_page >= pages`
    )
  };
}

function weekOf(db: DatabaseSync, today: string): DashboardWeek {
  const monday = startOfWeek(today);
  const previousMonday = addDays(monday, -7);
  return {
    currentSeconds: sumReadingSeconds(db, monday, today),
    previousSeconds: sumReadingSeconds(db, previousMonday, addDays(monday, -1))
  };
}

function streakOf(db: DatabaseSync, today: string): DashboardStreak {
  const rows = db
    .prepare(
      `SELECT day, SUM(seconds) AS seconds FROM (
         SELECT day, seconds FROM reading_minutes
         UNION ALL
         SELECT day, seconds FROM learning_minutes
       ) GROUP BY day ORDER BY day ASC`
    )
    .all() as unknown as Array<{ day: string; seconds: number | null }>;
  let lastActiveDay = '';
  const studyDays: string[] = [];
  for (const row of rows) {
    const seconds = Number(row.seconds ?? 0);
    if (seconds > 0) lastActiveDay = row.day;
    if (seconds >= STUDY_DAY_SECONDS) studyDays.push(row.day);
  }
  const studySet = new Set(studyDays);
  // 今天还没学不算断：从昨天继续数。
  let current = 0;
  let cursor = studySet.has(today) ? today : addDays(today, -1);
  while (studySet.has(cursor)) {
    current += 1;
    cursor = addDays(cursor, -1);
  }
  let longest = 0;
  let run = 0;
  let previous = '';
  for (const day of studyDays) {
    run = previous !== '' && addDays(previous, 1) === day ? run + 1 : 1;
    if (run > longest) longest = run;
    previous = day;
  }
  return { current, longest, lastActiveDay };
}

/** 工作台一屏数据：区间热力图 + 数字卡 + 周对比 + 连续学习。 */
export function dashboardOverview(
  db: DatabaseSync,
  options: DashboardOptions = {}
): DashboardOverview {
  const now = options.now ?? new Date();
  const today = localDay(now);
  const days = clampDays(options.days);
  const from = addDays(today, -(days - 1));
  const range = [from, today];

  const readingRows = db
    .prepare(
      `SELECT day, COALESCE(SUM(seconds), 0) AS seconds FROM (
         SELECT day, seconds FROM reading_minutes
         UNION ALL
         SELECT day, seconds FROM learning_minutes
       )
        WHERE day >= ? AND day <= ?
        GROUP BY day`
    )
    .all(from, today) as unknown as Array<{ day: string; seconds: number | null }>;
  const secondsByDay = new Map<string, number>();
  for (const row of readingRows) secondsByDay.set(row.day, Number(row.seconds ?? 0));

  const annotations = countByLocalDay(db, DAILY_ANNOTATIONS, range);
  const notes = countByLocalDay(db, DAILY_NOTES, range);
  const bookmarks = countByLocalDay(db, DAILY_BOOKMARKS, range);
  const chats = countByLocalDay(db, DAILY_MESSAGES, range);

  const daySet = new Set<string>([
    ...secondsByDay.keys(),
    ...annotations.keys(),
    ...notes.keys(),
    ...bookmarks.keys(),
    ...chats.keys()
  ]);
  const daily: DailyStudyBucket[] = [...daySet]
    .sort((a, b) => a.localeCompare(b))
    .map((day) => ({
      day,
      seconds: secondsByDay.get(day) ?? 0,
      counts: {
        annotation: annotations.get(day) ?? 0,
        note: notes.get(day) ?? 0,
        bookmark: bookmarks.get(day) ?? 0,
        chat: chats.get(day) ?? 0
      }
    }));

  const todayBucket = daily.find((bucket) => bucket.day === today);
  const todayView: DashboardToday = {
    day: today,
    seconds: todayBucket?.seconds ?? 0,
    counts: todayBucket ? { ...todayBucket.counts } : emptyCounts()
  };

  return {
    generatedAt: now.toISOString(),
    range: { from, to: today },
    daily,
    today: todayView,
    totals: totalsOf(db),
    week: weekOf(db, today),
    streak: streakOf(db, today)
  };
}

/** 阅读心跳：把一段秒数累加到（本地日, 文献）；只接受当天、未删除文献。 */
export function recordReading(
  db: DatabaseSync,
  options: RecordReadingOptions
): RecordReadingResult {
  const documentId = typeof options?.documentId === 'string' ? options.documentId.trim() : '';
  const document = documentId
    ? (db.prepare('SELECT id FROM documents WHERE id = ? AND deleted = 0').get(documentId) as
        | { id?: string }
        | undefined)
    : undefined;
  if (!document?.id) throw new Error('文献不存在');
  const seconds = Number(options?.seconds);
  if (
    !Number.isInteger(seconds) ||
    seconds < READING_SECONDS_MIN ||
    seconds > READING_SECONDS_MAX
  ) {
    throw new Error('阅读时长必须是 1..300 秒的整数');
  }
  const now = options.now ?? new Date();
  const day = localDay(now);
  db.prepare(
    `INSERT INTO reading_minutes(day, document_id, seconds, updated)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(day, document_id) DO UPDATE SET
       seconds = reading_minutes.seconds + excluded.seconds,
       updated = excluded.updated`
  ).run(day, documentId, seconds, now.toISOString());
  const row = db
    .prepare('SELECT seconds FROM reading_minutes WHERE day = ? AND document_id = ?')
    .get(day, documentId) as { seconds?: number } | undefined;
  return { day, seconds: Number(row?.seconds ?? seconds) };
}

const LEARNING_ACTIVITY_KINDS: ReadonlySet<string> = new Set<LearningActivityKind>([
  'writing',
  'structure-report',
  'structure-model',
  'note',
  'assistant-session'
]);

export interface RecordLearningActivityOptions {
  kind: LearningActivityKind | string;
  targetId: string;
  seconds: number;
  /** 注入「现在」，测试用；默认 new Date()。 */
  now?: Date;
}

/**
 * 学习活动心跳：累加到（本地日, 来源类型, 具体目标）。
 * 只接受已知来源与 1..300 的整数秒；不校验目标是否仍存在（切走/删除后结算最后一段仍要记上）。
 */
export function recordLearningActivity(
  db: DatabaseSync,
  options: RecordLearningActivityOptions
): RecordLearningActivityResult {
  const kind = typeof options?.kind === 'string' ? options.kind.trim() : '';
  if (!LEARNING_ACTIVITY_KINDS.has(kind)) throw new Error('不支持的学习活动类型');
  const targetId = typeof options?.targetId === 'string' ? options.targetId.trim() : '';
  if (!targetId || targetId.length > 300) throw new Error('学习活动目标无效');
  const seconds = Number(options?.seconds);
  if (!Number.isInteger(seconds) || seconds < READING_SECONDS_MIN || seconds > READING_SECONDS_MAX) {
    throw new Error('学习时长必须是 1..300 秒的整数');
  }
  const now = options.now ?? new Date();
  const day = localDay(now);
  db.prepare(
    `INSERT INTO learning_minutes(day, kind, target_id, seconds, updated)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(day, kind, target_id) DO UPDATE SET
       seconds = learning_minutes.seconds + excluded.seconds,
       updated = excluded.updated`
  ).run(day, kind, targetId, seconds, now.toISOString());
  const row = db
    .prepare('SELECT seconds FROM learning_minutes WHERE day = ? AND kind = ? AND target_id = ?')
    .get(day, kind, targetId) as { seconds?: number } | undefined;
  return { day, seconds: Number(row?.seconds ?? seconds) };
}
