import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import {
  API_PREFIX,
  typesetProfileDiffRows,
  type TypesetTemplateApplyOptions,
  type WordAddinQueuedAction,
  type WordAddinQueuedActionCheck
} from '@studianda/shared';
import type { Store } from '../store.js';
import { badRequest, notFound } from './http.js';
import { getTypesetProfileRecord } from './typeset-profile-store.js';
import { materializeTypesetProfile } from './typeset-profile-materialize.js';
import { typesetTemplateFile } from './typeset-template-store.js';
import { parseDocumentFormatSnapshot } from './word-addin-routes.js';

/**
 * Word 侧「待执行队列」（P2）：
 * agent 说一句话 → Core 排队 → Word 加载项在事件/轮询时取到 → 弹确认 → 用现有排版库套用通道执行。
 *
 * 队列只在 Core 内存里（和 word-addin 请求一致）：Core 重启就清空，避免「幽灵任务」在新会话被执行。
 * 加载项拿到待办时，这里已经把规格物化成模板并算好差异，Word 端只负责确认 + 套用 + 回报结果。
 */

const MAX_ACTIONS = 20;
const ACTION_TTL_MS = 2 * 60 * 60 * 1000;

interface QueueEntry extends WordAddinQueuedAction {
  expiresAt: number;
  offeredAt?: number;
  /** 哪个助手会话排的队：终态回写到该会话的聊天历史，助手下次能记住结果。 */
  sessionId?: string;
  surface?: 'reader' | 'workspace';
}

const OUTCOME_LABELS: Record<string, string> = {
  applied: '已套用',
  failed: '套用失败',
  skipped: '用户跳过',
  cancelled: '已取消',
  expired: '已过期（Word 里 2 小时未处理）'
};

function applyFlags(apply: TypesetTemplateApplyOptions): Record<string, boolean> {
  const levels = apply.styles.headingLevels ?? [];
  return {
    pageSetup: apply.pageSetup,
    body: apply.styles.body,
    heading1: levels.includes(1),
    heading2: levels.includes(2),
    heading3: levels.includes(3),
    heading4: levels.includes(4),
    heading5: levels.includes(5),
    caption: apply.styles.caption,
    bibliography: apply.styles.bibliography,
    headersOdd: apply.headers.odd,
    headersEven: apply.headers.even,
    headersFirst: apply.headers.first,
    footersOdd: apply.footers.odd,
    footersEven: apply.footers.even,
    footersFirst: apply.footers.first,
    pageNumbers: apply.pageNumbers,
    bibliographyFormat: apply.bibliographyFormat,
    cover: false
  };
}

