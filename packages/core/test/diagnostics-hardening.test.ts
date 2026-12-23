/**
 * 诊断加固（P1-3）回归网：
 * - safeContext / safeErrorFields 是**白名单**：敏感值、绝对路径、超长 message 不进日志；
 * - 诊断包（zip）里不含密钥/绝对路径/正文，且最新现场一定在（最新优先截断）；
 * - 崩溃恢复：上次 running 改判 error 计数，并补一条 previous_session_unfinished（幂等）；
 * - 诊断包 README 写明保留策略。
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { strFromU8, unzipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createDiagnosticsPackage,
  generateDiagnostics,
  recoverPreviousSession
} from '../src/diagnostics.js';
import {
  appendErrorLog,
  ERROR_LOG_RETENTION,
  safeContext,
  safeErrorFields
} from '../src/error-log.js';
import { Store } from '../src/store.js';

const SECRET = 'SECRET_TOKEN_1234567890';
/** 拼接构造绝对路径：源码里不出现完整路径字面量，避免被误认为真实路径。 */
const WINDOWS_PATH = ['C:', 'Users', 'alice', 'private.pdf'].join('\\');

/** 通过私有 db 写入一条 running 任务记录（诊断只读统计的输入）。 */
interface InsertableStore {
  db: {
    prepare: (sql: string) => { run: (...args: unknown[]) => unknown };
  };
}

function insertReadingTask(store: Store, task: string, payload: unknown): void {
  const raw = store as unknown as InsertableStore;
  raw.db
    .prepare('INSERT INTO reading_tasks(task, payload, documents, updated) VALUES (?, ?, ?, ?)')
    .run(task, JSON.stringify(payload), '[]', Date.now());
}

describe('safeContext 白名单', () => {
  it('只保留白名单字段，丢弃 message/cause/body 与绝对路径', () => {
    const safe = safeContext({
      feature: 'ocr',
      provider: 'openai',
      documentId: 'doc-1',
      page: 3,
      message: '正文与密钥 SECRET',
      cause: 'cause',
      body: 'body',
      path: WINDOWS_PATH,
      operation: '/home/alice/secret.txt'
    });
    expect(safe).toEqual({
      feature: 'ocr',
      provider: 'openai',
      documentId: 'doc-1',
      page: '3'
    });
    expect(JSON.stringify(safe)).not.toContain('SECRET');
    expect(JSON.stringify(safe)).not.toContain('alice');
  });

  it('字符串上下文拆成 method/route，查询串整段丢弃', () => {
    expect(safeContext(`POST /api/v1/documents/x/ocr?token=${SECRET}`)).toEqual({
      method: 'POST',
      route: '/api/v1/documents/x/ocr'
    });
    expect(safeContext('mask:rebuild')).toEqual({ operation: 'mask:rebuild' });
    // 自由文本/绝对路径整体丢弃，不猜测截断。
    expect(safeContext(WINDOWS_PATH)).toEqual({});
    expect(safeContext('含有正文的失败说明')).toEqual({});
  });
});

