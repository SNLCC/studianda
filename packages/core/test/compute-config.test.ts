import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { readComputeConfig, saveComputeConfig, COMPUTE_API_KEY_SECRET } from '../src/compute-config.js';
import { SecretStore } from '../src/secrets.js';
import { Store } from '../src/store.js';

const root = mkdtempSync(path.join(tmpdir(), 'studianda-compute-config-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('compute config', () => {
  it('stores endpoint/model and encrypted key independently from translation', () => {
    const store = new Store(path.join(root, 'db'));
    const secrets = new SecretStore();
    try {
      const saved = saveComputeConfig(store, secrets, {
        base_url: 'http://127.0.0.1:11434/v1',
        model: 'qwen2.5:7b',
        api_key: 'local-key',
      });
      expect(saved.configured).toBe(true);
      expect(saved.has_api_key).toBe(true);
      expect(secrets.get(COMPUTE_API_KEY_SECRET)).toBe('local-key');
      expect(readComputeConfig(store, secrets).model).toBe('qwen2.5:7b');
      const cleared = saveComputeConfig(store, secrets, { clear_api_key: true });
      expect(cleared.has_api_key).toBe(false);
    } finally {
      store.close();
    }
  });
});
