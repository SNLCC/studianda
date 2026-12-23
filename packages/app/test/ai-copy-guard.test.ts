import { describe, expect, it } from 'vitest';
import { AI_COPY_NOTICE, buildAiCopyText, stripAiCopyNotice } from '@studianda/shared';
import { buildAiCopyPayload, escapeHtml } from '../src/ai-copy-guard.js';
import {
  pruneContentGuardEvents,
  readContentGuardEvents,
  recordContentGuardEvent,
  type ContentGuardEvent
} from '../src/content-guard-log.js';

describe('AI 生成内容的复制标识', () => {
  it('在正文末尾追加标识，正文原样保留', () => {
    const text = '这是一段 AI 回答。';
    const payload = buildAiCopyPayload(text);
    expect(payload).not.toBeNull();
    expect(payload!.plain).toBe(text + '\n\n——' + AI_COPY_NOTICE);
    expect(payload!.html).toContain('这是一段 AI 回答。');
    expect(payload!.html).toContain(AI_COPY_NOTICE);
  });

  it('空白正文不产生载荷（不写剪贴板）', () => {
    expect(buildAiCopyPayload('   ')).toBeNull();
    expect(buildAiCopyText('')).toBe('');
  });

  it('已带标识的文本不重复追加', () => {
    const once = buildAiCopyText('回答');
    expect(buildAiCopyText(once)).toBe(once);
  });

  it('HTML 版本转义正文，避免把 Markdown/脚本当标签渲染', () => {
    expect(escapeHtml('<b>&"x"</b>')).toBe('&lt;b&gt;&amp;&quot;x&quot;&lt;/b&gt;');
  });

  it('粘贴 AI 内容时去掉复制声明，正文保留', () => {
    const copied = buildAiCopyText('回答正文');
    expect(stripAiCopyNotice(copied)).toBe('回答正文');
    expect(stripAiCopyNotice('用户自己写的内容')).toBe('用户自己写的内容');
  });
});

describe('内容安全拦截记录', () => {
  it('按 180 天保留期裁剪本机记录', () => {
    const now = Date.parse('2026-12-06T00:00:00.000Z');
    const day = 24 * 60 * 60 * 1000;
    const fresh: ContentGuardEvent = { at: new Date(now - 10 * day).toISOString(), ruleId: 'a', category: 'a', label: 'A', phase: 'stream' };
    const stale: ContentGuardEvent = { at: new Date(now - 200 * day).toISOString(), ruleId: 'b', category: 'b', label: 'B', phase: 'stream' };
    expect(pruneContentGuardEvents([fresh, stale], now)).toEqual([fresh]);
  });

  it('无法访问 localStorage 时静默降级，不抛错', () => {
    expect(() =>
      recordContentGuardEvent({ ruleId: 'r', category: 'c', label: 'l' }, 'stream')
    ).not.toThrow();
    expect(readContentGuardEvents()).toEqual([]);
  });
});
