import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterAll, describe, expect, it } from 'vitest';
import { SecretStore } from '../src/secrets.js';
import { buildServer } from '../src/server.js';
import { Store } from '../src/store.js';
import { dashboardOverview } from '../src/store/dashboard.js';

function makeHarness(prefix: string) {
  const dataDir = mkdtempSync(path.join(tmpdir(), prefix));
  const store = new Store(dataDir);
  const db = (store as unknown as { db: DatabaseSync }).db;
  return {
    dataDir,
    store,
    db,
    close(): void {
      store.close();
      rmSync(dataDir, { recursive: true, force: true });
    }
  };
}

type Harness = ReturnType<typeof makeHarness>;

function localDay(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function addDays(day: string, delta: number): string {
  const [year, month, date] = day.split('-').map(Number);
  const value = new Date(Date.UTC(year!, month! - 1, date! + delta));
  const nextMonth = String(value.getUTCMonth() + 1).padStart(2, '0');
  const nextDay = String(value.getUTCDate()).padStart(2, '0');
  return `${value.getUTCFullYear()}-${nextMonth}-${nextDay}`;
}

/** 固定「现在」= 本地 2026-06-17（周三），时区无关。 */
const NOW = new Date(2026, 5, 17, 10, 0, 0);
const TODAY = localDay(NOW);

/** SQLite 侧把 UTC 时间戳换算成本地日（与 Node 本地时区一致）。 */
function sqliteDay(db: DatabaseSync, timestamp: string): string {
  const row = db.prepare("SELECT date(?, 'localtime') AS day").get(timestamp) as
    | { day?: string }
    | undefined;
  return row?.day ?? '';
}

/** 取一个 UTC 时间戳，使 SQLite 本地日恰好是 day（优先 12:00Z，覆盖常见时区）。 */
function timestampOnLocalDay(db: DatabaseSync, day: string): string {
  const preferred = `${day}T12:00:00Z`;
  if (sqliteDay(db, preferred) === day) return preferred;
  for (let hour = 0; hour < 24; hour += 1) {
    const candidate = `${day}T${String(hour).padStart(2, '0')}:00:00Z`;
    if (sqliteDay(db, candidate) === day) return candidate;
  }
  return preferred;
}

function insertDocument(
  db: DatabaseSync,
  id: string,
  options: { pages: number; currentPage: number; deleted?: number }
): void {
  db.prepare(
    'INSERT INTO documents(id, name, pages, current_page, created, deleted) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(
    id,
    `${id}.pdf`,
    options.pages,
    options.currentPage,
    `${TODAY}T00:00:00Z`,
    options.deleted ?? 0
  );
}

function insertReading(db: DatabaseSync, day: string, documentId: string, seconds: number): void {
  db.prepare(
    'INSERT INTO reading_minutes(day, document_id, seconds, updated) VALUES (?, ?, ?, ?)'
  ).run(day, documentId, seconds, `${day}T00:00:00Z`);
}

interface ContentOptions {
  origin?: 'user' | 'ai';
  deleted?: number;
}

function insertAnnotation(
  db: DatabaseSync,
  id: string,
  documentId: string,
  created: string,
  options: ContentOptions = {}
): void {
  db.prepare(
    `INSERT INTO annotations(id, document_id, page, quote, content, created, origin, deleted)
     VALUES (?, ?, 1, '', '批注', ?, ?, ?)`
  ).run(id, documentId, created, options.origin ?? 'user', options.deleted ?? 0);
}

function insertNote(
  db: DatabaseSync,
  id: string,
  documentId: string,
  created: string,
  options: ContentOptions = {}
): void {
  db.prepare(
    `INSERT INTO notes(id, document_id, page, quote, content, created, origin, deleted)
     VALUES (?, ?, 1, '', '笔记', ?, ?, ?)`
  ).run(id, documentId, created, options.origin ?? 'user', options.deleted ?? 0);
}

function insertBookmark(db: DatabaseSync, id: string, documentId: string, created: string): void {
  db.prepare(
    'INSERT INTO bookmarks(id, document_id, page, created, updated) VALUES (?, ?, 1, ?, ?)'
  ).run(id, documentId, created, created);
}

function insertMessage(db: DatabaseSync, documentId: string, role: string, created: string): void {
  db.prepare(
    'INSERT INTO messages(document_id, role, content, sources, created) VALUES (?, ?, ?, ?, ?)'
  ).run(documentId, role, '内容', '[]', created);
}

interface DashboardJson {
  generatedAt: string;
  range: { from: string; to: string };
  daily: Array<{
    day: string;
    seconds: number;
    counts: { annotation: number; note: number; bookmark: number; chat: number };
  }>;
  today: {
    day: string;
    seconds: number;
    counts: { annotation: number; note: number; bookmark: number; chat: number };
  };
  totals: {
    documents: number;
    annotations: number;
    notes: number;
    bookmarks: number;
    pagesRead: number;
    reading: number;
    finished: number;
  };
  week: { currentSeconds: number; previousSeconds: number };
  streak: { current: number; longest: number; lastActiveDay: string };
}

async function call(
  server: ReturnType<typeof buildServer>,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  url: string,
  body?: Record<string, unknown>
): Promise<{ status: number; json: unknown }> {
  const response = await server.inject({
    method,
    url,
    headers: { 'x-studianda-token': 'dashboard-token' },
    payload: body ?? {}
  });
  return { status: response.statusCode, json: response.json() };
}

describe('工作台：每日聚合与区间', () => {
  const h = makeHarness('studianda-dashboard-daily-');
  afterAll(() => h.close());

  it('daily 按本地日聚合阅读秒数与用户产出，排除 AI/回收站/已删文献', () => {
    const { db } = h;
    insertDocument(db, 'live-doc', { pages: 10, currentPage: 2 });
    insertDocument(db, 'other-doc', { pages: 10, currentPage: 1 });
    insertDocument(db, 'trash-doc', { pages: 10, currentPage: 5, deleted: 1 });

    const dayOne = '2026-06-11';
    const dayTwo = '2026-06-12';
    const createdOne = timestampOnLocalDay(db, dayOne);
    const createdTwo = timestampOnLocalDay(db, dayTwo);
    const createdToday = timestampOnLocalDay(db, TODAY);

    // 阅读时长：同一天多篇文献相加；区间外的行不进 daily。
    insertReading(db, dayTwo, 'live-doc', 120);
    insertReading(db, TODAY, 'live-doc', 90);
    insertReading(db, TODAY, 'other-doc', 30);
    insertReading(db, '2026-06-10', 'live-doc', 500);

    // 批注：只算未删除文献上的 origin='user'。
    insertAnnotation(db, 'ann-one', 'live-doc', createdOne);
    insertAnnotation(db, 'ann-two', 'live-doc', createdTwo);
    insertAnnotation(db, 'ann-ai', 'live-doc', createdTwo, { origin: 'ai' });
    insertAnnotation(db, 'ann-deleted', 'live-doc', createdTwo, { deleted: 1 });
    insertAnnotation(db, 'ann-trash', 'trash-doc', createdTwo);
    insertAnnotation(db, 'ann-today', 'live-doc', createdToday);

    // 笔记：独立笔记（document_id=''）计入。
    insertNote(db, 'note-doc', 'live-doc', createdTwo);
    insertNote(db, 'note-standalone', '', createdTwo);
    insertNote(db, 'note-ai', 'live-doc', createdTwo, { origin: 'ai' });
    insertNote(db, 'note-deleted', 'live-doc', createdTwo, { deleted: 1 });
    insertNote(db, 'note-trash', 'trash-doc', createdTwo);

    insertBookmark(db, 'bookmark-live', 'live-doc', createdTwo);
    insertBookmark(db, 'bookmark-trash', 'trash-doc', createdTwo);

    insertMessage(db, 'live-doc', 'user', createdTwo);
    insertMessage(db, 'live-doc', 'assistant', createdTwo);
    insertMessage(db, 'trash-doc', 'user', createdTwo);

    const overview = dashboardOverview(db, { days: 7, now: NOW });
    expect(overview.range).toEqual({ from: '2026-06-11', to: TODAY });
    expect(overview.daily).toEqual([
      {
        day: dayOne,
        seconds: 0,
        counts: { annotation: 1, note: 0, bookmark: 0, chat: 0 }
      },
      {
        day: dayTwo,
        seconds: 120,
        counts: { annotation: 1, note: 2, bookmark: 1, chat: 1 }
      },
      {
        day: TODAY,
        seconds: 120,
        counts: { annotation: 1, note: 0, bookmark: 0, chat: 0 }
      }
    ]);
    expect(overview.today).toEqual({
      day: TODAY,
      seconds: 120,
      counts: { annotation: 1, note: 0, bookmark: 0, chat: 0 }
    });
  });
});

describe('工作台：周对比与连续学习', () => {
  const h = makeHarness('studianda-dashboard-streak-');
  afterAll(() => h.close());

  it('week 从本周一起算、上周为完整自然周；streak 今天没学不算断', () => {
    const { db } = h;
    // 五一小长假连续 5 天（历史最长）。
    for (const day of ['2026-05-01', '2026-05-02', '2026-05-03', '2026-05-04', '2026-05-05']) {
      insertReading(db, day, 'backup-doc', 120);
    }
    insertReading(db, '2026-06-07', 'backup-doc', 999);
    insertReading(db, '2026-06-10', 'backup-doc', 600);
    insertReading(db, '2026-06-14', 'backup-doc', 400);
    // 周一按文献分两行，验证同日文档聚合。
    insertReading(db, '2026-06-15', 'doc-a', 150);
    insertReading(db, '2026-06-15', 'doc-b', 50);
    insertReading(db, '2026-06-16', 'doc-a', 100);
    insertReading(db, TODAY, 'doc-a', 50);

    const overview = dashboardOverview(db, { days: 30, now: NOW });
    expect(overview.week).toEqual({ currentSeconds: 350, previousSeconds: 1000 });
    // 今天只有 50 秒（< 60），不算学习日；从昨天往前数 16、15、14 共 3 天。
    expect(overview.streak).toEqual({
      current: 3,
      longest: 5,
      lastActiveDay: TODAY
    });
    expect(overview.today.seconds).toBe(50);

    // 今天补够 1 分钟：今天也算学习日，连续天数从头算起。
    insertReading(db, TODAY, 'doc-b', 60);
    const afterToday = dashboardOverview(db, { days: 30, now: NOW });
    expect(afterToday.today.seconds).toBe(110);
    expect(afterToday.streak.current).toBe(4);
    expect(afterToday.streak.longest).toBe(5);
  });

  it('days 默认 365，clamp 到 1..366', () => {
    const { db } = h;
    expect(dashboardOverview(db, { now: NOW }).range).toEqual({
      from: addDays(TODAY, -364),
      to: TODAY
    });
    expect(dashboardOverview(db, { days: 0, now: NOW }).range).toEqual({ from: TODAY, to: TODAY });
    expect(dashboardOverview(db, { days: 1000, now: NOW }).range).toEqual({
      from: addDays(TODAY, -365),
      to: TODAY
    });
    expect(dashboardOverview(db, { days: Number.NaN, now: NOW }).range.from).toBe(
      addDays(TODAY, -364)
    );
  });
});

describe('工作台：累计数字卡', () => {
  const h = makeHarness('studianda-dashboard-totals-');
  afterAll(() => h.close());

  it('totals 只统计未删除文献，页数按 current_page 累加', () => {
    const { db, store } = h;
    insertDocument(db, 'reading-doc', { pages: 10, currentPage: 3 });
    insertDocument(db, 'finished-doc', { pages: 10, currentPage: 10 });
    insertDocument(db, 'unread-doc', { pages: 10, currentPage: 0 });
    insertDocument(db, 'zero-pages-doc', { pages: 0, currentPage: 5 });
    insertDocument(db, 'trash-doc', { pages: 20, currentPage: 5, deleted: 1 });

    insertAnnotation(db, 'ann-1', 'reading-doc', `${TODAY}T12:00:00Z`);
    insertAnnotation(db, 'ann-2', 'reading-doc', `${TODAY}T12:00:00Z`);
    insertAnnotation(db, 'ann-ai', 'reading-doc', `${TODAY}T12:00:00Z`, { origin: 'ai' });
    insertAnnotation(db, 'ann-deleted', 'reading-doc', `${TODAY}T12:00:00Z`, { deleted: 1 });
    insertAnnotation(db, 'ann-trash', 'trash-doc', `${TODAY}T12:00:00Z`);

    insertNote(db, 'note-1', 'reading-doc', `${TODAY}T12:00:00Z`);
    insertNote(db, 'note-2', 'reading-doc', `${TODAY}T12:00:00Z`);
    insertNote(db, 'note-standalone', '', `${TODAY}T12:00:00Z`);
    insertNote(db, 'note-ai', 'reading-doc', `${TODAY}T12:00:00Z`, { origin: 'ai' });
    insertNote(db, 'note-trash', 'trash-doc', `${TODAY}T12:00:00Z`);

    insertBookmark(db, 'bookmark-1', 'reading-doc', `${TODAY}T12:00:00Z`);
    insertBookmark(db, 'bookmark-trash', 'trash-doc', `${TODAY}T12:00:00Z`);

    const overview = store.dashboardOverview({ days: 7, now: NOW });
    expect(overview.totals).toEqual({
      documents: 4,
      annotations: 2,
      notes: 3,
      bookmarks: 1,
      pagesRead: 18,
      reading: 1,
      finished: 1
    });
  });
});

describe('工作台：阅读心跳 API', () => {
  const h = makeHarness('studianda-dashboard-reading-');
  const server = buildServer({
    token: 'dashboard-token',
    version: 'test',
    store: h.store,
    secrets: new SecretStore()
  });
  afterAll(async () => {
    await server.close();
    h.close();
  });

  it('recordReading 同日累加、上限 300；未知/已删文献 404', async () => {
    const { db } = h;
    insertDocument(db, 'reading-live', { pages: 5, currentPage: 1 });
    insertDocument(db, 'reading-trash', { pages: 5, currentPage: 1, deleted: 1 });

    const first = await call(server, 'POST', '/api/v1/dashboard/reading', {
      documentId: 'reading-live',
      seconds: 120
    });
    expect(first.status).toBe(200);
    const firstJson = first.json as { day: string; seconds: number };
    expect(firstJson.day).toBe(localDay(new Date()));
    expect(firstJson.seconds).toBe(120);

    const second = await call(server, 'POST', '/api/v1/dashboard/reading', {
      documentId: 'reading-live',
      seconds: 180
    });
    expect(second.status).toBe(200);
    expect((second.json as { seconds: number }).seconds).toBe(300);

    const third = await call(server, 'POST', '/api/v1/dashboard/reading', {
      documentId: 'reading-live',
      seconds: 60
    });
    expect(third.status).toBe(200);
    expect((third.json as { seconds: number }).seconds).toBe(360);

    // 单次上限 300 本身合法。
    const maxChunk = await call(server, 'POST', '/api/v1/dashboard/reading', {
      documentId: 'reading-live',
      seconds: 300
    });
    expect(maxChunk.status).toBe(200);
    expect((maxChunk.json as { seconds: number }).seconds).toBe(660);

    const stored = db
      .prepare('SELECT seconds FROM reading_minutes WHERE document_id = ?')
      .get('reading-live') as { seconds?: number } | undefined;
    expect(Number(stored?.seconds ?? 0)).toBe(660);

    const invalid = [
      await call(server, 'POST', '/api/v1/dashboard/reading', { documentId: 'reading-live', seconds: 0 }),
      await call(server, 'POST', '/api/v1/dashboard/reading', {
        documentId: 'reading-live',
        seconds: 301
      }),
      await call(server, 'POST', '/api/v1/dashboard/reading', {
        documentId: 'reading-live',
        seconds: 1.5
      }),
      await call(server, 'POST', '/api/v1/dashboard/reading', {
        documentId: 'reading-live',
        seconds: 'abc'
      }),
      await call(server, 'POST', '/api/v1/dashboard/reading', {}),
      await call(server, 'POST', '/api/v1/dashboard/reading', { seconds: 10 })
    ];
    for (const response of invalid) expect(response.status).toBe(400);

    expect(
      (await call(server, 'POST', '/api/v1/dashboard/reading', {
        documentId: 'missing-doc',
        seconds: 10
      })).status
    ).toBe(404);
    expect(
      (await call(server, 'POST', '/api/v1/dashboard/reading', {
        documentId: 'reading-trash',
        seconds: 10
      })).status
    ).toBe(404);

    // GET 路由接线：结构完整、totals 排除回收站。
    const overview = await call(server, 'GET', '/api/v1/dashboard?days=7');
    expect(overview.status).toBe(200);
    const json = overview.json as DashboardJson;
    expect(typeof json.generatedAt).toBe('string');
    expect(json.totals.documents).toBe(1);
    const storedDay = (db
      .prepare('SELECT day FROM reading_minutes WHERE document_id = ?')
      .get('reading-live') as { day?: string } | undefined)?.day;
    expect(storedDay).toBeTruthy();
    expect(json.today.seconds).toBe(660);
    expect(json.daily.find((bucket) => bucket.day === storedDay)?.seconds).toBe(660);

    expect((await call(server, 'GET', '/api/v1/dashboard?days=abc')).status).toBe(400);
  });
});

describe('阅读时长与删除文献', () => {
  it('彻底删除文献不会清掉已累计的阅读时长（学习统计保留）', () => {
    const harness = makeHarness('studianda-dashboard-keep-reading-');
    try {
      insertDocument(harness.db, 'doc-keep-reading', { pages: 10, currentPage: 3 });
      insertReading(harness.db, TODAY, 'doc-keep-reading', 125);
      // 彻底删除要求先进回收站（deleted=1），再按名称确认。
      harness.store.deleteDocument('doc-keep-reading');
      harness.store.purgeDocument('doc-keep-reading', 'doc-keep-reading.pdf');
      const row = harness.db
        .prepare('SELECT seconds FROM reading_minutes WHERE document_id = ?')
        .get('doc-keep-reading') as { seconds?: number } | undefined;
      expect(row?.seconds).toBe(125);
      const overview = dashboardOverview(harness.db, { now: NOW, days: 30 });
      expect(overview.today.seconds).toBe(125);
      // 文献本身已删除，但阅读时长仍在统计里。
      expect(overview.totals.documents).toBe(0);
    } finally {
      harness.close();
    }
  });
});
