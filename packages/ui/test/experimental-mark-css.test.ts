import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('ExperimentalMark 样式', () => {
  it('字形来自随包字体变量，朱印底色来自品牌朱红', () => {
    const css = readFileSync(new URL('../src/styles/styles.css', import.meta.url), 'utf8');
    const start = css.indexOf('.kr-exp-mark__field {');
    const end = css.indexOf('.kr-ai-image-frame', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const rule = css.slice(start, end);
    expect(rule).toContain('font-family: var(--kr-font-kai)');
    expect(rule).toContain('background: var(--kr-vermilion)');
    expect(rule).toContain('color: var(--kr-paper-raised)');
  });
});
