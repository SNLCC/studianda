/**
 * 联网搜索路由：设置/测试 + Agent 侧 search/fetch/turn-context。
 *
 * `turn-context` 由前端在发送消息前写入，Core 据此做模式门禁与每轮预算；
 * 2b 外部 agent 没有 turn-context，只做配置/限流门禁。
 */
import type { FastifyInstance } from 'fastify';
import { API_PREFIX, type AgentTurnContextInput, type WebSearchConfigUpdate } from '@studianda/shared';
import { badRequest } from './http.js';
import type { SecretStore } from '../secrets.js';
import type { Store } from '../store.js';
import {
  getWebSearchConfig,
  saveWebSearchConfig,
  webSearchConfigForUse,
  webSearchConfigForTest,
  WebSearchConfigError
} from '../web-search-config.js';
import { WebSearchRuntime, WebSearchRuntimeError } from '../web-search.js';
import type { HostResolver } from '../web-fetch-policy.js';

export interface WebSearchRouteOptions {
  store: Store;
  secrets: SecretStore;
  /** 抓取域名解析（测试注入，默认系统 DNS）。 */
  resolveHost?: HostResolver;
}

function statusOf(error: unknown): number {
  if (error instanceof WebSearchRuntimeError) return error.status;
  if (error instanceof WebSearchConfigError) return error.status;
  return 500;
}

function codeOf(error: unknown): string {
  if (error instanceof WebSearchRuntimeError) return error.code;
  if (error instanceof WebSearchConfigError) return 'bad_request';
  return 'core_error';
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function fail(reply: Parameters<typeof badRequest>[0], error: unknown) {
  const status = statusOf(error);
  if (status === 400) return badRequest(reply, messageOf(error));
  return reply.code(status).send({ error: codeOf(error), message: messageOf(error) });
}

export function registerWebSearchRoutes(app: FastifyInstance, options: WebSearchRouteOptions): void {
  const runtime = new WebSearchRuntime(options.resolveHost ? { resolveHost: options.resolveHost } : {});

  app.get(`${API_PREFIX}/web-search/config`, async () => getWebSearchConfig(options.store, options.secrets));

  app.put(`${API_PREFIX}/web-search/config`, async (request, reply) => {
    const body = (request.body ?? {}) as WebSearchConfigUpdate;
    try {
      return saveWebSearchConfig(options.store, options.secrets, body);
    } catch (error) {
      return fail(reply, error);
    }
  });

  app.post(`${API_PREFIX}/web-search/test`, async (_request, reply) => {
    try {
      const config = webSearchConfigForTest(options.store, options.secrets);
      return await runtime.check(config);
    } catch (error) {
      return fail(reply, error);
    }
  });

  app.post(`${API_PREFIX}/agent/turn-context`, async (request, reply) => {
    const body = (request.body ?? {}) as Partial<AgentTurnContextInput>;
    try {
      if (typeof body.agentName !== 'string' || !body.agentName.trim()) {
        throw new WebSearchRuntimeError(400, 'bad_request', 'agentName 不能为空');
      }
      const mode = body.mode;
      if (mode !== 'only-source' && mode !== 'source-first' && mode !== 'open') {
        throw new WebSearchRuntimeError(400, 'bad_request', 'mode 必须是 only-source / source-first / open');
      }
      runtime.setTurnContext({
        agentName: body.agentName.trim(),
        mode,
        searchEnabled: Boolean(body.searchEnabled),
        nativeWeb: Boolean(body.nativeWeb),
        turnId: typeof body.turnId === 'string' ? body.turnId : String(Date.now())
      });
      return { ok: true };
    } catch (error) {
      return fail(reply, error);
    }
  });

  app.post(`${API_PREFIX}/agent/web/search`, async (request, reply) => {
    const body = (request.body ?? {}) as {
      agentName?: unknown;
      queries?: unknown;
      count?: unknown;
      question?: unknown;
    };
    try {
      if (typeof body.agentName !== 'string' || !body.agentName.trim()) {
        throw new WebSearchRuntimeError(400, 'bad_request', 'agentName 不能为空');
      }
      const queries = Array.isArray(body.queries)
        ? body.queries.filter((item): item is string => typeof item === 'string')
        : typeof body.queries === 'string'
          ? [body.queries]
          : [];
      const count = typeof body.count === 'number' ? body.count : undefined;
      const config = webSearchConfigForUse(options.store, options.secrets);
      const response = await runtime.search(config, {
        agentName: body.agentName.trim(),
        queries,
        ...(count === undefined ? {} : { count }),
        ...(typeof body.question === 'string' && body.question.trim() ? { question: body.question.trim() } : {})
      });
      return { ok: true, data: response };
    } catch (error) {
      return fail(reply, error);
    }
  });

  app.post(`${API_PREFIX}/agent/web/fetch`, async (request, reply) => {
    const body = (request.body ?? {}) as { agentName?: unknown; url?: unknown };
    try {
      if (typeof body.agentName !== 'string' || !body.agentName.trim()) {
        throw new WebSearchRuntimeError(400, 'bad_request', 'agentName 不能为空');
      }
      if (typeof body.url !== 'string' || !body.url.trim()) {
        throw new WebSearchRuntimeError(400, 'bad_request', 'url 不能为空');
      }
      const config = webSearchConfigForUse(options.store, options.secrets);
      const response = await runtime.fetch(config, { agentName: body.agentName.trim(), url: body.url.trim() });
      return { ok: true, data: response };
    } catch (error) {
      return fail(reply, error);
    }
  });
}