export function registerWordAddinActionRoutes(app: FastifyInstance, context: { store: Store }): void {
  const dataDir = context.store.dataDir;
  const store = context.store;
  const queue = new Map<string, QueueEntry>();
  const results: Array<{ actionId: string; status: string; message: string; at: string }> = [];

  /**
   * 队列终态写回会话历史：助手只拿到「已排队」，用户最终接受/拒绝/过期原本不可见；
   * 写进 chat_messages 后，memory 工具（以及下次恢复的历史）都能看到结果与原因。
   */
  function recordOutcome(entry: QueueEntry, status: string, message: string): void {
    results.push({ actionId: entry.id, status, message, at: new Date().toISOString() });
    if (!entry.sessionId) return;
    const label = OUTCOME_LABELS[status] ?? status;
    const detail = message.trim() ? '（' + message.trim().slice(0, 300) + '）' : '';
    try {
      store.appendAssistantChatMessages({
        sessionId: entry.sessionId,
        backend: 'pi',
        surface: entry.surface === 'workspace' ? 'workspace' : 'reader',
        messages: [{
          id: 'word-' + entry.id,
          role: 'assistant',
          text: `[Word 排版] ${entry.title} — ${label}${detail}`,
          meta: { kind: 'word-addin-action', actionId: entry.id, status, profileId: entry.profileId }
        }]
      });
    } catch { /* 历史写入失败不影响队列本身 */ }
  }

  /** 清理过期任务（2 小时没人处理）与久远结果，防止内存增长。 */
  function sweep(): void {
    const now = Date.now();
    for (const [id, entry] of queue) {
      if (entry.expiresAt <= now) {
        recordOutcome(entry, 'expired', '');
        queue.delete(id);
      }
    }
    while (results.length > 50) results.shift();
  }

  app.get(`${API_PREFIX}/word-addin/actions`, async () => {
    sweep();
    return { actions: [...queue.values()] };
  });

  app.post(`${API_PREFIX}/word-addin/actions`, async (request, reply) => {
    const body = (request.body ?? {}) as {
      kind?: unknown;
      profileId?: unknown;
      requestedBy?: unknown;
      sessionId?: unknown;
      surface?: unknown;
    };
    if (body.kind !== 'typeset-profile') {
      return badRequest(reply, 'kind 只支持 typeset-profile');
    }
    const profileId = typeof body.profileId === 'string' ? body.profileId.trim() : '';
    if (!profileId) return badRequest(reply, 'profileId 不能为空');
    const record = getTypesetProfileRecord(dataDir, profileId);
    if (!record) return notFound(reply, '排版规格不存在');
    if (queue.size >= MAX_ACTIONS) return badRequest(reply, '待执行任务过多，请先在 Word 里处理');
    const now = Date.now();
    const action: QueueEntry = {
      id: randomUUID(),
      kind: 'typeset-profile',
      profileId,
      title: `按规格排版：${record.name}`,
      createdAt: new Date(now).toISOString(),
      ...(typeof body.requestedBy === 'string' && body.requestedBy.trim()
        ? { requestedBy: body.requestedBy.trim().slice(0, 80) }
        : {}),
      ...(typeof body.sessionId === 'string' && body.sessionId.trim()
        ? { sessionId: body.sessionId.trim().slice(0, 120) }
        : {}),
      ...(body.surface === 'workspace' ? { surface: 'workspace' as const } : body.surface === 'reader' ? { surface: 'reader' as const } : {}),
      expiresAt: now + ACTION_TTL_MS
    };
    queue.set(action.id, action);
    return action;
  });

  app.delete(`${API_PREFIX}/word-addin/actions/:id`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const entry = queue.get(id);
    if (!entry) return notFound(reply, '任务不存在');
    recordOutcome(entry, 'cancelled', '');
    queue.delete(id);
    return { ok: true };
  });

  app.post(`${API_PREFIX}/word-addin/actions/check`, async (request) => {
    sweep();
    const body = (request.body ?? {}) as { currentFormat?: unknown; documentName?: unknown };
    const currentFormat = parseDocumentFormatSnapshot(body.currentFormat);
    const [entry] = [...queue.values()];
    if (!entry) return { hasAction: false } satisfies WordAddinQueuedActionCheck;
    entry.offeredAt = Date.now();
    try {
      const materialized = materializeTypesetProfile(dataDir, entry.profileId);
      const record = getTypesetProfileRecord(dataDir, entry.profileId);
      if (!materialized || !record) throw new Error('排版规格不存在');
      const filePath = typesetTemplateFile(dataDir, materialized.manifest.id);
      if (!filePath) throw new Error('生成的模板文件丢失');
      const diff = typesetProfileDiffRows(currentFormat, record.profile);
      const changed = diff.filter((row) => row.changed);
      const summary =
        changed.length === 0
          ? '当前文档与规格一致，没有需要修改的项'
          : `${changed.length} 项变化：` +
            changed
              .slice(0, 4)
              .map((row) => `${row.label} ${row.current} → ${row.target}`)
              .join('；');
      const check: WordAddinQueuedActionCheck = {
        hasAction: true,
        actionId: entry.id,
        kind: entry.kind,
        title: entry.title,
        summary,
        filePath,
        mode: 'copy-sections',
        coverMode: 'none',
        apply: applyFlags(materialized.manifest.apply),
        diff: diff.slice(0, 30),
        warnings: materialized.warnings.slice(0, 10)
      };
      return check;
    } catch (error) {
      // 不能执行的队列项：直接标失败出队，别让加载项反复弹窗。
      recordOutcome(entry, 'failed', error instanceof Error ? error.message : String(error));
      queue.delete(entry.id);
      return { hasAction: false, warnings: [error instanceof Error ? error.message : String(error)] } satisfies WordAddinQueuedActionCheck;
    }
  });

  app.post(`${API_PREFIX}/word-addin/actions/:id/result`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { status?: unknown; message?: unknown };
    const status = body.status === 'applied' || body.status === 'failed' || body.status === 'skipped'
      ? body.status
      : '';
    if (!status) return badRequest(reply, 'status 必须是 applied / failed / skipped');
    const entry = queue.get(id);
    if (!entry) return notFound(reply, '任务不存在');
    recordOutcome(entry, status, typeof body.message === 'string' ? body.message.slice(0, 500) : '');
    queue.delete(id);
    return { ok: true };
  });
}
