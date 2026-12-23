/**
 * 诊断错误日志「最新现场优先」回归网：
 * - 当前日志 + 轮转文件都读；
 * - 先按时间过滤，再取最近 N 条，最后从最新往回累加字节；
 * - 超字节上限时丢弃更早的条目，但**最新一条一定保留**。
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ERROR_LOG_RETENTION,
  errorLogPath,
  readRecentErrorsLatest
} from '../src/error-log.js';

const DAY_MS = 24 * 60 * 60 * 1000;
/** 固定基准时间，避免测试受真实时钟与 7 天过滤窗口影响。 */
const BASE = Date.parse('2026-12-01T00:00:00.000Z');

let dataDir = '';

beforeEach(() => {
  dataDir = mkdtempSync(path.join(tmpdir(), 'studianda-error-log-latest-'));
});

afterEach(() => {
  rmSync(dataDir, { recursive: true, force: true });
});

function legacyLine(timestamp: number, message: string, context = 'GET /api/v1/test'): string {
  return `${JSON.stringify({
    timestamp: new Date(timestamp).toISOString(),
    context,
    message
  })}\n`;
}

function writeLog(file: string, lines: string[]): void {
  writeFileSync(file, lines.join(''), 'utf8');
}

function entryBytes(entry: unknown): number {
  return Buffer.byteLength(JSON.stringify(entry), 'utf8') + 1;
}

describe('readRecentErrorsLatest', () => {
  it('默认保留策略与 ERROR_LOG_RETENTION 一致', () => {
    expect(ERROR_LOG_RETENTION.maxEntries).toBe(500);
    expect(ERROR_LOG_RETENTION.maxBytes).toBe(2 * 1024 * 1024);
    expect(ERROR_LOG_RETENTION.maxAgeDays).toBe(7);
  });

  it('按时间过滤：超过 7 天的条目丢弃，最新条目在且按时间倒序', () => {
    writeLog(errorLogPath(dataDir), [
      legacyLine(BASE - 30 * DAY_MS, 'thirty days ago'),
      legacyLine(BASE - DAY_MS, 'yesterday'),
      legacyLine(BASE - 60_000, 'one minute ago')
    ]);
    const entries = readRecentErrorsLatest(dataDir, { now: BASE });
    expect(entries).toHaveLength(2);
    expect(entries[0]?.message).toBe('one minute ago');
    expect(entries[1]?.message).toBe('yesterday');
  });

  it('会同时读取轮转文件 application.log.1，旧条目不会突然消失', () => {
    writeLog(`${errorLogPath(dataDir)}.1`, [legacyLine(BASE - 120_000, 'rotated older')]);
    writeLog(errorLogPath(dataDir), [legacyLine(BASE - 60_000, 'current newer')]);
    const entries = readRecentErrorsLatest(dataDir, { now: BASE });
    expect(entries.map((entry) => entry.message)).toEqual(['current newer', 'rotated older']);
  });

  it('最近 500 条上限生效，且最新一条一定存在', () => {
    const lines: string[] = [];
    for (let index = 0; index < 600; index += 1) {
      lines.push(legacyLine(BASE - (600 - index) * 60_000, `entry ${index}`));
    }
    writeLog(errorLogPath(dataDir), lines);
    const entries = readRecentErrorsLatest(dataDir, { now: BASE });
    expect(entries).toHaveLength(500);
    expect(entries[0]?.message).toBe('entry 599');
    expect(entries[entries.length - 1]?.message).toBe('entry 100');
  });

  it('字节上限生效：从最新往回累加，超限即丢弃更早条目', () => {
    const lines: string[] = [];
    const longMessage = 'M'.repeat(500);
    for (let index = 0; index < 20; index += 1) {
      lines.push(legacyLine(BASE - (20 - index) * 60_000, `entry ${index} ${longMessage}`));
    }
    writeLog(errorLogPath(dataDir), lines);
    const maxBytes = 4096;
    const entries = readRecentErrorsLatest(dataDir, { now: BASE, maxBytes });
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.length).toBeLessThan(20);
    const total = entries.reduce((sum, entry) => sum + entryBytes(entry), 0);
    expect(total).toBeLessThanOrEqual(maxBytes);
    // 最新一条一定存在；被截断的是更早的条目。
    expect(entries[0]?.message).toContain('entry 19');
    const present = new Set(entries.map((entry) => entry.message));
    expect(present.has(`entry 0 ${longMessage}`)).toBe(false);
    expect(entries.some((entry) => (entry.message ?? '').includes('entry 18'))).toBe(true);
  });

  it('单条超过字节上限时仍保留最新一条现场（不丢最新）', () => {
    writeLog(errorLogPath(dataDir), [
      legacyLine(BASE - 60_000, 'older'),
      legacyLine(BASE, `newest ${'N'.repeat(2000)}`)
    ]);
    const entries = readRecentErrorsLatest(dataDir, { now: BASE, maxBytes: 256 });
    expect(entries).toHaveLength(1);
    expect(entries[0]?.message).toContain('newest');
  });

  it('损坏的行/没有时间戳的行被跳过，不影响其它条目', () => {
    writeLog(errorLogPath(dataDir), [
      'not json\n',
      `${JSON.stringify({ context: 'GET /x', message: 'no timestamp' })}\n`,
      legacyLine(BASE, 'valid')
    ]);
    const entries = readRecentErrorsLatest(dataDir, { now: BASE });
    expect(entries).toHaveLength(1);
    expect(entries[0]?.message).toBe('valid');
  });
});
