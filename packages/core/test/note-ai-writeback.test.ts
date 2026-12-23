import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { Store } from '../src/store.js';

const root = mkdtempSync(join(tmpdir(), 'studianda-note-ai-writeback-'));
const store = new Store(root);

afterAll(() => {
  store.close?.();
  rmSync(root, { recursive: true, force: true });
});

describe('AI write-back provenance for user-owned inspirations', () => {
  it('promotes origin to ai, records agentName, and cannot be downgraded back to user', () => {
    const idea = store.createNote({ documentId: '', page: 0, quote: '', content: 'TEST-USER-IDEA-PLACEHOLDER', origin: 'user', kind: 'idea' });
    expect(idea.origin).toBe('user');
    expect(idea.agentName ?? '').toBe('');

    // 研究助手整理原有用户灵感并写回：store 接收 origin=ai + agentName。
    const updated = store.updateNote(idea.id, { content: 'TEST-AGENT-ORGANIZED-IDEA-PLACEHOLDER', origin: 'ai', agentName: 'research-agent' });
    expect(updated.origin).toBe('ai');
    expect(updated.agentName).toBe('research-agent');

    // 列表与回收站外的读取都带 AI 来源和执行者，UI 才能显示 AI 标识。
    const listed = store.listIdeas('', 50).items.find((item) => item.id === idea.id);
    expect(listed).toMatchObject({ origin: 'ai', agentName: 'research-agent', kind: 'idea' });

    // 之后用户编辑不传 origin：已有 AI 来源不可被降级/去标识。
    const userEdited = store.updateNote(idea.id, { content: 'TEST-USER-EDITED-AFTER-AI-PLACEHOLDER' });
    expect(userEdited.origin).toBe('ai');
    expect(userEdited.agentName).toBe('research-agent');
  });
});
