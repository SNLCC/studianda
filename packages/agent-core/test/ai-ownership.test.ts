import { describe, expect, it, vi } from 'vitest';
import { AgentScopeStore } from '../src/scope.js';
import { runAgentTool } from '../src/registry.js';
import type { AgentDeps, AgentStore } from '../src/types.js';

const userNote = { id: 'n-user', documentId: 'd1', page: 1, quote: '', content: 'mine', origin: 'user', agentName: '', kind: 'idea', ideaStatus: 'inbox' };
const aiNote = { id: 'n-ai', documentId: 'd1', page: 1, quote: '', content: 'agent', origin: 'ai', agentName: 'dsh' };
const legacyNote = { id: 'n-legacy', documentId: 'd1', page: 1, quote: '', content: 'old', origin: undefined };
const userAnnotation = { id: 'a-user', documentId: 'd1', page: 1, quote: '', content: 'mine', origin: 'user' };
const aiAnnotation = { id: 'a-ai', documentId: 'd1', page: 1, quote: '', content: 'agent', origin: 'ai', agentName: 'dsh' };

function fixture(records: { notes?: Array<Record<string, unknown>>; annotations?: Array<Record<string, unknown>> } = {}) {
  const notes = new Map((records.notes ?? [userNote, aiNote, legacyNote]).map((note) => [String(note.id), { ...note, deleted: false }]));
  const annotations = new Map((records.annotations ?? [userAnnotation, aiAnnotation]).map((item) => [String(item.id), { ...item, deleted: false }]));
  const updateNote = vi.fn((id: string, input: Record<string, unknown>) => {
    const next = { ...notes.get(id), ...input };
    notes.set(id, next);
    return next;
  });
  const deleteNote = vi.fn((id: string) => { notes.get(id)!.deleted = true; });
  const restoreNote = vi.fn((id: string) => { notes.get(id)!.deleted = false; });
  const setNoteTags = vi.fn((_id: string, tags: string[]) => ({ ok: true, tags }));
  const moveNoteToFolder = vi.fn(() => ({ ok: true }));
  const updateAnnotation = vi.fn((id: string, input: Record<string, unknown>) => ({ ...annotations.get(id), ...input }));
  const deleteAnnotation = vi.fn((id: string) => { annotations.get(id)!.deleted = true; });
  const restoreAnnotation = vi.fn((id: string) => { annotations.get(id)!.deleted = false; });
  const recordAgentOperation = vi.fn(() => ({ id: 'op1' }));
  const store = {
    getDocument: (id: string) => (id === 'd1' ? { id: 'd1', pages: 10, currentPage: 4, tags: [] } : null),
    getNote: (id: string, includeDeleted = false) => {
      const note = notes.get(id);
      return note && (includeDeleted || !note.deleted) ? note : null;
    },
    updateNote,
    deleteNote,
    restoreNote,
    setNoteTags,
    moveNoteToFolder,
    listAnnotations: (documentId: string, trash = false) => (documentId === 'd1' ? [...annotations.values()].filter((item) => item.deleted === trash) : []),
    updateAnnotation,
    deleteAnnotation,
    restoreAnnotation,
    recordAgentOperation,
  } as unknown as AgentStore;
  const deps = { store, version: 'test' } as unknown as AgentDeps;
  const scope = new AgentScopeStore().request({ agentName: 'dsh', documentIds: ['d1'], caps: ['write'] });
  return { deps, scope, updateNote, deleteNote, restoreNote, setNoteTags, moveNoteToFolder, updateAnnotation, deleteAnnotation, restoreAnnotation, recordAgentOperation };
}

