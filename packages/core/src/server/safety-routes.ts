/**
 * 内容安全二次判定路由。
 *
 * 只做审核，不落库、不返回被审正文；由客户端在本机规则命中后调用。
 */
import type { FastifyInstance } from 'fastify';
import { API_PREFIX, type SafetyReviewResult } from '@studianda/shared';
import type { SecretStore } from '../secrets.js';
import type { Store } from '../store.js';
import { reviewGeneratedContent } from '../safety-review.js';

export interface SafetyRouteOptions {
  store: Store;
  secrets: SecretStore;
}

export function registerSafetyRoutes(app: FastifyInstance, options: SafetyRouteOptions): void {
  app.post(`${API_PREFIX}/safety/review`, async (request): Promise<SafetyReviewResult> => {
    const body = (request.body ?? {}) as { text?: unknown };
    const text = typeof body.text === 'string' ? body.text : '';
    return reviewGeneratedContent(options.store, options.secrets, text);
  });
}
