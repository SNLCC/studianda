import type { DocumentDetail } from '@studianda/shared';
import type { AgentDeps, AgentScope } from './types.js';

export type ChangeType = 'tags' | 'folder' | 'metadata';

export interface ChangeTarget {
  documentId: string;
  tags?: string[];
  folderId?: string;
  patch?: Record<string, unknown>;
}

export interface ChangeItem {
  documentId: string;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
}

export interface Changeset {
  type: ChangeType;
  changes: ChangeItem[];
  requiresReview: boolean;
}

const LIMIT = 20;
const METADATA_FIELDS = ['name', 'author', 'year', 'volume', 'issue', 'pageRange', 'docType'] as const;

function allowedDocumentIds(deps: AgentDeps, scope: AgentScope): Set<string> | null {
  if (scope.documentIds.length > 0) return new Set(scope.documentIds);
  if (scope.projectId) return new Set(deps.projectDocumentIds(scope.projectId));
  return null;
}

function assertAllowed(deps: AgentDeps, scope: AgentScope, documentId: string): void {
  const allowed = allowedDocumentIds(deps, scope);
  if (allowed && !allowed.has(documentId)) throw new Error('not_in_scope: document ' + documentId + ' is outside the shared scope');
}

function pickMetadata(document: DocumentDetail, patch: Record<string, unknown> | undefined, source: 'before' | 'after'): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of METADATA_FIELDS) {
    if (source === 'after') {
      if (patch && patch[field] !== undefined) out[field] = patch[field];
      else if (patch && field in patch) out[field] = '';
    } else {
      out[field] = (document as unknown as Record<string, unknown>)[field] ?? '';
    }
  }
  return out;
}

function parseType(value: unknown): ChangeType {
  if (value === 'tags' || value === 'folder' || value === 'metadata') return value;
  throw new Error('bad_request: changeType must be tags, folder or metadata');
}

function parseTargets(deps: AgentDeps, scope: AgentScope, value: unknown): ChangeTarget[] {
  if (!Array.isArray(value) || value.length === 0) throw new Error('bad_request: targets must be a non-empty array');
  if (value.length > LIMIT) throw new Error('bad_request: at most ' + LIMIT + ' documents per changeset');
  return value.map((raw) => {
    if (!raw || typeof raw !== 'object') throw new Error('bad_request: invalid target');
    const target = raw as Record<string, unknown>;
    const documentId = typeof target.documentId === 'string' ? target.documentId : '';
    if (!documentId) throw new Error('bad_request: target.documentId is required');
    assertAllowed(deps, scope, documentId);
    if (!deps.store.getDocument(documentId)) throw new Error('not_found: document not found');
    return target as unknown as ChangeTarget;
  });
}

export function buildChangeset(deps: AgentDeps, scope: AgentScope, typeValue: unknown, targetsValue: unknown): Changeset {
  if (scope.page !== null) throw new Error('not_in_scope: page-scoped grants cannot apply document-level changesets');
  const type = parseType(typeValue);
  const targets = parseTargets(deps, scope, targetsValue);
  const changes = targets.map((target) => {
    const document = deps.store.getDocument(target.documentId) as DocumentDetail;
    if (type === 'tags') {
      return {
        documentId: target.documentId,
        before: { tags: document.tags ?? [] },
        after: { tags: target.tags ?? [] },
      };
    }
    if (type === 'folder') {
      return {
        documentId: target.documentId,
        before: { folderId: document.folderId ?? '' },
        after: { folderId: target.folderId ?? '' },
      };
    }
    return {
      documentId: target.documentId,
      before: pickMetadata(document, undefined, 'before'),
      after: pickMetadata(document, target.patch ?? {}, 'after'),
    };
  });
  return { type, changes, requiresReview: changes.length > 10 };
}

function applyChange(deps: AgentDeps, type: ChangeType, change: ChangeItem, direction: 'after' | 'before'): void {
  const values = direction === 'after' ? change.after : change.before;
  if (type === 'tags') deps.store.setDocumentTags(change.documentId, Array.isArray(values.tags) ? values.tags as string[] : []);
  else if (type === 'folder') deps.store.updateDocument(change.documentId, { folderId: typeof values.folderId === 'string' ? values.folderId : '' });
  else deps.store.updateDocument(change.documentId, values as Parameters<AgentDeps['store']['updateDocument']>[1]);
}

export function applyChangeset(deps: AgentDeps, scope: AgentScope, typeValue: unknown, targetsValue: unknown): { operationId: string; changeset: Changeset; status: 'applied' | 'pending_review' } {
  const changeset = buildChangeset(deps, scope, typeValue, targetsValue);
  if (changeset.requiresReview) {
    const operationId = deps.store.withTransaction(() => {
      const op = deps.store.recordAgentOperation({
        agentName: scope.agentName,
        tool: 'organize',
        action: 'apply',
        status: 'pending_review',
        request: { type: changeset.type, targets: targetsValue },
        result: { requiresReview: true },
        before: changeset.changes,
        after: changeset.changes,
      });
      return op.id;
    });
    return { operationId, changeset, status: 'pending_review' };
  }
  const operationId = deps.store.withTransaction(() => {
    const op = deps.store.recordAgentOperation({
      agentName: scope.agentName,
      tool: 'organize',
      action: 'apply',
      status: 'pending',
      request: { type: changeset.type, targets: targetsValue },
      result: { requiresReview: false },
      before: changeset.changes,
      after: changeset.changes,
    });
    for (const change of changeset.changes) applyChange(deps, changeset.type, change, 'after');
    deps.store.markAgentOperationApplied(op.id);
    return op.id;
  });
  return { operationId, changeset, status: 'applied' };
}

