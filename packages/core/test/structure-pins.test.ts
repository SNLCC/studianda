import { describe, expect, it } from 'vitest';
import { applyStructurePins, parseStructurePins, structurePinsKey } from '../src/structure-pins.js';
import type { DocumentStructureIndex } from '@studianda/shared';

function index(): DocumentStructureIndex {
  return {
    documentId: 'doc',
    entries: [
      { id: 's:0', title: '第一节', level: 1, pageStart: 1, pageEnd: 10, source: 'heading', confidence: 0.9, status: 'verified' },
      { id: 's:1', title: '第二节', level: 1, pageStart: 11, pageEnd: 20, source: 'heading', confidence: 0.9, status: 'verified' },
      { id: 's:2', title: '第三节', level: 1, pageStart: 21, pageEnd: 30, source: 'heading', confidence: 0.9, status: 'verified' }
    ],
    offset: null,
    anomalies: [],
    stats: { sections: 3, toc: 0, merged: 3, verified: 3, needsReview: 0 }
  };
}

describe('structure pins', () => {
  it('end：把该节结束页缩短到指定页', () => {
    const result = applyStructurePins(index(), [
      { action: 'end', sectionStart: 11, endPage: 14, created: 'x' }
    ]);
    expect(result.entries[1]).toMatchObject({ pageStart: 11, pageEnd: 14 });
    expect(result.stats.merged).toBe(3);
  });

  it('end 不会越过自动结束页（避免吞掉下一节）', () => {
    const result = applyStructurePins(index(), [
      { action: 'end', sectionStart: 11, endPage: 99, created: 'x' }
    ]);
    expect(result.entries[1]?.pageEnd).toBe(20);
  });

  it('merge：删除该节并把上一节延长到它的结束页', () => {
    const result = applyStructurePins(index(), [
      { action: 'merge', sectionStart: 11, created: 'x' }
    ]);
    expect(result.entries).toHaveLength(2);
    expect(result.entries[0]).toMatchObject({ pageStart: 1, pageEnd: 20 });
    expect(result.stats.merged).toBe(2);
  });

  it('坏 JSON/非法条目当空处理', () => {
    expect(parseStructurePins('')).toEqual([]);
    expect(parseStructurePins('not json')).toEqual([]);
    expect(parseStructurePins(JSON.stringify([{ action: 'x', sectionStart: 1 }]))).toEqual([]);
    expect(structurePinsKey('doc-1')).toBe('structure.pins.doc-1');
  });
});
