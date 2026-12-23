import { describe, expect, it } from 'vitest';
import { messageFromCoreRow, messageToCoreRow } from '../src/QaChatPanel.js';

describe('用户消息的「引用原文」随历史往返（方案 A）', () => {
  it('quote 写入 Core 历史 meta，读回后仍在（气泡与历史恢复可见）', () => {
    const message = {
      id: 'm-1',
      role: 'user' as const,
      text: 'TEST-QUESTION-PLACEHOLDER-001？',
      quote: 'TEST-QUOTE-PLACEHOLDER-001：仅用于验证引用原文卡片与历史往返。'
    };
    const row = messageToCoreRow(message);
    const meta = row.meta as Record<string, unknown>;
    expect(meta.quote).toBe(message.quote);
    // 消息正文仍是用户的问题，不把选文混进问题文本。
    expect(row.text).toBe(message.text);
    const restored = messageFromCoreRow({
      id: row.id,
      role: row.role,
      text: row.text,
      created: '2026-12-16T00:00:00.000Z',
      meta: row.meta
    });
    expect(restored.role).toBe('user');
    expect(restored.text).toBe(message.text);
    expect(restored.quote).toBe(message.quote);
  });

  it('没有随消息发出选文时不写 quote（TEST-LEGACY-MESSAGE-PLACEHOLDER读回也没有该字段）', () => {
    const row = messageToCoreRow({ id: 'm-2', role: 'user', text: 'TEST-QUESTION-PLACEHOLDER-002' });
    expect((row.meta as Record<string, unknown>).quote).toBeUndefined();
    const restored = messageFromCoreRow({
      id: 'm-2',
      role: 'user',
      text: 'TEST-QUESTION-PLACEHOLDER-002',
      created: '2026-12-16T00:00:00.000Z',
      meta: {}
    });
    expect(restored.quote).toBeUndefined();
    // 历史里损坏/非字符串的 quote 按缺失处理，不报错。
    const corrupted = messageFromCoreRow({
      id: 'm-3',
      role: 'user',
      text: 'TEST-LEGACY-MESSAGE-PLACEHOLDER',
      created: '2026-12-16T00:00:00.000Z',
      meta: { quote: 123 }
    });
    expect(corrupted.quote).toBeUndefined();
  });
});

describe('消息的阅读账本字段随历史往返', () => {
  it('reads/readLedger 写入 Core meta，读回后保留并可归一化', () => {
    const message = {
      id: 'm-read-1',
      role: 'assistant' as const,
      text: 'TEST-CLAIM-PLACEHOLDER-001（第 3 页）。',
      reads: [{ documentId: 'doc-1', page: 3 }],
      readLedger: true
    };
    const row = messageToCoreRow(message);
    const meta = row.meta as Record<string, unknown>;
    expect(meta.reads).toEqual(message.reads);
    expect(meta.readLedger).toBe(true);
    const restored = messageFromCoreRow({
      id: row.id,
      role: row.role,
      text: row.text,
      created: '2026-12-19T00:00:00.000Z',
      meta: row.meta
    });
    expect(restored.reads).toEqual([{ documentId: 'doc-1', page: 3 }]);
    expect(restored.readLedger).toBe(true);
  });

  it('TEST-LEGACY-MESSAGE-PLACEHOLDER没有 reads/readLedger 时不补空字段；损坏/非法项安全丢弃', () => {
    const row = messageToCoreRow({ id: 'm-old', role: 'assistant', text: 'TEST-LEGACY-ANSWER-PLACEHOLDER' });
    expect((row.meta as Record<string, unknown>).reads).toBeUndefined();
    expect((row.meta as Record<string, unknown>).readLedger).toBeUndefined();
    const legacy = messageFromCoreRow({
      id: 'm-old',
      role: 'assistant',
      text: 'TEST-LEGACY-ANSWER-PLACEHOLDER',
      created: '2026-12-19T00:00:00.000Z',
      meta: {}
    });
    expect(legacy.reads).toBeUndefined();
    expect(legacy.readLedger).toBeUndefined();
    const corrupted = messageFromCoreRow({
      id: 'm-bad',
      role: 'assistant',
      text: 'TEST-CORRUPTED-RECORD-PLACEHOLDER',
      created: '2026-12-19T00:00:00.000Z',
      meta: {
        reads: [{ documentId: 'doc-1', page: 0 }, { documentId: '', page: 2 }, { documentId: 'doc-2', page: 4 }, { documentId: 'doc-2', page: 4 }],
        readLedger: 'yes'
      }
    });
    expect(corrupted.reads).toEqual([{ documentId: 'doc-2', page: 4 }]);
    expect(corrupted.readLedger).toBeUndefined();
  });
});
