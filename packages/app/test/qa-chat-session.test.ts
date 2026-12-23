// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { mostRecentSessionId } from '../src/QaChatPanel.js';

describe('Agent 会话恢复选择', () => {
  it('连接前没有当前会话时选择最近更新的旧会话，而不是空 id 新建', () => {
    expect(
      mostRecentSessionId([
        { id: 'older', updatedAt: '2026-12-14T01:00:00.000Z' },
        { id: 'latest', updatedAt: '2026-12-15T01:00:00.000Z' },
        { id: 'middle', updatedAt: '2026-12-14T12:00:00.000Z' }
      ])
    ).toBe('latest');
  });

  it('忽略空 id 与无更新时间条目之后的选择；完全没有旧会话时才返回空串', () => {
    expect(mostRecentSessionId([{ id: '' }, { id: 'saved' }])).toBe('saved');
    expect(mostRecentSessionId([])).toBe('');
    expect(mostRecentSessionId([{ id: '' }])).toBe('');
  });
});