export function approvePendingChangeset(deps: AgentDeps, operationId: string): { operationId: string; changeset: Changeset } {
  const operation = deps.store.getAgentOperation(operationId);
  if (!operation) throw new Error('not_found: operation not found');
  if (String(operation.tool) !== 'organize') throw new Error('bad_request: operation is not an organize changeset');
  if (operation.status !== 'pending_review') throw new Error('conflict: operation is not awaiting review');
  const request = operation.request as { type?: unknown } | undefined;
  const type = parseType(request?.type);
  const before = Array.isArray(operation.before) ? operation.before as ChangeItem[] : [];
  deps.store.withTransaction(() => {
    for (const change of before) applyChange(deps, type, change, 'after');
    deps.store.markAgentOperationApplied(operationId);
  });
  return { operationId, changeset: { type, changes: before, requiresReview: true } };
}

export function undoChangeset(deps: AgentDeps, scope: AgentScope, operationId: string): { operationId: string; restored: number } {
  const operation = deps.store.getAgentOperation(operationId);
  if (!operation) throw new Error('not_found: operation not found');
  if (operation.agentName !== scope.agentName) throw new Error('not_in_scope: operation belongs to another agent');
  if (operation.status === 'undone') throw new Error('conflict: operation already undone');
  const before = Array.isArray(operation.before) ? operation.before as ChangeItem[] : [];
  if (before.length === 0) throw new Error('conflict: operation has no before snapshot');
  const type = (operation.request as { type?: unknown } | undefined)?.type;
  const changeType = parseType(type);
  deps.store.withTransaction(() => {
    for (const change of before) applyChange(deps, changeType, change, 'before');
    deps.store.markAgentOperationUndone(operationId);
  });
  return { operationId, restored: before.length };
}

function undoNoteOperation(deps: AgentDeps, operation: Record<string, unknown>): void {
  const before = operation.before as Record<string, unknown> | undefined;
  const after = operation.after as Record<string, unknown> | undefined;
  const action = String(operation.action ?? '');
  const request = operation.request as Record<string, unknown> | undefined;
  const id = String(after?.id ?? before?.id ?? request?.id ?? '');
  if (!id) throw new Error('conflict: note operation has no id');
  if (action === 'create') deps.store.deleteNote(id);
  else if (action === 'update') {
    const patch: Record<string, unknown> = {};
    for (const key of ['page', 'quote', 'content', 'folderPath', 'tags', 'ideaStatus', 'ideaConverted']) {
      if (before && before[key] !== undefined) patch[key] = before[key];
    }
    deps.store.updateNote(id, patch as never);
  } else if (action === 'delete') deps.store.restoreNote(id);
  else if (action === 'restore') deps.store.deleteNote(id);
  else throw new Error('conflict: unsupported note undo action');
}

function undoAnnotationOperation(deps: AgentDeps, operation: Record<string, unknown>): void {
  const before = operation.before as Record<string, unknown> | undefined;
  const after = operation.after as Record<string, unknown> | undefined;
  const action = String(operation.action ?? '');
  const documentId = String(before?.documentId ?? after?.documentId ?? '');
  const request = operation.request as Record<string, unknown> | undefined;
  const id = String(after?.id ?? before?.id ?? request?.id ?? '');
  if (!id || !documentId) throw new Error('conflict: annotation operation has no id/document');
  if (action === 'create') deps.store.deleteAnnotation(id);
  else if (action === 'update') {
    const patch: Record<string, unknown> = {};
    for (const key of ['content', 'quote']) if (before && before[key] !== undefined) patch[key] = before[key];
    deps.store.updateAnnotation(id, patch as never);
  } else if (action === 'delete') deps.store.restoreAnnotation(id);
  else if (action === 'restore') deps.store.deleteAnnotation(id);
  else throw new Error('conflict: unsupported annotation undo action');
}

/** Undo any audited agent operation: changeset or direct note/annotation write. */
export function undoOperation(deps: AgentDeps, scope: AgentScope, operationId: string): { operationId: string; restored: number } {
  const operation = deps.store.getAgentOperation(operationId);
  if (!operation) throw new Error('not_found: operation not found');
  if (operation.agentName !== scope.agentName) throw new Error('not_in_scope: operation belongs to another agent');
  if (operation.status === 'undone') throw new Error('conflict: operation already undone');
  const tool = String(operation.tool ?? '');
  if (tool === 'notes') {
    deps.store.withTransaction(() => {
      undoNoteOperation(deps, operation);
      deps.store.markAgentOperationUndone(operationId);
    });
    return { operationId, restored: 1 };
  }
  if (tool === 'annotations') {
    deps.store.withTransaction(() => {
      undoAnnotationOperation(deps, operation);
      deps.store.markAgentOperationUndone(operationId);
    });
    return { operationId, restored: 1 };
  }
  return undoChangeset(deps, scope, operationId);
}
