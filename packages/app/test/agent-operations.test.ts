import { describe, expect, it } from 'vitest';
import type { AgentOperationInfo } from '@studianda/host';
import {
  canApplyOperation,
  canUndoOperation,
  describeAgentOperation,
  formatOperationTime,
  operationStatusLabel
} from '../src/agent-operations.js';

const base: AgentOperationInfo = {
  id: 'op-1',
  agentName: 'test-agent-workspace',
  tool: 'organize',
  action: 'apply',
  status: 'applied',
  created: '2026-12-04T00:00:00.000Z'
};

describe('describeAgentOperation', () => {
  it('summarizes an organize changeset with its type and document count', () => {
    const op: AgentOperationInfo = {
      ...base,
      request: { type: 'tags', targets: [] },
      before: [{}, {}, {}]
    };
    expect(describeAgentOperation(op)).toEqual({ title: '整理标签', detail: '3 篇文献' });
  });

  it('falls back to 文献信息 when the changeset type is missing', () => {
    expect(describeAgentOperation({ ...base, request: {} })).toEqual({
      title: '整理文献信息',
      detail: '批量变更'
    });
  });

  it('labels note operations by action', () => {
    expect(describeAgentOperation({ ...base, tool: 'notes', action: 'create' }).title).toBe('新建笔记');
    expect(describeAgentOperation({ ...base, tool: 'notes', action: 'move' }).title).toBe('移动笔记');
  });

  it('labels annotation operations by action', () => {
    expect(describeAgentOperation({ ...base, tool: 'annotations', action: 'update' }).title).toBe('修改批注');
  });

  it('falls back to tool · action for unknown operations', () => {
    expect(describeAgentOperation({ ...base, tool: 'compute', action: 'start' })).toEqual({
      title: 'compute · start',
      detail: ''
    });
  });
});

describe('operation status helpers', () => {
  it('maps known statuses to Chinese labels and keeps unknown ones', () => {
    expect(operationStatusLabel('applied')).toBe('已应用');
    expect(operationStatusLabel('pending_review')).toBe('待批准');
    expect(operationStatusLabel('weird')).toBe('weird');
  });

  it('only offers apply for pending review and undo for applied operations', () => {
    expect(canApplyOperation({ ...base, status: 'pending_review' })).toBe(true);
    expect(canApplyOperation({ ...base, status: 'applied' })).toBe(false);
    expect(canUndoOperation({ ...base, status: 'applied' })).toBe(true);
    expect(canUndoOperation({ ...base, status: 'pending_review' })).toBe(false);
    expect(canUndoOperation({ ...base, status: 'undone' })).toBe(false);
  });
});

describe('formatOperationTime', () => {
  const now = Date.parse('2026-12-04T12:00:00.000Z');

  it('uses relative units within the first week', () => {
    expect(formatOperationTime('2026-12-04T11:59:30.000Z', now)).toBe('刚刚');
    expect(formatOperationTime('2026-12-04T11:55:00.000Z', now)).toBe('5 分钟前');
    expect(formatOperationTime('2026-12-04T09:00:00.000Z', now)).toBe('3 小时前');
    expect(formatOperationTime('2026-12-02T12:00:00.000Z', now)).toBe('2 天前');
  });

  it('falls back to a date after a week and ignores invalid input', () => {
    const older = formatOperationTime('2026-11-01T00:00:00.000Z', now);
    expect(older).not.toBe('');
    expect(older.includes('前')).toBe(false);
    expect(formatOperationTime('not-a-date', now)).toBe('');
  });
});
