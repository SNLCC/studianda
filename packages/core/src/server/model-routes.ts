/**
 * 模型服务商与用途分配接口。
 *
 * - GET  /model/catalog   服务商、展平后的模型列表、四个用途的当前绑定；
 * - PUT  /model/providers 整体保存服务商列表（校验 Base URL、id、模型 id）；
 * - PUT  /model/tasks     设置某个用途绑定的模型（profileId = providerId|modelId）。
 *
 * 密钥仍只走 /secrets / 宿主加密文件，这里只返回 has_key 状态。
 */
import type { FastifyInstance } from 'fastify';
import { API_PREFIX, type ModelTaskUpdate } from '@studianda/shared';
import {
  buildModelCatalog,
  isModelTaskId,
  migrateLegacyProviderModels,
  saveProviders,
  saveTaskBinding
} from '../model-providers.js';
import type { SecretStore } from '../secrets.js';
import type { Store } from '../store.js';
import { badRequest } from './http.js';

export interface ModelRouteOptions {
  store: Store;
  secrets: SecretStore;
}

export function registerModelRoutes(app: FastifyInstance, options: ModelRouteOptions): void {
  // 一次性清理旧版预置模型；新版本的模型必须由用户读取后选择。
  migrateLegacyProviderModels(options.store);
  app.get(`${API_PREFIX}/model/catalog`, async () =>
    buildModelCatalog(options.store.getSettings(), options.secrets)
  );

  app.put(`${API_PREFIX}/model/providers`, async (request, reply) => {
    const body = (request.body ?? {}) as { providers?: unknown };
    if (!Array.isArray(body.providers)) return badRequest(reply, 'providers 必须是数组');
    try {
      return saveProviders(options.store, body.providers, options.secrets);
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '保存服务商失败');
    }
  });

  app.put(`${API_PREFIX}/model/tasks`, async (request, reply) => {
    const body = (request.body ?? {}) as Partial<ModelTaskUpdate>;
    if (!isModelTaskId(body.task)) return badRequest(reply, '未知的用途');
    if (body.profile_id !== null && typeof body.profile_id !== 'string') {
      return badRequest(reply, 'profile_id 必须是字符串或 null');
    }
    try {
      return saveTaskBinding(
        options.store,
        body.task,
        body.profile_id ? body.profile_id : null,
        options.secrets
      );
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '保存用途分配失败');
    }
  });
}
