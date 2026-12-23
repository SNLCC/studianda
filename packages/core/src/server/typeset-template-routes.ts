import { readFileSync } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { API_PREFIX, type TypesetTemplateApplyOptions, type TypesetTemplateLicense } from '@studianda/shared';
import type { Store } from '../store.js';
import { badRequest, notFound } from './http.js';
import {
  buildTypesetTemplateDetail,
  deleteTypesetTemplate,
  getTypesetTemplate,
  importTypesetTemplate,
  listTypesetTemplates,
  typesetTemplateFile,
  updateTypesetTemplate
} from './typeset-template-store.js';

/** 格式模板库：导入一次、列表、manifest、改名/备注/许可/默认勾选、删除、下载原件副本。 */
export function registerTypesetTemplateRoutes(app: FastifyInstance, context: { store: Store }): void {
  const dataDir = context.store.dataDir;

  app.get(`${API_PREFIX}/typeset/templates`, async () => ({ templates: listTypesetTemplates(dataDir) }));

  app.post(`${API_PREFIX}/typeset/templates/import`, async (request, reply) => {
    const body = (request.body ?? {}) as {
      path?: unknown;
      name?: unknown;
      license?: unknown;
    };
    if (typeof body.path !== 'string' || !body.path.trim()) {
      return badRequest(reply, '需要模板文件路径');
    }
    const name = typeof body.name === 'string' ? body.name.trim() : undefined;
    let license: TypesetTemplateLicense | undefined;
    if (body.license && typeof body.license === 'object') {
      const raw = body.license as { kind?: unknown; holder?: unknown; url?: unknown };
      const kind =
        raw.kind === 'user-provided' || raw.kind === 'cc-by-sa' || raw.kind === 'other'
          ? raw.kind
          : 'unknown';
      license = {
        kind,
        ...(typeof raw.holder === 'string' ? { holder: raw.holder.slice(0, 120) } : {}),
        ...(typeof raw.url === 'string' ? { url: raw.url.slice(0, 300) } : {})
      };
    }
    try {
      const manifest = importTypesetTemplate(dataDir, { path: body.path, name, license });
      return manifest;
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '导入模板失败');
    }
  });

  app.get(`${API_PREFIX}/typeset/templates/:id`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const manifest = getTypesetTemplate(dataDir, id);
    if (!manifest) return notFound(reply, '模板不存在');
    return buildTypesetTemplateDetail(manifest, typesetTemplateFile(dataDir, id));
  });

  app.patch(`${API_PREFIX}/typeset/templates/:id`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as {
      name?: unknown;
      notes?: unknown;
      license?: unknown;
      apply?: unknown;
    };
    const found = getTypesetTemplate(dataDir, id);
    if (!found) return notFound(reply, '模板不存在');
    const input: {
      name?: string;
      notes?: string;
      license?: TypesetTemplateLicense;
      apply?: TypesetTemplateApplyOptions;
    } = {};
    if (typeof body.name === 'string') input.name = body.name;
    if (typeof body.notes === 'string') input.notes = body.notes;
    if (body.license && typeof body.license === 'object') {
      const raw = body.license as { kind?: unknown; holder?: unknown; url?: unknown };
      const kind =
        raw.kind === 'user-provided' || raw.kind === 'cc-by-sa' || raw.kind === 'other'
          ? raw.kind
          : 'unknown';
      input.license = {
        kind,
        ...(typeof raw.holder === 'string' ? { holder: raw.holder.slice(0, 120) } : {}),
        ...(typeof raw.url === 'string' ? { url: raw.url.slice(0, 300) } : {})
      };
    }
    if (body.apply && typeof body.apply === 'object') {
      input.apply = body.apply as TypesetTemplateApplyOptions;
    }
    const updated = updateTypesetTemplate(dataDir, id, input);
    if (!updated) return notFound(reply, '模板不存在');
    return updated;
  });

  app.delete(`${API_PREFIX}/typeset/templates/:id`, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!deleteTypesetTemplate(dataDir, id)) return notFound(reply, '模板不存在');
    return { ok: true };
  });

  app.get(`${API_PREFIX}/typeset/templates/:id/file`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const file = typesetTemplateFile(dataDir, id);
    if (!file) return notFound(reply, '模板文件不存在');
    try {
      return reply.type('application/octet-stream').send(readFileSync(file));
    } catch {
      return notFound(reply, '模板文件已丢失');
    }
  });
}
