// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import {
  ExperimentalMark,
  EXPERIMENTAL_MARK_LABEL,
  EXPERIMENTAL_MARK_TEXT,
  EXPERIMENTAL_MARK_TITLE
} from '../src/index.js';

afterEach(cleanup);

describe('ExperimentalMark（实验朱印）', () => {
  it('显示随包字体的“实验”二字，并给读屏一个“实验性功能”的名称', () => {
    render(<ExperimentalMark />);
    const mark = screen.getByRole('img', { name: EXPERIMENTAL_MARK_LABEL });
    expect(mark.getAttribute('data-experimental')).toBe('true');
    expect(mark.getAttribute('title')).toBe(EXPERIMENTAL_MARK_TITLE);
    expect(mark.style.getPropertyValue('--kr-exp-mark-size')).toBe('22px');
    const field = mark.querySelector('.kr-exp-mark__field');
    expect(field?.textContent).toBe(EXPERIMENTAL_MARK_TEXT);
    expect(field?.getAttribute('aria-hidden')).toBe('true');
  });

  it('size 等比缩放，非法尺寸回退 22px，并保留调用方类名', () => {
    const { rerender } = render(<ExperimentalMark size={32} className="extra" />);
    const mark = screen.getByRole('img', { name: EXPERIMENTAL_MARK_LABEL });
    expect(mark.classList.contains('kr-exp-mark')).toBe(true);
    expect(mark.classList.contains('extra')).toBe(true);
    expect(mark.style.getPropertyValue('--kr-exp-mark-size')).toBe('32px');
    rerender(<ExperimentalMark size={0} />);
    expect(screen.getByRole('img', { name: EXPERIMENTAL_MARK_LABEL }).style.getPropertyValue('--kr-exp-mark-size')).toBe('22px');
  });

});
