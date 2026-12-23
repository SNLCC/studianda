// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { CiteprocAttribution, CiteprocInlineCredit, CiteprocLaunchNotice } from '../src/ShellChrome.js';
import { WordPickerWindow } from '../src/WordPickerWindow.js';
import type { RuntimeAdapter } from '@studianda/host';

afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('CPAL 1.0 §14 citeproc-js attribution', () => {
  it('renders the complete Exhibit B attribution information', () => {
    const { container } = render(<CiteprocAttribution />);
    const node = container.querySelector('[data-citeproc-attribution]');
    expect(node).not.toBeNull();
    expect(node?.textContent).toContain('(c) Frank Bennett');
    expect(node?.textContent).toContain('citeproc-js implements the Citation Style Language');
    expect(node?.textContent).toContain('https://citationstyles.org/');
    expect(screen.getByRole('note', { name: 'citeproc-js 署名' })).toBe(node);
  });

  it('renders a compact inline credit for citation interfaces', () => {
    const { container } = render(<CiteprocInlineCredit />);
    const node = container.querySelector('[data-citeproc-inline-credit]');
    expect(node?.textContent).toContain('引用样式引擎：citeproc-js');
    expect(node?.textContent).toContain('(c) Frank Bennett');
    expect(node?.textContent).toContain('citeproc-js implements the Citation Style Language');
    expect(node?.textContent).toContain('https://citationstyles.org/');
    expect(screen.getByRole('note', { name: 'citeproc-js 署名' })).toBe(node);
  });

  it('keeps the compact credit in the Word picker window footer', async () => {
    const adapter = { getRuntime: vi.fn(async () => null), closeWordPicker: vi.fn(async () => {}) } as unknown as RuntimeAdapter;
    const { container } = render(<WordPickerWindow adapter={adapter} />);
    const footer = container.querySelector('.kr-word-picker-window__credit');
    expect(footer?.textContent).toContain('citeproc-js');
    expect(footer?.textContent).toContain('(c) Frank Bennett');
    expect(footer?.textContent).toContain('citeproc-js implements the Citation Style Language');
    expect(footer?.textContent).toContain('https://citationstyles.org/');
  });

  it('shows the attribution as a startup splash, then removes it after about three seconds', () => {
    vi.useFakeTimers();
    const { container } = render(<CiteprocLaunchNotice />);
    const node = screen.getByRole('status', { name: 'citeproc-js 署名' });
    expect(node.textContent).toContain('(c) Frank Bennett');
    expect(node.textContent).toContain('citeproc-js implements the Citation Style Language');
    expect(node.textContent).toContain('https://citationstyles.org/');
    act(() => { vi.advanceTimersByTime(3000); });
    expect(container.querySelector('[data-citeproc-launch-notice]')?.className).toContain('is-leaving');
    act(() => { vi.advanceTimersByTime(400); });
    expect(container.querySelector('[data-citeproc-launch-notice]')).toBeNull();
  });
});
