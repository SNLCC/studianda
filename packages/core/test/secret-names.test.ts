import { describe, expect, it } from 'vitest';
import { isAllowedSecretName } from '@studianda/shared';

/**
 * 密钥名称白名单回归。
 * 桌面主进程只把白名单内的密钥用 safeStorage 加密写进 secrets.json；
 * 这里与 Core 的 SecretStore 共用 shared 的 isAllowedSecretName。
 */
describe('isAllowedSecretName', () => {
  it('accepts every fixed Core secret name', () => {
    for (const name of [
      'zotero.api_key',
      'zotero.webdav_password',
      'zotero.webdav_user',
      'parsing.service_key',
      'translation.api_key',
      'agent.compute.api_key'
    ]) {
      expect(isAllowedSecretName(name), name).toBe(true);
    }
  });

  it('accepts per-provider model service keys with safe ids', () => {
    for (const name of [
      'agent.provider.deepseek.api_key',
      'agent.provider.mimo-plan.api_key',
      'agent.provider.custom_1.api_key'
    ]) {
      expect(isAllowedSecretName(name), name).toBe(true);
    }
  });

  it('rejects removed service key names and unsafe provider key names', () => {
    for (const name of [
      '',
      'unknown.key',
      'platform.deepseek.api_key',
      'speech.asr_key',
      'search.api_key',
      'zotero.api_key.extra',
      'agent.provider..api_key',
      'agent.provider.Bad!.api_key',
      'agent.provider.deepseek.api_key.extra',
      'agent.provider.deepseek.token'
    ]) {
      expect(isAllowedSecretName(name), name).toBe(false);
    }
  });
});
