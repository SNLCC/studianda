// @vitest-environment happy-dom
import { useRef, useState, type JSX } from 'react';
import { createPortal } from 'react-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { isPageDomClick } from '../src/page-click.js';

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

describe('isPageDomClick（页面点击的 DOM 归属）', () => {
  it('只认页面 DOM 内的目标；挂在页面外的浮层或空目标不算', () => {
    const host = document.createElement('div');
    const inner = document.createElement('span');
    const portal = document.createElement('div');
    host.appendChild(inner);
    document.body.append(host, portal);
    expect(isPageDomClick(host, inner)).toBe(true);
    expect(isPageDomClick(host, host)).toBe(true);
    expect(isPageDomClick(host, portal)).toBe(false);
    expect(isPageDomClick(host, null)).toBe(false);
    expect(isPageDomClick(null, inner)).toBe(false);
  });

  it('portal 里的「关闭」不会触发下面的页面区域点击；页面内点击仍生效', () => {
    const portalRoot = document.createElement('div');
    portalRoot.id = 'portal-root';
    document.body.appendChild(portalRoot);
    const onPageClick = vi.fn();

    function Harness(): JSX.Element {
      const hostRef = useRef<HTMLDivElement>(null);
      const [open, setOpen] = useState(true);
      return (
        <div
          ref={hostRef}
          data-testid="pdf-page"
          onClick={(event) => {
            if (!isPageDomClick(hostRef.current, event.target)) return;
            onPageClick();
          }}
        >
          页面正文
          {open
            ? createPortal(
                <button type="button" onClick={() => setOpen(false)}>
                  关闭
                </button>,
                portalRoot
              )
            : null}
        </div>
      );
    }

    render(<Harness />);
    // 点浮层里的关闭：浮层关闭，但页面区域点击不能被这次 portal 冒泡触发。
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    expect(screen.queryByRole('button', { name: '关闭' })).toBeNull();
    expect(onPageClick).not.toHaveBeenCalled();
    // 真正点在页面正文上仍然正常命中。
    fireEvent.click(screen.getByTestId('pdf-page'));
    expect(onPageClick).toHaveBeenCalledTimes(1);
  });
});
