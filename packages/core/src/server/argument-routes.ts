import type { FastifyInstance } from 'fastify';
import { API_PREFIX } from '@studianda/shared';
import type {
  ArgumentClusterCreateInput,
  ArgumentClusterSplitInput,
  ArgumentClusterUpdateInput,
  ArgumentRecord,
  ArgumentRouteEvaluationInput,
  ArgumentRouteCreateInput,
  ArgumentRouteUpdateInput,
  ArgumentRouteValidationReportInput,
  ArgumentRouteValidationReviewInput
} from '@studianda/shared';
import type { Store } from '../store.js';
import type { ArgumentService } from '../argument-model/service.js';
import { validateRecordAgainstBlocks } from '../argument-model/sanitize.js';
import { badRequest, notFound } from './http.js';

/**
 * 论证建模 P1（探索性最小切片）数据面：只给「结构库 → 论证」页面用，**不对 agent 暴露**。
 * 无簇/路线/取用接口；记录只存在本机 dataDir；P1 不提供自动写入的本机文件导出。
 */
export function registerArgumentRoutes(
  app: FastifyInstance,
  options: { store: Store; argument: ArgumentService }
): void {
  const decorateRecord = async (record: ArgumentRecord): Promise<ArgumentRecord> => {
    let blocks;
    try {
      blocks = await options.store.getDocumentBlocks(record.documentId);
    } catch {
      return { ...record, stale: true, staleReason: '无法读取当前原文块（可能原文已删除或未解析）' };
    }
    const reasons: string[] = [];
    if (record.revision && record.revision !== blocks.revision) reasons.push('原文 revision 已变化');
    if (record.parserVersion && record.parserVersion !== blocks.parserVersion) reasons.push('识别/解析版本已变化');
    const issues = validateRecordAgainstBlocks(record, blocks);
    if (issues.length > 0) reasons.push(`锚点或引用校验未通过（${issues.length} 项）：${issues[0]}`);
    return reasons.length > 0 ? { ...record, stale: true, staleReason: reasons.join('；') } : record;
  };

  app.get(`${API_PREFIX}/argument/records`, async () => options.store.listArgumentRecords());

  app.get(`${API_PREFIX}/argument/records/:documentId`, async (request, reply) => {
    const { documentId } = request.params as { documentId: string };
    const record = options.store.getArgumentRecord(documentId);
    if (!record) return notFound(reply, '论证记录不存在');
    return decorateRecord(record);
  });

  /** 重新抽取归档历史（旧记录只增保留；新记录在 argument_records）。 */
  app.get(`${API_PREFIX}/argument/records/:documentId/history`, async (request, reply) => {
    const { documentId } = request.params as { documentId: string };
    if (!options.store.getDocument(documentId)) return notFound(reply, '文献不存在');
    return options.store.listArgumentRecordHistory(documentId);
  });

  /**
   * 恢复历史版本为当前候选记录：恢复前按当前原文块校验历史快照（revision/parserVersion/锚点/引用）；
   * 旧历史版本若已与当前原文不符则拒绝恢复；当前记录先归档（历史只增），步骤全部重置 candidate。
   */
  app.post(`${API_PREFIX}/argument/records/:documentId/history/:historyId/restore`, async (request, reply) => {
    const params = request.params as { documentId: string; historyId: string };
    if (!options.store.getDocument(params.documentId)) return notFound(reply, '文献不存在');
    const historyId = Number(params.historyId);
    if (!Number.isInteger(historyId) || historyId <= 0) return badRequest(reply, 'historyId 必须是正整数');
    const entry = options.store.listArgumentRecordHistory(params.documentId).find((item) => item.id === historyId);
    if (!entry) return notFound(reply, '该文献的历史版本不存在');
    let blocks;
    try {
      blocks = await options.store.getDocumentBlocks(params.documentId);
    } catch {
      return badRequest(reply, '无法读取当前原文块，不能校验历史版本');
    }
    if (
      (entry.payload.revision && entry.payload.revision !== blocks.revision) ||
      (entry.payload.parserVersion && entry.payload.parserVersion !== blocks.parserVersion)
    ) {
      return badRequest(reply, '当前原文或识别结果与历史版本不一致，历史版本锚点已失效，不能恢复');
    }
    const issues = validateRecordAgainstBlocks(entry.payload, blocks);
    if (issues.length > 0) return badRequest(reply, `历史版本未通过当前原文校验：${issues[0]}`);
    try {
      return options.store.restoreArgumentRecord(params.documentId, historyId);
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '恢复历史版本失败');
    }
  });

  /** 页面保存编辑/审阅动作：必须通过当前块锚点与引用完整性校验；不自动重抽、不静默降级。 */
  app.put(`${API_PREFIX}/argument/records/:documentId`, async (request, reply) => {
    const { documentId } = request.params as { documentId: string };
    const body = request.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) return badRequest(reply, '记录格式不正确');
    if (!options.store.getDocument(documentId)) return notFound(reply, '文献不存在');
    const record = { ...(body as Record<string, unknown>), documentId } as ArgumentRecord;
    if (!Array.isArray(record.steps) || !Array.isArray(record.propositions) || !Array.isArray(record.materials)) {
      return badRequest(reply, '记录缺少 steps / propositions / materials 数组');
    }
    const existing = options.store.getArgumentRecord(documentId);
    let blocks;
    try {
      blocks = await options.store.getDocumentBlocks(documentId);
    } catch {
      return badRequest(reply, '无法读取这篇文献的原文块，不能校验锚点；请先确认原文可读');
    }
    if (
      existing &&
      ((existing.revision && existing.revision !== blocks.revision) ||
        (existing.parserVersion && existing.parserVersion !== blocks.parserVersion))
    ) {
      return badRequest(reply, '原文或识别结果已更新，旧论证记录已失效；请使用「重新拆解」生成新候选（旧记录会归档），不能继续修改旧记录');
    }
    const issues = validateRecordAgainstBlocks(record, blocks);
    if (issues.length > 0) {
      return badRequest(reply, `锚点或引用校验未通过（${issues.length} 项）：${issues.slice(0, 3).join('；')}`);
    }
    delete record.updated;
    return options.store.saveArgumentRecord(record);
  });

  /** 发起论证抽取（异步；结果先为 candidate，须人工审阅）。已有记录时拒发，避免覆盖人工结果。 */
  app.post(`${API_PREFIX}/argument/records/:documentId/extract`, async (request, reply) => {
    const { documentId } = request.params as { documentId: string };
    const body = (request.body ?? {}) as { force?: unknown };
    try {
      return options.argument.startExtract(documentId, { force: body.force === true });
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '发起论证抽取失败');
    }
  });

  /** 任务列表（按更新时间倒序）：页面挂载时据此恢复 running 任务；重启中断的任务为 failed。 */
  app.get(`${API_PREFIX}/argument/tasks`, async (request, reply) => {
    const query = request.query as { kind?: string; status?: string; limit?: string };
    const kindRaw = (query.kind ?? '').trim();
    const statusRaw = (query.status ?? '').trim();
    if (kindRaw && kindRaw !== 'extract' && kindRaw !== 'cluster-induct' && kindRaw !== 'route-induct') {
      return badRequest(reply, 'kind 只能是 extract / cluster-induct / route-induct');
    }
    if (statusRaw && statusRaw !== 'running' && statusRaw !== 'done' && statusRaw !== 'failed') {
      return badRequest(reply, 'status 只能是 running / done / failed');
    }
    const limit = Number(query.limit ?? 20);
    return options.store.listArgumentTasks({
      ...(kindRaw ? { kind: kindRaw as 'extract' | 'cluster-induct' | 'route-induct' } : {}),
      ...(statusRaw ? { status: statusRaw as 'running' | 'done' | 'failed' } : {}),
      limit: Number.isFinite(limit) ? limit : 20
    });
  });

  app.get(`${API_PREFIX}/argument/tasks/:taskId`, async (request, reply) => {
    const { taskId } = request.params as { taskId: string };
    const task = options.argument.getTask(taskId);
    if (!task) return notFound(reply, '论证任务不存在（P1 任务只在当前进程内存中保留；重启后请重新发起）');
    return task;
  });

  // -------------------------------------------------------------------------
  // P2 类型层（探索性）：环节类型簇；候选→人工审阅为受控；合并/拆分/废弃；页面专用，不进 agent。
  // -------------------------------------------------------------------------

  app.get(`${API_PREFIX}/argument/clusters`, async () => options.store.listArgumentClusters());

  /** 从已审阅环节归纳候选簇（异步任务；只写 candidate；不足 2 篇的候选丢弃）。 */
  app.post(`${API_PREFIX}/argument/clusters/induct`, async (request, reply) => {
    try {
      return options.argument.startClusterInduct();
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '发起的候选簇归纳失败');
    }
  });

  app.get(`${API_PREFIX}/argument/clusters/:id`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const cluster = options.store.getArgumentCluster(id);
    if (!cluster) return notFound(reply, '类型簇不存在');
    return cluster;
  });

  /** 簇演化日志（创建/编审/合并/拆分/迁移记录，只增；页面按需展开）。 */
  app.get(`${API_PREFIX}/argument/clusters/:id/log`, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!options.store.getArgumentCluster(id)) return notFound(reply, '类型簇不存在');
    return options.store.getArgumentClusterLog(id);
  });

  app.post(`${API_PREFIX}/argument/clusters`, async (request, reply) => {
    const body = request.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) return badRequest(reply, '类型簇格式不正确');
    try {
      return options.store.createArgumentCluster(body as unknown as ArgumentClusterCreateInput);
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '创建类型簇失败');
    }
  });

  /** 编辑/通过/废弃：语义编辑让受控簇回到候选（store 内处理）；通过需名称+定义+至少 1 条成员。 */
  app.put(`${API_PREFIX}/argument/clusters/:id`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = request.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) return badRequest(reply, '类型簇格式不正确');
    try {
      return options.store.updateArgumentCluster(id, body as unknown as ArgumentClusterUpdateInput);
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '更新类型簇失败');
    }
  });

  app.post(`${API_PREFIX}/argument/clusters/:id/merge`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { targetId?: unknown };
    const targetId = typeof body.targetId === 'string' ? body.targetId.trim() : '';
    if (!targetId) return badRequest(reply, '缺少 targetId');
    try {
      return options.store.mergeArgumentClusters(id, targetId);
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '合并类型簇失败');
    }
  });

  app.post(`${API_PREFIX}/argument/clusters/:id/split`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = request.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) return badRequest(reply, '拆分参数不正确');
    try {
      return options.store.splitArgumentCluster(id, body as unknown as ArgumentClusterSplitInput);
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '拆分类型簇失败');
    }
  });

  // -------------------------------------------------------------------------
  // P3 路线层（探索性）：路线归纳/查看/发布/质量分级/编辑；页面专用，未接入 agent/写作助手。
  // -------------------------------------------------------------------------

  app.get(`${API_PREFIX}/argument/routes`, async () => options.store.listArgumentRoutes());

  app.post(`${API_PREFIX}/argument/routes/induct`, async (request, reply) => {
    try {
      return options.argument.startRouteInduct();
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '发起候选路线归纳失败');
    }
  });

  app.get(`${API_PREFIX}/argument/routes/:id`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const route = options.store.getArgumentRoute(id);
    if (!route) return notFound(reply, '论证路线不存在');
    return route;
  });

  app.post(`${API_PREFIX}/argument/routes`, async (request, reply) => {
    const body = request.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) return badRequest(reply, '路线格式不正确');
    try {
      return options.store.createArgumentRoute(body as unknown as ArgumentRouteCreateInput);
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '创建论证路线失败');
    }
  });

  /** 更新/发布/质量分级/废弃：语义编辑使已发布路线回到候选并重置为仅记录；受控簇门槛在 store 内校验。 */
  app.put(`${API_PREFIX}/argument/routes/:id`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = request.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) return badRequest(reply, '路线格式不正确');
    try {
      return options.store.updateArgumentRoute(id, body as unknown as ArgumentRouteUpdateInput);
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '更新论证路线失败');
    }
  });

  /** 路线历史版本（最新在前；仅旧版本快照）。 */
  app.get(`${API_PREFIX}/argument/routes/:id/history`, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!options.store.getArgumentRoute(id)) return notFound(reply, '论证路线不存在');
    return options.store.listArgumentRouteHistory(id);
  });

  /** 恢复历史版本为新的候选版本（不删除任何历史；需重新审阅发布）。 */
  app.post(`${API_PREFIX}/argument/routes/:id/restore`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { historyId?: unknown };
    const historyId = Number(body.historyId);
    if (!Number.isInteger(historyId) || historyId <= 0) return badRequest(reply, 'historyId 必须是正整数');
    try {
      return options.store.restoreArgumentRouteVersion(id, historyId);
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '恢复论证路线版本失败');
    }
  });

  /** 路线的验证/采纳记录 + 可推荐就绪状态（按当前内容指纹；未记录时 recommendable=false）。 */
  app.get(`${API_PREFIX}/argument/routes/:id/evaluations`, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!options.store.getArgumentRoute(id)) return notFound(reply, '论证路线不存在');
    return options.store.getArgumentRouteEvaluationState(id);
  });

  /** 路线自动验证报告列表（最新在前；内容指纹不同时由前端标明旧报告）。 */
  app.get(`${API_PREFIX}/argument/routes/:id/validation-reports`, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!options.store.getArgumentRoute(id)) return notFound(reply, '论证路线不存在');
    return options.store.listArgumentRouteValidationReports(id);
  });

  /** 生成自动验证报告：结构/依赖/成员/锚点可自动检查；独立证据缺省时保持 no-go/not_measured。 */
  app.post(`${API_PREFIX}/argument/routes/:id/validation-reports`, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!options.store.getArgumentRoute(id)) return notFound(reply, '论证路线不存在');
    const body = request.body;
    if (body !== undefined && (typeof body !== 'object' || body === null || Array.isArray(body))) {
      return badRequest(reply, '验证报告参数格式不正确');
    }
    try {
      return await options.store.generateArgumentRouteValidationReport(
        id,
        (body ?? {}) as ArgumentRouteValidationReportInput
      );
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '生成路线验证报告失败');
    }
  });

  /** 库主复核报告：accepted 后当前内容报告才可支撑评估记录；旧内容报告不得复核通过。 */
  app.post(`${API_PREFIX}/argument/routes/:id/validation-reports/:reportId/review`, async (request, reply) => {
    const params = request.params as { id: string; reportId: string };
    if (!options.store.getArgumentRoute(params.id)) return notFound(reply, '论证路线不存在');
    const reportId = Number(params.reportId);
    if (!Number.isInteger(reportId) || reportId <= 0) return badRequest(reply, 'reportId 必须是正整数');
    const body = request.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) return badRequest(reply, '复核参数格式不正确');
    try {
      return options.store.reviewArgumentRouteValidationReport(
        params.id,
        reportId,
        body as unknown as ArgumentRouteValidationReviewInput
      );
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '复核路线验证报告失败');
    }
  });

  /** 登记留出验证/质量评估/库主采纳；必须写明依据；可推荐还需同时有当前内容 passed 的 holdout 与 adoption。 */
  app.post(`${API_PREFIX}/argument/routes/:id/evaluations`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = request.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) return badRequest(reply, '验证记录格式不正确');
    try {
      return options.store.createArgumentRouteEvaluation(id, body as unknown as ArgumentRouteEvaluationInput);
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '登记路线验证记录失败');
    }
  });
}
