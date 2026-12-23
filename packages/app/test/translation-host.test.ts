import { describe, expect, it } from 'vitest';
import type { RuntimeAdapter } from '@studianda/host';
import {
  canOpenTranslationWindow,
  resolveTranslationOpenStrategy
} from '../src/translation-host.js';

function adapter(
  overrides: Partial<Pick<RuntimeAdapter, 'openTranslationWindow' | 'capabilities'>>
): Pick<RuntimeAdapter, 'openTranslationWindow' | 'capabilities'> {
  return overrides;
}

describe('translation host capability', () => {
  it('uses a real window when the host implements the optional capability', () => {
    const target = adapter({
      openTranslationWindow: async () => ({ ok: true })
    });
    expect(canOpenTranslationWindow(target)).toBe(true);
    expect(resolveTranslationOpenStrategy(target)).toBe('window');
  });

  it('falls back to the in-reader translation panel when the capability is absent', () => {
    expect(resolveTranslationOpenStrategy(adapter({}))).toBe('inline');
    expect(
      resolveTranslationOpenStrategy(
        adapter({ capabilities: { kind: 'dsh', translationWindow: false } })
      )
    ).toBe('inline');
  });

  it('does not trust a method when the capability matrix disables the window', () => {
    const target = adapter({
      capabilities: { kind: 'web', translationWindow: false },
      openTranslationWindow: async () => ({ ok: true })
    });
    expect(canOpenTranslationWindow(target)).toBe(false);
    expect(resolveTranslationOpenStrategy(target)).toBe('inline');
  });
});
