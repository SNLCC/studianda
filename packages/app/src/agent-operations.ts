/**
 * Agent 变更记录的纯展示逻辑：标题、状态、相对时间。
 *
 * 数据来自 `GET /agent/operations`（Store.listAgentOperations）：
 * organize 变更集带 `before: ChangeItem[]` 与 `request.type`；笔记/批注写入带 before/after 快照。
 * 这里只做展示，权限校验与撤销判定仍在 Core。
 */
import type { AgentOperationInfo } from '@studianda/host';

const STATUS_LABELS: Record<string, string> = {
  applied: '已应用',
  pending_review: '待批准',
  pending: '处理中',
  undone: '已撤销',
  failed: '失败'
};

export function operationStatusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status;
}

const CHANGE_TYPE_LABELS: Record<string, string> = {
  tags: '标签',
  folder: '文件夹',
  metadata: '元数据'
};

const NOTE_ACTION_LABELS: Record<string, string> = {
  create: '新建笔记',
  update: '修改笔记',
  delete: '把笔记移入回收站',
  restore: '恢复笔记',
  set_tags: '修改笔记标签',
  move: '移动笔记'
};

const ANNOTATION_ACTION_LABELS: Record<string, string> = {
  create: '新建批注',
  update: '修改批注',
  delete: '删除批注',
  restore: '恢复批注'
};

/** 一条变更记录给用户看的主标题与副标题。 */
export function describeAgentOperation(op: AgentOperationInfo): { title: string; detail: string } {
  const request = (op.request ?? {}) as Record<string, unknown>;
  if (op.tool === 'organize' && op.action === 'apply') {
    const type = CHANGE_TYPE_LABELS[String(request.type ?? '')] ?? '文献信息';
    const count = Array.isArray(op.before) ? op.before.length : 0;
    return {
      title: '整理' + type,
      detail: count > 0 ? count + ' 篇文献' : '批量变更'
    };
  }
  if (op.tool === 'notes') {
    return { title: NOTE_ACTION_LABELS[op.action] ?? '笔记变更', detail: '' };
  }
  if (op.tool === 'annotations') {
    return { title: ANNOTATION_ACTION_LABELS[op.action] ?? '批注变更', detail: '' };
  }
  return { title: op.tool + ' · ' + op.action, detail: '' };
}

/** 超过 10 篇的整理变更会进入待批准状态，需要用户在这里确认。 */
export function canApplyOperation(op: AgentOperationInfo): boolean {
  return op.status === 'pending_review';
}

/** 只有已应用的变更可以撤销；已撤销/待批准的不显示撤销按钮。 */
export function canUndoOperation(op: AgentOperationInfo): boolean {
  return op.status === 'applied';
}

/** 相对时间：刚刚 / N 分钟前 / N 小时前 / N 天前；超过一周显示日期。 */
export function formatOperationTime(iso: string, now: number = Date.now()): string {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return '';
  const diff = Math.max(0, now - time);
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return Math.floor(diff / 60_000) + ' 分钟前';
  if (diff < 86_400_000) return Math.floor(diff / 3_600_000) + ' 小时前';
  if (diff < 7 * 86_400_000) return Math.floor(diff / 86_400_000) + ' 天前';
  return new Date(time).toLocaleDateString('zh-CN');
}
