import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import {
  API_PREFIX,
  type CreateSubmissionInput,
  type CreateSubmissionStageInput,
  type SubmissionRecord,
  type UpdateSubmissionInput,
  type UpdateSubmissionStageInput
} from '@studianda/shared';
import type { Store } from '../store.js';
import { badRequest, notFound } from './http.js';

/** 投稿台 REST 路由；业务校验在 store/submissions.ts。 */
export function registerSubmissionRoutes(
  app: FastifyInstance,
  options: { store: Store }
): void {
  const recordAgentWrite = (
    body: unknown,
    action: string,
    before: SubmissionRecord | null,
    after: SubmissionRecord | null
  ): string => {
    if (!before || !after) return '';
    const agentName =
      body && typeof body === 'object' && typeof (body as { agentName?: unknown }).agentName === 'string'
        ? (body as { agentName: string }).agentName.trim().slice(0, 80)
        : '';
    if (!agentName) return '';
    const id = randomUUID();
    options.store.recordSubmissionOperation({
      id,
      agentName,
      action,
      submissionId: before.id,
      before,
      after
    });
    return id;
  };

  app.get(`${API_PREFIX}/submissions`, async (request) => {
    const query = request.query as Record<string, string | undefined>;
    return options.store.listSubmissions({
      q: query.q,
      status: query.status,
      level: query.level,
      journalId: query.journal_id,
      manuscriptId: query.manuscript_id,
      writingId: query.writing_id,
      tag: query.tag,
      from: query.from,
      to: query.to,
      archived: query.archived === '1' || query.archived === 'true',
      due: query.due === '1' || query.due === 'true',
      limit: query.limit ? Number(query.limit) : undefined,
      offset: query.offset ? Number(query.offset) : undefined,
      sort: query.sort
    });
  });

  app.get(`${API_PREFIX}/submissions/stats`, async (request) => {
    const query = request.query as { from?: string; to?: string };
    return options.store.submissionStats({ from: query.from, to: query.to });
  });

  app.get(`${API_PREFIX}/submissions/reminders/due`, async () => ({
    submissions: options.store.listDueSubmissions()
  }));

  app.get(`${API_PREFIX}/submissions/journals`, async () => ({
    journals: options.store.listJournals()
  }));

  app.get(`${API_PREFIX}/submissions/manuscripts`, async (request) => {
    const query = request.query as { writing_id?: string };
    return {
      manuscripts: options.store.listManuscripts({ writingId: query.writing_id })
    };
  });

  app.patch(`${API_PREFIX}/submissions/manuscripts/:manuscriptId`, async (request, reply) => {
    const { manuscriptId } = request.params as { manuscriptId: string };
    const body = (request.body ?? {}) as {
      title?: string;
      writingId?: string;
      syncWriting?: boolean;
    };
    try {
      let updated = options.store.listManuscripts().find((item) => item.id === manuscriptId) ?? null;
      if (!updated) return notFound(reply, '稿件系列不存在');
      if (body.writingId !== undefined) {
        if (typeof body.writingId !== 'string') return badRequest(reply, 'writingId 必须是字符串');
        updated = options.store.linkManuscriptWriting(manuscriptId, body.writingId);
        if (!updated) return notFound(reply, '稿件系列不存在');
      }
      if (body.title !== undefined) {
        if (typeof body.title !== 'string') return badRequest(reply, 'title 必须是字符串');
        updated = options.store.renameManuscript(manuscriptId, body.title);
        if (!updated) return notFound(reply, '稿件系列不存在');
        // 可选：同时把新标题写回关联语义写作稿（仅改题名并 revision+1，不动正文）。
        if (body.syncWriting === true && updated.writingId) {
          options.store.renameWritingManuscript(updated.writingId, updated.title);
        }
      }
      return updated;
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '重命名系列失败');
    }
  });

  app.delete(`${API_PREFIX}/submissions/manuscripts/:manuscriptId`, async (request, reply) => {
    const { manuscriptId } = request.params as { manuscriptId: string };
    const query = request.query as { cascade?: string };
    try {
      if (!options.store.deleteManuscript(manuscriptId, query.cascade === '1')) {
        return notFound(reply, '稿件系列不存在');
      }
      return { ok: true };
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '删除系列失败');
    }
  });

  app.post(`${API_PREFIX}/submissions/operations/:operationId/undo`, async (request) => {
    const { operationId } = request.params as { operationId: string };
    return options.store.undoSubmissionOperation(operationId);
  });

  app.get(`${API_PREFIX}/submissions/:id`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const submission = options.store.getSubmission(id);
    if (!submission) return notFound(reply, '投稿记录不存在');
    return submission;
  });

  app.post(`${API_PREFIX}/submissions`, async (request, reply) => {
    try {
      return options.store.createSubmission((request.body ?? {}) as CreateSubmissionInput);
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '创建投稿失败');
    }
  });

  app.patch(`${API_PREFIX}/submissions/:id`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as UpdateSubmissionInput & { agentName?: string };
    try {
      const before = options.store.getSubmission(id);
      const updated = options.store.updateSubmission(id, body);
      if (!updated) return notFound(reply, '投稿记录不存在');
      const operationId = recordAgentWrite(body, 'submission.update', before, updated);
      return operationId ? { ...updated, operationId } : updated;
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '更新投稿失败');
    }
  });

  app.delete(`${API_PREFIX}/submissions/:id`, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!options.store.deleteSubmission(id)) return notFound(reply, '投稿记录不存在');
    return { ok: true };
  });

  app.post(`${API_PREFIX}/submissions/:id/stages`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as CreateSubmissionStageInput & { agentName?: string };
    try {
      const before = options.store.getSubmission(id);
      const updated = options.store.addSubmissionStage(id, body);
      const operationId = recordAgentWrite(body, 'submission.add_stage', before, updated);
      return operationId ? { ...updated, operationId } : updated;
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '记录阶段失败');
    }
  });

  app.patch(`${API_PREFIX}/submissions/:id/stages/:stageId`, async (request, reply) => {
    const { id, stageId } = request.params as { id: string; stageId: string };
    try {
      const updated = options.store.updateSubmissionStage(
        id,
        stageId,
        (request.body ?? {}) as UpdateSubmissionStageInput
      );
      if (!updated) return notFound(reply, '投稿阶段不存在');
      return updated;
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '更新阶段失败');
    }
  });

  app.delete(`${API_PREFIX}/submissions/:id/stages/:stageId`, async (request, reply) => {
    const { id, stageId } = request.params as { id: string; stageId: string };
    const updated = options.store.deleteSubmissionStage(id, stageId);
    if (!updated) return notFound(reply, '投稿阶段不存在');
    return updated;
  });

  app.post(`${API_PREFIX}/submissions/:id/reminder/ack`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const updated = options.store.ackSubmissionReminder(id);
    if (!updated) return notFound(reply, '投稿记录不存在');
    return updated;
  });

  app.post(`${API_PREFIX}/submissions/:id/reminder/snooze`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { days?: unknown };
    const updated = options.store.snoozeSubmissionReminder(id, Number(body.days ?? 3));
    if (!updated) return notFound(reply, '投稿记录不存在');
    return updated;
  });
}
