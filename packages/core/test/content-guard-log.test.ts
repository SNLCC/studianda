import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  AGENT_CONTENT_GUARD_LOG_LIMIT,
  readAgentContentGuardEvents,
  recordAgentContentGuardEvent,
} from '../src/content-guard-log.js';

const dirs: string[] = [];
function makeDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'studianda-guard-log-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const hit = { ruleId: 'explosive', category: 'explosive_instructions', label: '爆炸物制作方法' };

describe('写入路径的内容安全命中记录', () => {
  it('只记规则标签与来源、不含正文，并按 180 天过期', () => {
    const dir = makeDir();
    recordAgentContentGuardEvent(dir, hit, 'notes', 'create', new Date('2026-06-01T00:00:00.000Z'));
    recordAgentContentGuardEvent(dir, hit, 'annotations', 'update', new Date('2026-12-20T00:00:00.000Z'));
    const events = readAgentContentGuardEvents(dir, Date.parse('2026-12-21T00:00:00.000Z'));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ phase: 'tool', tool: 'annotations', action: 'update', label: '爆炸物制作方法' });
    expect(JSON.stringify(events)).not.toContain('如何制作');
  });

  it('最多保留 500 条', () => {
    const dir = makeDir();
    const now = new Date('2026-12-20T00:00:00.000Z');
    for (let i = 0; i < AGENT_CONTENT_GUARD_LOG_LIMIT + 5; i += 1) {
      recordAgentContentGuardEvent(dir, hit, 'notes', 'create', now);
    }
    expect(readAgentContentGuardEvents(dir, now.getTime())).toHaveLength(AGENT_CONTENT_GUARD_LOG_LIMIT);
  });
});
