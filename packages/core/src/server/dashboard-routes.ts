import type { FastifyInstance } from 'fastify';
import { API_PREFIX, type RecordReadingInput } from '@studianda/shared';
import type { Store } from '../store.js';
import { badRequest, notFound } from './http.js';

/** 工作台统计 REST 路由；聚合与校验在 store/dashboard.ts。 */
export function registerDashboardRoutes(
  app: FastifyInstance,
  options: { store: Store }
): void {
  app.get(`${API_PREFIX}/dashboard`, async (request, reply) => {
    const query = request.query as { days?: string };
    let days: number | undefined;
    if (query.days !== undefined && query.days !== '') {
      days = Number(query.days);
      if (!Number.isFinite(days)) return badRequest(reply, 'days 必须是数字');
    }
    /*
     * 视觉回归用的时钟注入：首页会显示「今天是几月几日」、本周区间和热力图
     * 的「今天」格子，日期每变一天截图就必然不同。E2E 启动 Core 时设置
     * STUDIANDA_E2E_NOW（ISO 时间）即可把统计口径固定到某一天；
     * 正常启动不设置该变量，行为与以前完全一致。
     */
    const e2eNow = process.env.STUDIANDA_E2E_NOW?.trim();
    const now = e2eNow ? new Date(e2eNow) : undefined;
    return options.store.dashboardOverview({
      days,
      ...(now && !Number.isNaN(now.getTime()) ? { now } : {})
    });
  });

  app.post(`${API_PREFIX}/dashboard/reading`, async (request, reply) => {
    const body = (request.body ?? {}) as Partial<RecordReadingInput>;
    const documentId = typeof body.documentId === 'string' ? body.documentId.trim() : '';
    if (!documentId) return badRequest(reply, '需要 documentId');
    if (body.seconds === undefined || body.seconds === null) {
      return badRequest(reply, '需要 seconds');
    }
    const seconds = Number(body.seconds);
    if (!Number.isFinite(seconds)) return badRequest(reply, 'seconds 必须是数字');
    if (!options.store.getDocument(documentId)) {
      return notFound(reply, '文献不存在');
    }
    try {
      return options.store.recordReading({ documentId, seconds });
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '记录阅读时长失败');
    }
  });

  /** 学习活动心跳：写作稿 / 结构拆解条目与模型 / 独立笔记 / 研究助手会话。 */
  app.post(`${API_PREFIX}/dashboard/activity`, async (request, reply) => {
    const body = (request.body ?? {}) as { kind?: unknown; targetId?: unknown; seconds?: unknown };
    const kind = typeof body.kind === 'string' ? body.kind.trim() : '';
    const targetId = typeof body.targetId === 'string' ? body.targetId.trim() : '';
    if (!kind) return badRequest(reply, '需要 kind');
    if (!targetId) return badRequest(reply, '需要 targetId');
    if (body.seconds === undefined || body.seconds === null) {
      return badRequest(reply, '需要 seconds');
    }
    const seconds = Number(body.seconds);
    if (!Number.isFinite(seconds)) return badRequest(reply, 'seconds 必须是数字');
    try {
      return options.store.recordLearningActivity({ kind, targetId, seconds });
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '记录学习时长失败');
    }
  });
}
