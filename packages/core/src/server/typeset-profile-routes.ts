import { isAbsolute, resolve } from 'node:path';
import type { FastifyInstance } from 'fastify';
import {
  API_PREFIX,
  typesetProfileToSettings,
  type TypesetProfile,
  type TypesetProfileExtraction,
  type TypesetProfileSourceKind
} from '@studianda/shared';
import type { Store } from '../store.js';
import { badRequest, notFound } from './http.js';
import {
  extractTypesetProfile,
  normalizeTypesetProfile,
  type TypesetProfileSourceInput
} from './typeset-profile.js';
import {
  deleteTypesetProfile,
  getTypesetProfileRecord,
  listTypesetProfiles,
  saveTypesetProfile,
  updateTypesetProfileRecord
} from './typeset-profile-store.js';
import { materializeTypesetProfile } from './typeset-profile-materialize.js';

/**
 * 排版规格库路由（P0）：
 * - `POST /typeset/profiles/extract`：从模板/范文/说明文档抽规格（不保存）；
 * - `POST /typeset/profiles/import`：抽规格并保存为预设（agent 一条调用完成「文件 → 规格 → 预设」）；
 * - `GET/POST/PATCH/DELETE /typeset/profiles`：列表/读取/保存/改名/删除。
 *
 * 只读写本机数据目录，不改 Word 文档；按规格应用排版是 P1（Word 端能力）。
 */

function absolutePath(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const trimmed = value.trim();
  return isAbsolute(trimmed) ? trimmed : resolve(process.cwd(), trimmed);
}

const SOURCE_KINDS: readonly TypesetProfileSourceKind[] = ['template', 'sample', 'instructions'];

function parseSourceKind(value: unknown): TypesetProfileSourceKind | undefined {
  return typeof value === 'string' && (SOURCE_KINDS as readonly string[]).includes(value)
    ? (value as TypesetProfileSourceKind)
    : undefined;
}

/**
 * 解析请求里的来源列表：`sources[]` 优先，其次单个 `path`；
 * 每个来源可带 `kind`（template / sample / instructions），缺省按扩展名推断。
 */
function parseSources(body: Record<string, unknown>): TypesetProfileSourceInput[] {
  const kind = parseSourceKind(body.kind);
  const sources: TypesetProfileSourceInput[] = [];
  if (Array.isArray(body.sources)) {
    for (const raw of body.sources) {
      if (!raw || typeof raw !== 'object') continue;
      const entry = raw as { path?: unknown; kind?: unknown };
      const path = absolutePath(entry.path);
      if (!path) continue;
      const entryKind = parseSourceKind(entry.kind);
      sources.push({ path, ...(entryKind ? { kind: entryKind } : {}) });
    }
    if (sources.length > 0) return sources;
  }
  const single = absolutePath(body.path);
  if (single) sources.push({ path: single, ...(kind ? { kind } : {}) });
  return sources;
}

function extract(sources: TypesetProfileSourceInput[]): TypesetProfileExtraction {
  const profile = extractTypesetProfile(sources);
  return { profile, settings: typesetProfileToSettings(profile) };
}

export function registerTypesetProfileRoutes(
  app: FastifyInstance,
  context: { store: Store }
): void {
  const dataDir = context.store.dataDir;

  app.get(`${API_PREFIX}/typeset/profiles`, async () => ({
    profiles: listTypesetProfiles(dataDir)
  }));

  app.post(`${API_PREFIX}/typeset/profiles/extract`, async (request, reply) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const sources = parseSources(body);
    if (sources.length === 0) return badRequest(reply, '需要模板/范文/说明文档的本机路径（path 或 sources）');
    try {
      return extract(sources);
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '提取排版规格失败');
    }
  });

  app.post(`${API_PREFIX}/typeset/profiles/import`, async (request, reply) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const sources = parseSources(body);
    if (sources.length === 0) return badRequest(reply, '需要模板/范文/说明文档的本机路径（path 或 sources）');
    const name =
      typeof body.name === 'string' && body.name.trim()
        ? body.name.trim()
        : sources[0]?.path.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') ?? '未命名规格';
    try {
      const { profile, settings } = extract(sources);
      const saved = saveTypesetProfile(dataDir, { name, profile });
      return { saved, settings };
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '提取/保存排版规格失败');
    }
  });

  app.get(`${API_PREFIX}/typeset/profiles/:id`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const record = getTypesetProfileRecord(dataDir, id);
    if (!record) return notFound(reply, '规格不存在');
    return { ...record, settings: typesetProfileToSettings(record.profile) };
  });

  // 「按规格排版」：把规格物化成模板库条目，Word 端用现有排版库通道套用（含快照撤销）。
  app.post(`${API_PREFIX}/typeset/profiles/:id/materialize`, async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      const result = materializeTypesetProfile(dataDir, id);
      if (!result) return notFound(reply, '规格不存在');
      return {
        templateId: result.manifest.id,
        templateName: result.templateName,
        warnings: result.warnings
      };
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '按规格生成模板失败');
    }
  });

  app.post(`${API_PREFIX}/typeset/profiles`, async (request, reply) => {
    const body = (request.body ?? {}) as { name?: unknown; profile?: unknown };
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';
    if (!name) return badRequest(reply, '规格名称不能为空');
    let profile: TypesetProfile;
    try {
      profile = normalizeTypesetProfile(body.profile);
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : 'profile 不合法');
    }
    const saved = saveTypesetProfile(dataDir, { name, profile });
    return { saved, settings: typesetProfileToSettings(saved.profile) };
  });

  app.patch(`${API_PREFIX}/typeset/profiles/:id`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { name?: unknown; profile?: unknown };
    const input: { name?: string; profile?: TypesetProfile } = {};
    if (typeof body.name === 'string' && body.name.trim()) input.name = body.name.trim().slice(0, 80);
    if (body.profile !== undefined) {
      try {
        input.profile = normalizeTypesetProfile(body.profile);
      } catch (error) {
        return badRequest(reply, error instanceof Error ? error.message : 'profile 不合法');
      }
    }
    if (Object.keys(input).length === 0) return badRequest(reply, '需要 name 或 profile');
    const updated = updateTypesetProfileRecord(dataDir, id, input);
    if (!updated) return notFound(reply, '规格不存在');
    return { saved: updated, settings: typesetProfileToSettings(updated.profile) };
  });

  app.delete(`${API_PREFIX}/typeset/profiles/:id`, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!deleteTypesetProfile(dataDir, id)) return notFound(reply, '规格不存在');
    return { ok: true };
  });
}
