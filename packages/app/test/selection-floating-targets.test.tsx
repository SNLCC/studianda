// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createPortal } from 'react-dom';
import type { MouseEvent as ReactMouseEvent } from 'react';
import { isReaderFloatingLayerTarget } from '../src/selection-dom.js';

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

describe('阅读器浮层内的鼠标事件', () => {
  it('识别选区快捷菜单等浮层目标，不把菜单内点击当成阅读区鼠标抬起', () => {
    document.body.innerHTML = [
      '<div class="kr-reader__scroll"><div class="kr-pdf-page"></div></div>',
      '<div class="kr-selection-actions"><button id="ask">提问</button></div>'
    ].join('');
    expect(isReaderFloatingLayerTarget(document.getElementById('ask'))).toBe(true);
    expect(isReaderFloatingLayerTarget(document.querySelector('.kr-pdf-page'))).toBe(false);
    expect(isReaderFloatingLayerTarget(null)).toBe(false);
  });

  it('portal 到 body 的菜单按钮 mouseup 不会触发阅读区清草稿', () => {
    const clearCrossDraft = vi.fn();
    const onMouseUpCapture = vi.fn((event: ReactMouseEvent<HTMLDivElement>) => {
      // 与 StudiandaApp 的 handleSelectionMouseUp 相同的排除顺序。
      if (isReaderFloatingLayerTarget(event.target)) return;
      clearCrossDraft();
    });
    render(
      <div className="kr-reader__scroll" onMouseUpCapture={onMouseUpCapture}>
        {createPortal(
          <div className="kr-selection-actions">
            <button type="button">提问</button>
          </div>,
          document.body
        )}
      </div>
    );
    const button = screen.getByRole('button', { name: '提问' });
    fireEvent.mouseUp(button);
    fireEvent.click(button);
    expect(onMouseUpCapture).toHaveBeenCalledTimes(1);
    expect(clearCrossDraft).not.toHaveBeenCalled();
  });
});
