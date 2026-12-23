// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { RuntimeAdapter } from '@studianda/host';
import { WordAddinSettingsPanel } from '../src/WordAddinSettingsPanel.js';

afterEach(cleanup);

describe('Word 集成的显式启用', () => {
  it('默认不启用；点击启用后状态变更为已启用并显示说明', async () => {
    const adapter = {
      getWordAddinStatus: vi.fn(async () => ({ supported: true, enabled: false, installed: false, current: false })),
      installWordAddin: vi.fn(async () => ({ ok: true, message: '已启用并安装 Word 加载项。', supported: true, enabled: true, installed: true, current: true })),
      uninstallWordAddin: vi.fn(async () => ({ ok: true, message: '已停用', supported: true, enabled: false, installed: false, current: false }))
    } as unknown as RuntimeAdapter;
    render(<WordAddinSettingsPanel adapter={adapter} />);
    await screen.findByText(/未启用：勘读不会自动改动 Word 的启动目录/);
    expect(screen.queryByRole('button', { name: '停用并移除 Word 加载项' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '启用并安装 Word 加载项' }));
    await waitFor(() => expect(adapter.installWordAddin).toHaveBeenCalledTimes(1));
    await screen.findByText(/已启用：Word 启动目录中的模板与当前版本一致/);
    expect(screen.getByRole('status').textContent).toContain('已启用并安装 Word 加载项');
    fireEvent.click(screen.getByRole('button', { name: '停用并移除 Word 加载项' }));
    await waitFor(() => expect(adapter.uninstallWordAddin).toHaveBeenCalledTimes(1));
    await screen.findByText(/未启用：勘读不会自动改动 Word 的启动目录/);
  });
});
