import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { API_PREFIX, TOKEN_HEADER } from '@studianda/shared';
import { buildServer } from '../src/server.js';
import type { ModelProviderRecord } from '@studianda/shared';
import {
  authHeaders,
  buildModelCatalog,
  listProfiles,
  migrateLegacyProviderModels,
  parseProviders,
  parseTaskBindings,
  profileIdOf,
  providerSecretName,
  resolveTaskModel,
  saveProviders,
  saveTaskBinding,
  validateProviders
} from '../src/model-providers.js';
import { SecretStore } from '../src/secrets.js';
import { Store } from '../src/store.js';

function fakeStore(initial: Record<string, string> = {}): Store {
  let settings = { ...initial };
  return {
    getSettings: () => settings,
    updateSettings: (patch: Record<string, string>) => {
      settings = { ...settings, ...patch };
      return settings;
    }
  } as unknown as Store;
}

const deepseek: ModelProviderRecord = {
  id: 'deepseek',
  name: 'DeepSeek',
  base_url: 'https://api.deepseek.com',
  api_type: 'openai',
  auth_type: 'api_key',
  headers: {},
  models: [
    { id: 'deepseek-flash', name: 'DeepSeek Flash', capabilities: ['chat', 'vision'] },
    { id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro', capabilities: ['chat', 'reasoning'] }
  ]
};

const mimoPlan: ModelProviderRecord = {
  id: 'mimo-plan',
  name: 'MiMo Token Plan',
  base_url: 'https://token-plan.test/v1',
  api_type: 'openai',
  auth_type: 'plan',
  headers: { 'x-custom': 'yes' },
  models: [{ id: 'mimo-v2.6-pro', name: 'MiMo Pro', capabilities: ['chat', 'vision'] }]
};

describe('model providers registry', () => {
  it('parses tolerant JSON and rejects unsafe ids', () => {
    expect(parseProviders('')).toEqual([]);
    expect(parseProviders('not json')).toEqual([]);
    expect(parseProviders(JSON.stringify([
      deepseek,
      { id: 'Bad Id!', name: 'bad', base_url: 'https://x', models: [] },
      { id: 'deepseek', name: 'duplicate', base_url: 'https://x', models: [] },
      { id: 'ok', name: '', base_url: 'https://x', models: [{ id: 'm', capabilities: ['bogus'] }] }
    ]))).toHaveLength(2);
  });

  it('validates provider ids, URLs and models before saving', () => {
    expect(() => validateProviders([{ ...deepseek, base_url: 'http://paper.test/v1' }])).toThrow(
      /https/
    );
    expect(() => validateProviders([{ ...deepseek, base_url: '' }])).toThrow(/Base URL/);
    expect(() =>
      validateProviders([{ ...deepseek, id: 'not safe' }])
    ).toThrow(/id/);
    expect(validateProviders([deepseek])[0]!.base_url).toBe('https://api.deepseek.com');
  });

  it('saves providers and task bindings, then resolves them with the provider key', () => {
    const store = fakeStore();
    const secrets = new SecretStore();
    const catalog = saveProviders(store, [deepseek, mimoPlan]);
    expect(catalog.profiles.map((profile) => profile.id)).toContain(
      profileIdOf('deepseek', 'deepseek-flash')
    );

    saveTaskBinding(store, 'chat', profileIdOf('mimo-plan', 'mimo-v2.6-pro'), secrets);
    expect(parseTaskBindings(store.getSettings()['agent.model.tasks'])).toEqual({
      chat: 'mimo-plan|mimo-v2.6-pro'
    });
    expect(store.getSettings()['agent.model.active']).toBe('mimo-plan|mimo-v2.6-pro');

    // 未保存密钥时解析出模型但 apiKey 为空。
    expect(resolveTaskModel(store.getSettings(), secrets, 'chat')?.apiKey).toBeUndefined();
    secrets.set(providerSecretName('mimo-plan'), 'tp-test-key');
    const resolved = resolveTaskModel(store.getSettings(), secrets, 'chat');
    expect(resolved).toMatchObject({
      providerId: 'mimo-plan',
      modelId: 'mimo-v2.6-pro',
      baseUrl: 'https://token-plan.test/v1',
      authType: 'plan',
      apiKey: 'tp-test-key'
    });
    expect(buildModelCatalog(store.getSettings(), secrets).providers[1]?.has_key).toBe(true);

    // 清空绑定后回退为未指定。
    saveTaskBinding(store, 'chat', null, secrets);
    expect(resolveTaskModel(store.getSettings(), secrets, 'chat')).toBeNull();
  });

  it('ignores legacy context window / max output fields left in saved provider settings', () => {
    const store = fakeStore();
    const secrets = new SecretStore();
    // 旧版设置里可能残留 context_window / max_output_tokens：解析时直接忽略，
    // 不迁移、不报错；翻译预算改用 token-budget 里的内置常量。
    const legacySettings = JSON.stringify([
      {
        ...deepseek,
        models: [
          {
            id: 'deepseek-flash',
            capabilities: ['chat'],
            context_window: 65536,
            max_output_tokens: 8192
          }
        ]
      }
    ]);
    const parsed = parseProviders(legacySettings);
    expect(parsed[0]?.models[0]).toEqual({
      id: 'deepseek-flash',
      name: 'deepseek-flash',
      capabilities: ['chat']
    });
    expect(parsed[0]?.models[0]).not.toHaveProperty('context_window');
    expect(parsed[0]?.models[0]).not.toHaveProperty('max_output_tokens');

    // 带残留字段的设置仍能正常绑定/解析，不会因为未知字段报错。
    store.updateSettings({ 'agent.providers': legacySettings });
    saveTaskBinding(store, 'translation', profileIdOf('deepseek', 'deepseek-flash'), secrets);
    const resolved = resolveTaskModel(store.getSettings(), secrets, 'translation');
    expect(resolved?.modelId).toBe('deepseek-flash');
    expect(resolved).not.toHaveProperty('contextWindow');
    expect(resolved).not.toHaveProperty('maxOutputTokens');
  });

  it('lists profiles with capabilities and builds auth headers per auth type', () => {
    const profiles = listProfiles([deepseek, mimoPlan]);
    expect(profiles).toHaveLength(3);
    expect(profiles[0]?.capabilities).toContain('vision');

    const planHeaders = authHeaders(mimoPlan, 'tp-key');
    expect(planHeaders['api-key']).toBe('tp-key');
    expect(planHeaders.authorization).toBeUndefined();
    expect(planHeaders['x-custom']).toBe('yes');

    const apiHeaders = authHeaders(deepseek, 'sk-key');
    expect(apiHeaders.authorization).toBe('Bearer sk-key');

    const anthropicHeaders = authHeaders(
      { ...deepseek, api_type: 'anthropic' },
      'sk-key'
    );
    expect(anthropicHeaders['x-api-key']).toBe('sk-key');
  });
});

describe('model routes', () => {
  it('saves providers and task bindings through HTTP and exposes has_key', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'studianda-model-routes-'));
    const store = new Store(dir);
    const secrets = new SecretStore();
    const token = 'test-token';
    const server = buildServer({ token, version: 'test', store, secrets });
    const headers = { [TOKEN_HEADER]: token };
    try {
      const saved = await server.inject({
        method: 'PUT',
        url: API_PREFIX + '/model/providers',
        headers,
        payload: { providers: [deepseek, mimoPlan] }
      });
      expect(saved.statusCode).toBe(200);
      expect((saved.json() as { profiles: unknown[] }).profiles).toHaveLength(3);

      secrets.set(providerSecretName('mimo-plan'), 'tp-route-key');
      const bound = await server.inject({
        method: 'PUT',
        url: API_PREFIX + '/model/tasks',
        headers,
        payload: { task: 'vision', profile_id: 'mimo-plan|mimo-v2.6-pro' }
      });
      expect(bound.statusCode).toBe(200);
      const catalog = await server.inject({
        method: 'GET',
        url: API_PREFIX + '/model/catalog',
        headers
      });
      expect(catalog.statusCode).toBe(200);
      const body = catalog.json() as {
        bindings: Record<string, string>;
        providers: Array<{ id: string; has_key?: boolean }>;
      };
      expect(body.bindings.vision).toBe('mimo-plan|mimo-v2.6-pro');
      expect(body.providers.find((item) => item.id === 'mimo-plan')?.has_key).toBe(true);

      const bad = await server.inject({
        method: 'PUT',
        url: API_PREFIX + '/model/providers',
        headers,
        payload: { providers: [{ ...deepseek, base_url: 'http://paper.test/v1' }] }
      });
      expect(bad.statusCode).toBe(400);
    } finally {
      await server.close();
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('legacy preset model migration', () => {
  it('clears models that were not user-fetched and stale task bindings', () => {
    const store = fakeStore({
      'agent.providers': JSON.stringify([
        { ...deepseek, models: [{ id: 'deepseek-flash', name: 'DeepSeek Flash', capabilities: ['chat'] }] }
      ]),
      'agent.model.tasks': JSON.stringify({ chat: 'deepseek|deepseek-flash' })
    });
    migrateLegacyProviderModels(store);
    expect(parseProviders(store.getSettings()['agent.providers'])[0]?.models).toEqual([]);
    expect(store.getSettings()['agent.model.tasks']).toBe('{}');
    expect(store.getSettings()['agent.providers.revision']).toBe('2');

    const fetched = fakeStore({
      'agent.providers.revision': '2',
      'agent.providers': JSON.stringify([
        {
          ...deepseek,
          models_fetched: true,
          models: [{ id: 'deepseek-flash', name: 'Flash', capabilities: ['chat'] }]
        }
      ])
    });
    migrateLegacyProviderModels(fetched);
    expect(parseProviders(fetched.getSettings()['agent.providers'])[0]?.models).toHaveLength(1);
  });
});
