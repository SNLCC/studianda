import { describe, expect, it } from 'vitest';
import { parseReaderTabGroups } from '../src/reader-tabs-storage.js';

describe('parseReaderTabGroups', () => {
  it('keeps valid groups and lowercases colours', () => {
    expect(
      parseReaderTabGroups([
        { id: 'g:1', name: '毕业论文', color: '#4F6F5A' },
        { id: 'proj:p1', name: ' 项目 A ', color: '#a66b32' }
      ])
    ).toEqual([
      { id: 'g:1', name: '毕业论文', color: '#4f6f5a' },
      { id: 'proj:p1', name: '项目 A', color: '#a66b32' }
    ]);
  });

  it('drops malformed and duplicate groups', () => {
    expect(
      parseReaderTabGroups([
        null,
        { id: '', name: 'x', color: '#4f6f5a' },
        { id: 'g:1', name: '', color: '#4f6f5a' },
        { id: 'g:2', name: 'x', color: 'red' },
        { id: 'g:1', name: 'first', color: '#4f6f5a' },
        { id: 'g:1', name: 'dup', color: '#a66b32' }
      ])
    ).toEqual([{ id: 'g:1', name: 'first', color: '#4f6f5a' }]);
  });

  it('returns an empty list for missing or non-array values', () => {
    expect(parseReaderTabGroups(undefined)).toEqual([]);
    expect(parseReaderTabGroups(null)).toEqual([]);
    expect(parseReaderTabGroups({ id: 'g:1' })).toEqual([]);
  });
});