describe('agent ownership: only origin=ai rows may be changed', () => {
  it.each([
    ['delete', { id: 'n-user' }],
    ['restore', { id: 'n-user' }],
    ['set_tags', { id: 'n-user', tags: ['hack'] }],
    ['move', { id: 'n-user', folderPath: 'hack' }],
  ])('rejects notes.%s on a user row without writing or auditing', async (action, args) => {
    const f = fixture();
    const result = await runAgentTool(f.deps, f.scope, 'notes', action, args);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('not_ai_owned');
      expect(result.error.message).toContain('origin=\'ai\'');
    }
    for (const fn of [f.updateNote, f.deleteNote, f.restoreNote, f.setNoteTags, f.moveNoteToFolder, f.recordAgentOperation]) {
      expect(fn).not.toHaveBeenCalled();
    }
  });

  it('allows the assistant to organize and write back a user-owned inspiration, promoting it to visible AI provenance', async () => {
    const f = fixture();
    const result = await runAgentTool(f.deps, f.scope, 'notes', 'update', { id: 'n-user', content: 'TEST-AGENT-ORGANIZED-IDEA-PLACEHOLDER' });
    expect(result.ok).toBe(true);
    expect(f.updateNote).toHaveBeenCalledTimes(1);
    expect(f.updateNote.mock.calls[0]?.[0]).toBe('n-user');
    expect(f.updateNote.mock.calls[0]?.[1]).toMatchObject({
      content: 'TEST-AGENT-ORGANIZED-IDEA-PLACEHOLDER',
      origin: 'ai',
      agentName: 'dsh',
    });
    expect(f.recordAgentOperation).toHaveBeenCalledTimes(1);
    if (result.ok) expect(result.data).toMatchObject({ origin: 'ai', agentName: 'dsh' });
  });

  it.each([
    ['update', { documentId: 'd1', id: 'a-user', content: 'hack' }],
    ['delete', { documentId: 'd1', id: 'a-user' }],
    ['restore', { documentId: 'd1', id: 'a-user' }],
  ])('rejects annotations.%s on a user annotation without writing or auditing', async (action, args) => {
    const f = fixture();
    const result = await runAgentTool(f.deps, f.scope, 'annotations', action, args);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('not_ai_owned');
    for (const fn of [f.updateAnnotation, f.deleteAnnotation, f.restoreAnnotation, f.recordAgentOperation]) {
      expect(fn).not.toHaveBeenCalled();
    }
  });

  it('promotes legacy rows with no origin on AI write-back instead of silently keeping them unlabeled', async () => {
    const f = fixture();
    const result = await runAgentTool(f.deps, f.scope, 'notes', 'update', { id: 'n-legacy', content: 'hack' });
    expect(result.ok).toBe(true);
    expect(f.updateNote.mock.calls[0]?.[1]).toMatchObject({ origin: 'ai', agentName: 'dsh' });
  });

  it('still allows an agent to update, tag, move, delete and restore its own AI-layer notes', async () => {
    const f = fixture();
    for (const [action, args] of [
      ['update', { id: 'n-ai', content: 'redacted by agent' }],
      ['set_tags', { id: 'n-ai', tags: ['agent'] }],
      ['move', { id: 'n-ai', folderPath: 'inbox/agent' }],
      ['delete', { id: 'n-ai' }],
      ['restore', { id: 'n-ai' }],
    ] as const) {
      const result = await runAgentTool(f.deps, f.scope, 'notes', action, args);
      expect(result.ok).toBe(true);
    }
    expect(f.updateNote).toHaveBeenCalledTimes(1);
    expect(f.setNoteTags).toHaveBeenCalledTimes(1);
    expect(f.moveNoteToFolder).toHaveBeenCalledTimes(1);
    expect(f.deleteNote).toHaveBeenCalledTimes(1);
    expect(f.restoreNote).toHaveBeenCalledTimes(1);
    expect(f.recordAgentOperation).toHaveBeenCalledTimes(5);
  });

  it('still allows an agent to update, delete and restore its own AI-layer annotations', async () => {
    const f = fixture();
    for (const [action, args] of [
      ['update', { documentId: 'd1', id: 'a-ai', content: 'refreshed' }],
      ['delete', { documentId: 'd1', id: 'a-ai' }],
      ['restore', { documentId: 'd1', id: 'a-ai' }],
    ] as const) {
      const result = await runAgentTool(f.deps, f.scope, 'annotations', action, args);
      expect(result.ok).toBe(true);
    }
    expect(f.updateAnnotation).toHaveBeenCalledTimes(1);
    expect(f.deleteAnnotation).toHaveBeenCalledTimes(1);
    expect(f.restoreAnnotation).toHaveBeenCalledTimes(1);
    expect(f.recordAgentOperation).toHaveBeenCalledTimes(3);
  });
});