describe('safeErrorFields 白名单', () => {
  it('只序列化 name/code/status 与本仓库相对栈帧，不含 message/cause', () => {
    const error = Object.assign(new Error(`failed ${SECRET} ${WINDOWS_PATH}`), {
      code: 'E_OCR_FAIL',
      statusCode: 502,
      cause: new Error(`cause ${SECRET}`)
    });
    const fields = safeErrorFields(error);
    expect(fields.name).toBe('Error');
    expect(fields.code).toBe('E_OCR_FAIL');
    expect(fields.status).toBe(502);
    expect(fields.stack.length).toBeLessThanOrEqual(8);
    for (const frame of fields.stack) {
      expect(frame).toMatch(/^(packages|apps)\//);
    }
    const serialized = JSON.stringify(fields);
    expect(serialized).not.toContain(SECRET);
    expect(serialized).not.toContain('alice');
    expect(serialized).not.toContain('cause');
  });

  it('栈帧最多 8 帧', () => {
    function frame1(): never {
      return frame2();
    }
    function frame2(): never {
      return frame3();
    }
    function frame3(): never {
      return frame4();
    }
    function frame4(): never {
      return frame5();
    }
    function frame5(): never {
      return frame6();
    }
    function frame6(): never {
      return frame7();
    }
    function frame7(): never {
      return frame8();
    }
    function frame8(): never {
      return frame9();
    }
    function frame9(): never {
      return frame10();
    }
    function frame10(): never {
      return frame11();
    }
    function frame11(): never {
      return frame12();
    }
    function frame12(): never {
      throw new Error('deep stack');
    }
    let caught: unknown = null;
    try {
      frame1();
    } catch (error) {
      caught = error;
    }
    const fields = safeErrorFields(caught);
    expect(fields.stack.length).toBe(8);
  });
});

describe('崩溃恢复与诊断包', () => {
  let dataDir = '';
  let restartedStore: Store | null = null;

  beforeEach(() => {
    dataDir = mkdtempSync(path.join(tmpdir(), 'studianda-diagnostics-hardening-'));
    // Store 持有实例互斥锁，不能同时开两个；用“正常关闭后把 clean_shutdown 改回 0”
    // 模拟上一次进程崩溃/强杀。
    const clean = new Store(dataDir);
    clean.close();
    const raw = new DatabaseSync(path.join(dataDir, 'reader.sqlite3'));
    try {
      raw.prepare("UPDATE schema_meta SET value = '0' WHERE key = 'clean_shutdown'").run();
    } finally {
      raw.close();
    }
    // 重新启动：读到上次关闭标记 0，integrityOnStartup() 非 null。
    restartedStore = new Store(dataDir);
  });

  afterEach(() => {
    try {
      restartedStore?.close();
    } catch {
      // 忽略关闭失败
    }
    rmSync(dataDir, { recursive: true, force: true });
  });

  it('上次会话未正常结束时补 previous_session_unfinished 且幂等，running 改判 error 统计', () => {
    const store = restartedStore!;
    expect(store.integrityOnStartup()).not.toBeNull();
    insertReadingTask(store, 'translation-job:doc-1', { status: 'running' });
    insertReadingTask(store, 'translation-job:doc-2', { status: 'done' });

    const first = recoverPreviousSession(store);
    expect(first.previousSessionUnfinished).toBe(true);
    expect(first.recoveredRunningTasks).toBe(1);
    expect(first.markerAdded).toBe(true);

    // 幂等：最近 7 天内已有标记就不重复写。
    const second = recoverPreviousSession(store);
    expect(second.markerAdded).toBe(false);
    expect(second.recoveredRunningTasks).toBe(1);

    const report = generateDiagnostics(store, { name: '勘读', version: '0.0.0-test' });
    expect(report.session.previousSessionUnfinished).toBe(true);
    expect(report.session.recoveredRunningTasks).toBe(1);
    expect(report.session.retention).toEqual({
      maxEntries: ERROR_LOG_RETENTION.maxEntries,
      maxBytes: ERROR_LOG_RETENTION.maxBytes,
      maxAgeDays: ERROR_LOG_RETENTION.maxAgeDays
    });
    // running 改判 error：失败任务分类里出现「上次会话未正常结束」。
    expect(report.failedTasks.some((item) => item.category === '上次会话未正常结束')).toBe(true);
    expect(report.recentErrors[0]?.context).toContain('previous_session_unfinished');
  });

  it('诊断包不含敏感值/绝对路径/超长 message，最新一条一定在，README 写明保留策略', () => {
    const store = restartedStore!;
    // 先做一次崩溃恢复，避免生成包时补的标记抢在“最新一条”前面（测试可断言顺序）。
    recoverPreviousSession(store);
    const longMessage = 'L'.repeat(60_000);
    appendErrorLog(
      store.dataDir,
      `GET /api/v1/documents/x/page?token=${SECRET}`,
      new Error(`${SECRET} ${WINDOWS_PATH} ${longMessage}`),
      'req-42'
    );

    const created = createDiagnosticsPackage(store, { name: '勘读', version: '0.0.0-test' });
    const entries = unzipSync(new Uint8Array(readFileSync(created.path)));
    const names = Object.keys(entries);
    expect(names).toContain('diagnostics.json');
    expect(names).toContain('recent-errors.json');
    expect(names).toContain('README.txt');

    const reportJson = strFromU8(entries['diagnostics.json']!);
    const recentJson = strFromU8(entries['recent-errors.json']!);
    const readme = strFromU8(entries['README.txt']!);
    const logTail = entries['logs/application.log']
      ? strFromU8(entries['logs/application.log']!)
      : '';
    const all = `${reportJson}\n${recentJson}\n${readme}\n${logTail}`;
    expect(all).not.toContain(SECRET);
    expect(all).not.toContain(WINDOWS_PATH);
    expect(all).not.toContain('alice');
    expect(all).not.toContain(longMessage);

    // 白名单日志：有 requestId + route，没有自由文本 message。
    const recent = JSON.parse(recentJson) as Array<{
      context: string;
      requestId?: string;
      error?: { name?: string; code?: string };
    }>;
    expect(recent.length).toBeLessThanOrEqual(ERROR_LOG_RETENTION.maxEntries);
    expect(recent[0]?.requestId).toBe('req-42');
    expect(recentJson).not.toContain('"message"');

    // 报告内的最新错误同样是刚才那条（最新优先）。
    expect(JSON.parse(reportJson).session.previousSessionUnfinished).toBe(true);
    expect(JSON.parse(reportJson).recentErrors[0]?.requestId).toBe('req-42');

    // README 写清保留策略与“不含什么”。
    expect(readme).toContain('500');
    expect(readme).toContain('2 MiB');
    expect(readme).toContain('7 天');
    expect(readme).toContain('previous_session_unfinished');
    expect(readme).toContain('不包含');
  });
});
