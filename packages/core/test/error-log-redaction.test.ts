import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { appendErrorLog, readRecentErrors, redactSensitive } from '../src/error-log.js';

const dataDir = mkdtempSync(path.join(tmpdir(), 'studianda-error-log-'));
const secret = 'SECRET_TOKEN_1234567890';
// 用拼接构造"像 API key 的假串"：源码里不出现完整的 key 字面量，
// 既避免被密钥扫描器误报，也保持"验证日志会打码 key"这个测试目的。
const fakeKey = `${'sk'}-${'abcd'.repeat(4)}`;

afterAll(() => {
  rmSync(dataDir, { recursive: true, force: true });
});

describe('redactSensitive（纵深防御）', () => {
  it('打码 URL 查询串、请求头、厂商密钥与 JSON 字段', () => {
    const text = [
      `GET /api/v1/notes/events?token=${secret}&x=1`,
      `Authorization: Bearer abcdefghijklmnop`,
      `x-studianda-token: ${secret}`,
      fakeKey,
      'Zotero-API-Key: 0123456789abcdef0123456789abcdef',
      'x-api-key: another-secret-value',
      `"token":"${secret}"`
    ].join(' ');
    const redacted = redactSensitive(text);
    expect(redacted).not.toContain(secret);
    expect(redacted).not.toContain('abcdefghijklmnop');
    expect(redacted).not.toContain(fakeKey);
    expect(redacted).not.toContain('0123456789abcdef0123456789abcdef');
    expect(redacted).not.toContain('another-secret-value');
    expect(redacted).toContain('[redacted]');
  });

  it('打码非查询串位置的复合键名（webdav_password= / service_key: / zotero.api_key=）', () => {
    const composite = [
      `webdav_password=${secret}`,
      `service_key: ${secret}`,
      `zotero.api_key=${fakeKey}`,
      `parsing.service_key=${secret}`,
      `"service_key":"${secret}"`
    ].join(' ');
    const redacted = redactSensitive(composite);
    expect(redacted).not.toContain(secret);
    expect(redacted).not.toContain(fakeKey);
    expect(redacted).toContain('webdav_password=[redacted]');
    expect(redacted).toContain('service_key: [redacted]');
  });

  it('不误伤普通键值（token_budget= / operation= / 路径）', () => {
    const benign = 'token_budget=4096 operation=read path=C:\\Users\\me\\doc.pdf';
    expect(redactSensitive(benign)).toBe(benign);
  });
});

describe('error log whitelist', () => {
  it('新日志不写 message/查询串，错误只留白名单字段', () => {
    appendErrorLog(
      dataDir,
      `GET /api/v1/notes/events?token=${secret}&x=1`,
      new Error(
        `Authorization: Bearer abcdefghijklmnop x-studianda-token: ${secret} ${fakeKey} ` +
          `Zotero-API-Key: 0123456789abcdef0123456789abcdef x-api-key: another-secret-value ` +
          `"token":"${secret}"`
      ),
      'req-1'
    );

    const raw = readFileSync(path.join(dataDir, 'application.log'), 'utf8');
    expect(raw).not.toContain(secret);
    expect(raw).not.toContain('abcdefghijklmnop');
    expect(raw).not.toContain(fakeKey);
    expect(raw).not.toContain('0123456789abcdef0123456789abcdef');
    expect(raw).not.toContain('another-secret-value');
    expect(raw).not.toContain('"message"');
    // 查询串整段丢弃，只留 route。
    expect(raw).toContain('route=/api/v1/notes/events');
    expect(raw).toContain('"requestId":"req-1"');

    const entries = readRecentErrors(dataDir);
    expect(entries.length).toBe(1);
    const entry = entries[0]!;
    expect(entry.context).toBe('method=GET route=/api/v1/notes/events');
    expect(entry.requestId).toBe('req-1');
    expect(entry.message).toBeUndefined();
    expect(entry.error?.name).toBe('Error');
    expect(entry.error?.stack.every((frame) => /^(packages|apps)\//.test(frame))).toBe(true);
    expect(JSON.stringify(entry)).not.toContain(secret);
  });

  it('读取历史自由文本日志时仍脱敏（兼容旧格式）', () => {
    const legacyDir = mkdtempSync(path.join(tmpdir(), 'studianda-error-log-legacy-'));
    try {
      writeFileSync(
        path.join(legacyDir, 'application.log'),
        `${JSON.stringify({
          timestamp: new Date().toISOString(),
          context: `GET /api/v1/legacy?token=${secret}`,
          message: `Authorization: Bearer abcdefghijklmnop ${fakeKey}`
        })}\n`,
        'utf8'
      );
      const entries = readRecentErrors(legacyDir);
      expect(entries.length).toBe(1);
      expect(entries[0]?.context).not.toContain(secret);
      expect(entries[0]?.message).not.toContain('abcdefghijklmnop');
      expect(entries[0]?.message).not.toContain(fakeKey);
      expect(JSON.stringify(entries)).toContain('[redacted]');
    } finally {
      rmSync(legacyDir, { recursive: true, force: true });
    }
  });
});
