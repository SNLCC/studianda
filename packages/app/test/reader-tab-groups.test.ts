import { describe, expect, it } from 'vitest';
import {
  TAB_GROUP_COLORS,
  createManualTabGroupId,
  pickAutoTabGroupColor,
  projectTabGroupId
} from '../src/reader-tab-groups.js';

describe('tab group colors', () => {
  it('picks a color not used by existing groups', () => {
    expect(pickAutoTabGroupColor([])).toBe(TAB_GROUP_COLORS[0]);
    expect(pickAutoTabGroupColor([{ color: TAB_GROUP_COLORS[0]! }])).toBe(TAB_GROUP_COLORS[1]);
    expect(
      pickAutoTabGroupColor([{ color: TAB_GROUP_COLORS[0]! }, { color: TAB_GROUP_COLORS[1]! }])
    ).toBe(TAB_GROUP_COLORS[2]);
  });

  it('cycles only after every palette color is taken', () => {
    const all = TAB_GROUP_COLORS.map((color) => ({ color }));
    expect(pickAutoTabGroupColor(all)).toBe(TAB_GROUP_COLORS[all.length % TAB_GROUP_COLORS.length]);
  });
});

describe('tab group ids', () => {
  it('creates unique manual group ids with a g: prefix', () => {
    const first = createManualTabGroupId();
    const second = createManualTabGroupId();
    expect(first.startsWith('g:')).toBe(true);
    expect(second.startsWith('g:')).toBe(true);
    expect(first).not.toBe(second);
  });

  it('maps a project to a stable group id', () => {
    expect(projectTabGroupId('p1')).toBe('proj:p1');
    expect(projectTabGroupId('p1')).toBe(projectTabGroupId('p1'));
  });
});
