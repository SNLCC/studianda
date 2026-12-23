import { describe, expect, it } from 'vitest';
import { assertFetchTargetAllowed, isPrivateAddress } from '../src/web-fetch-policy.js';

const publicResolve = async (): Promise<string[]> => ['93.184.216.34'];

function target(url: string) {
  return new URL(url);
}

describe('isPrivateAddress', () => {
  it('classifies loopback, private, link-local, CGNAT, and reserved addresses', () => {
    for (const address of [
      '127.0.0.1', '127.9.9.9', '10.0.0.1', '172.16.0.1', '172.31.255.254', '192.168.1.10',
      '169.254.1.1', '100.64.0.1', '198.18.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255',
      '::1', '::', 'fd00::1', 'fe80::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1'
    ]) {
      expect(isPrivateAddress(address), address).toBe(true);
    }
  });

  it('treats public addresses as reachable', () => {
    for (const address of ['93.184.216.34', '8.8.8.8', '2606:4700::1111', '172.15.0.1', '172.32.0.1']) {
      expect(isPrivateAddress(address), address).toBe(false);
    }
  });
});

describe('fetch target policy', () => {
  it('rejects hosts that resolve to a private address', async () => {
    await expect(assertFetchTargetAllowed({
      url: target('https://intranet.test/x'),
      resolveHost: async () => ['192.168.1.10']
    })).rejects.toMatchObject({ code: 'private_address' });
  });

  it('rejects private IP literals without resolving', async () => {
    await expect(assertFetchTargetAllowed({
      url: target('https://127.0.0.1/secret'),
      resolveHost: publicResolve
    })).rejects.toMatchObject({ code: 'private_address' });
  });

  it('allows public targets', async () => {
    await expect(assertFetchTargetAllowed({
      url: target('https://paper.test/page'),
      resolveHost: publicResolve
    })).resolves.toBeUndefined();
  });

  it('rejects unresolvable hosts', async () => {
    await expect(assertFetchTargetAllowed({
      url: target('https://missing.invalid/'),
      resolveHost: async () => { throw new Error('ENOTFOUND'); }
    })).rejects.toMatchObject({ code: 'unresolvable_host' });
  });
});

