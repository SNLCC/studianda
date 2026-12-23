// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent } from '@testing-library/react';
import { onHostKeyDown, setHostRoot } from '../src/host-scope.js';

afterEach(() => {
  cleanup();
  setHostRoot(null);
  document.body.innerHTML = '';
});

function makeScope() {
  const host = document.createElement('div');
  const inside = document.createElement('button');
  host.appendChild(inside);
  const outside = document.createElement('button');
  document.body.append(host, outside);
  return { host, inside, outside };
}

describe('host-scope onHostKeyDown', () => {
  it('未设置宿主根时整窗生效，cleanup 后解除监听', () => {
    const listener = vi.fn();
    const remove = onHostKeyDown(listener);
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(listener).toHaveBeenCalledTimes(2);

    remove();
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('设置宿主根后只响应根内按键，根外与 window/document 直发不触发', () => {
    const { host, inside, outside } = makeScope();
    setHostRoot(host);
    const listener = vi.fn();
    const remove = onHostKeyDown(listener);

    fireEvent.keyDown(inside, { key: 'Escape' });
    expect(listener).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(outside, { key: 'Escape' });
    fireEvent.keyDown(document.body, { key: 'Escape' });
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(listener).toHaveBeenCalledTimes(1);

    remove();
    fireEvent.keyDown(inside, { key: 'Escape' });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('setHostRoot(null) 后恢复整窗语义', () => {
    const { host, outside } = makeScope();
    setHostRoot(host);
    const listener = vi.fn();
    const remove = onHostKeyDown(listener);

    fireEvent.keyDown(outside, { key: 'a' });
    expect(listener).not.toHaveBeenCalled();

    setHostRoot(null);
    fireEvent.keyDown(window, { key: 'a' });
    fireEvent.keyDown(outside, { key: 'a' });
    expect(listener).toHaveBeenCalledTimes(2);
    remove();
  });

  it('capture=true 在宿主根内捕获阶段触发，cleanup 同时解除捕获监听', () => {
    const { host, inside } = makeScope();
    setHostRoot(host);
    const captured = vi.fn();
    const bubbled = vi.fn();
    const stop = (event: KeyboardEvent): void => event.stopPropagation();
    inside.addEventListener('keydown', stop);
    const removeCapture = onHostKeyDown(captured, true);
    const removeBubble = onHostKeyDown(bubbled);

    fireEvent.keyDown(inside, { key: 'z', ctrlKey: true });
    // 捕获阶段先于目标上的 stopPropagation，冒泡监听被拦截。
    expect(captured).toHaveBeenCalledTimes(1);
    expect(bubbled).not.toHaveBeenCalled();

    removeCapture();
    fireEvent.keyDown(inside, { key: 'z', ctrlKey: true });
    expect(captured).toHaveBeenCalledTimes(1);
    removeBubble();
    inside.removeEventListener('keydown', stop);
  });
});
