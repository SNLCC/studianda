import { describe, expect, it } from 'vitest';
import { parseAnswerModeRouteOutput } from '../src/server/agent-routes.js';

describe('parseAnswerModeRouteOutput（/agent/answer-mode 解析，导出供单测）', () => {
  it('接受 page/document/cross 作为可选 contextScope', () => {
    for (const scope of ['page', 'document', 'cross'] as const) {
      const parsed = parseAnswerModeRouteOutput(
        JSON.stringify({ mode: 'source-first', reason: '问题指向文献', contextScope: scope }),
        false
      );
      expect(parsed).toEqual({ mode: 'source-first', reason: '问题指向文献', contextScope: scope });
    }
  });

  it('缺失或非法 contextScope 丢弃，不影响 mode/reason/search 解析', () => {
    const invalid = parseAnswerModeRouteOutput(
      '```json\n{"mode":"open","reason":"允许补充","contextScope":"global","search":{"need":"yes","reason":"需外部事实","queries":["DeepSeek 定价"],"freshness":"month"}}\n```',
      true
    );
    expect(invalid).toEqual({
      mode: 'open',
      reason: '允许补充',
      search: { need: 'yes', reason: '需外部事实', queries: ['DeepSeek 定价'], freshness: 'month' }
    });
    expect(invalid && 'contextScope' in invalid).toBe(false);

    const missing = parseAnswerModeRouteOutput('{"mode":"only-source","reason":"只用文献"}', false);
    expect(missing).toEqual({ mode: 'only-source', reason: '只用文献' });
    expect(missing && 'contextScope' in missing).toBe(false);

    const emptyScope = parseAnswerModeRouteOutput('{"mode":"source-first","contextScope":""}', false);
    expect(emptyScope).toEqual({ mode: 'source-first', reason: '' });
  });

  it('保留既有 search 解析规则：联网不可用时丢弃；查询清理并封顶 3 条', () => {
    const raw = JSON.stringify({
      mode: 'source-first',
      reason: 'x',
      contextScope: 'cross',
      search: {
        need: 'maybe',
        reason: '  需要  联网  ',
        queries: ['  a  ', '', 3, 'b', 'c', 'd'],
        freshness: 'decade'
      }
    });
    expect(parseAnswerModeRouteOutput(raw, false)).toEqual({
      mode: 'source-first',
      reason: 'x',
      contextScope: 'cross'
    });
    expect(parseAnswerModeRouteOutput(raw, true)).toEqual({
      mode: 'source-first',
      reason: 'x',
      contextScope: 'cross',
      search: { need: 'optional', reason: '需要 联网', queries: ['a', 'b', 'c'], freshness: 'any' }
    });
  });

  it('无法解析或非法 mode 时返回 null（路由继续 502 回退）', () => {
    expect(parseAnswerModeRouteOutput('not json', false)).toBeNull();
    expect(parseAnswerModeRouteOutput('{"mode":"bad","reason":"x","contextScope":"page"}', true)).toBeNull();
    expect(parseAnswerModeRouteOutput('{"mode":"open"', true)).toBeNull();
    expect(parseAnswerModeRouteOutput('', true)).toBeNull();
  });
});
