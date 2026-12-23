import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  ParsingConfigError,
  checkParsingService,
  getParsingConfig,
  parsingConfigForUse,
  saveParsingConfig
} from '../src/parsing-config.js';
import { SecretStore } from '../src/secrets.js';
import { Store } from '../src/store.js';

/** MinerU 外部解析配置：直连官方地址，不依赖已移除的模型服务。 */
const roots: string[] = [];
function setup(): { store: Store; secrets: SecretStore } {
  const dir = mkdtempSync(path.join(tmpdir(), 'studianda-parsing-mineru-'));
  roots.push(dir);
  return { store: new Store(dir), secrets: new SecretStore() };
}
afterAll(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('页面识别配置（MinerU）', () => {
  it('默认是本机 local，没有 Token', () => {
    const { store, secrets } = setup();
    try {
      const config = getParsingConfig(store, secrets);
      expect(config).toMatchObject({
        mode: 'local',
        mineru_online_model: 'vlm',
        allow_remote: false,
        auto_ocr: false,
        has_key: false
      });
    } finally {
      store.close();
    }
  });

  it('MinerU 在线：必须先允许远程，且需要 API Token', () => {
    const { store, secrets } = setup();
    try {
      expect(() =>
        saveParsingConfig(store, secrets, { mode: 'mineru_online' })
      ).toThrow(/API Token/);
      expect(() =>
        saveParsingConfig(store, secrets, { mode: 'mineru_online', allow_remote: true })
      ).toThrow(/API Token/);
      expect(() =>
        saveParsingConfig(store, secrets, {
          mode: 'mineru_online',
          allow_remote: false,
          service_key: 'mineru-token-123'
        })
      ).toThrow(/允许向 mineru.net 发送页面图像/);
      const saved = saveParsingConfig(store, secrets, {
        mode: 'mineru_online',
        allow_remote: true,
        service_key: 'mineru-token-123'
      });
      expect(saved).toMatchObject({ mode: 'mineru_online', allow_remote: true, has_key: true });
      // 配置接口不回传密钥。
      expect(JSON.stringify(saved)).not.toContain('mineru-token-123');
      expect(secrets.get('parsing.service_key')).toBe('mineru-token-123');
    } finally {
      store.close();
    }
  });

  it('MinerU 轻量解析无需 Token', () => {
    const { store, secrets } = setup();
    try {
      const saved = saveParsingConfig(store, secrets, {
        mode: 'mineru_agent',
        allow_remote: true
      });
      expect(saved).toMatchObject({ mode: 'mineru_agent', has_key: false });
    } finally {
      store.close();
    }
  });

  it('拒绝未知模式与在线模型', () => {
    const { store, secrets } = setup();
    try {
      expect(() =>
        saveParsingConfig(store, secrets, { mode: 'vision' as never })
      ).toThrow(ParsingConfigError);
      expect(() =>
        saveParsingConfig(store, secrets, {
          mode: 'mineru_online',
          allow_remote: true,
          mineru_online_model: 'other' as never,
          service_key: 't'
        })
      ).toThrow(/不支持的在线解析模型/);
    } finally {
      store.close();
    }
  });

  it('parsingConfigForUse 对外部解析做请求前校验', () => {
    const { store, secrets } = setup();
    try {
      expect(parsingConfigForUse(store, secrets).mode).toBe('local');
      store.updateSettings({ 'parsing.mode': 'mineru_agent', 'parsing.allow_remote': 'false' });
      expect(() => parsingConfigForUse(store, secrets)).toThrow(/允许向 mineru.net/);
      store.updateSettings({ 'parsing.allow_remote': 'true' });
      expect(parsingConfigForUse(store, secrets).mode).toBe('mineru_agent');
    } finally {
      store.close();
    }
  });

  it('自检只报告配置状态，不发网络请求', () => {
    const { store, secrets } = setup();
    try {
      expect(checkParsingService(store, secrets)).toMatchObject({ mode: 'local', tier: '本机' });
      saveParsingConfig(store, secrets, { mode: 'mineru_agent', allow_remote: true });
      const agent = checkParsingService(store, secrets);
      expect(agent).toMatchObject({ mode: 'mineru_agent', tier: '公网', ok: true });
      saveParsingConfig(store, secrets, { mode: 'mineru_online', allow_remote: true, service_key: 't' });
      expect(checkParsingService(store, secrets)).toMatchObject({ ok: true });
    } finally {
      store.close();
    }
  });
});
