import { describe, expect, it } from 'vitest';
import type { TypesetProfile, WordAddinDocumentFormatSnapshot } from '@studianda/shared';
import { profileDiffRows } from '../src/typeset-profile-diff.js';

function sampleProfile(): TypesetProfile {
  return {
    schemaVersion: 1,
    page: {
      widthTw: 11906,
      heightTw: 16838,
      topMarginTw: 1418,
      bottomMarginTw: 1418,
      leftMarginTw: 1701,
      rightMarginTw: 1417,
      headerTw: 851,
      footerTw: 992
    },
    styles: {
      body: {
        font: { eastAsia: '思源宋体', latin: 'Liberation Serif', sizeHalfPt: 24 },
        lineRule: 1,
        indentChars: 2
      },
      headings: [{ level: 1, font: { eastAsia: '思源黑体', sizeHalfPt: 32 } }]
    },
    sections: [{ index: 1, header: { odd: 'XX大学硕士学位论文' }, footer: {} }],
    cover: { detected: false, fields: [] },
    warnings: [],
    evidence: [],
    sources: []
  };
}

function sampleCurrent(): WordAddinDocumentFormatSnapshot {
  return {
    page: { topMarginTw: 1440, bottomMarginTw: 1440, leftMarginTw: 1800, rightMarginTw: 1800, headerTw: 851, footerTw: 992 },
    body: { sizeHalfPt: 21, lineRule: 0, indentChars: 0, eastAsia: 'Noto Sans CJK SC', latin: 'Liberation Sans' },
    headings: [{ level: 1, sizeHalfPt: 44, eastAsia: 'Noto Sans CJK SC' }],
    headerOdd: ''
  };
}

describe('typeset profile diff rows', () => {
  it('lists profile fields with current and target values and marks changes', () => {
    const rows = profileDiffRows(sampleCurrent(), sampleProfile());
    const byLabel = new Map(rows.map((row) => [row.label, row]));
    expect(byLabel.get('上边距')).toMatchObject({ current: '2.54cm', target: '2.50cm', changed: true });
    expect(byLabel.get('正文字号')).toMatchObject({ current: '10.5pt', target: '12pt', changed: true });
    expect(byLabel.get('正文行距')).toMatchObject({ current: '单倍', target: '1.5 倍', changed: true });
    expect(byLabel.get('正文首行缩进')).toMatchObject({ current: '0 字符', target: '2 字符', changed: true });
    expect(byLabel.get('正文中文字体')).toMatchObject({ current: 'Noto Sans CJK SC', target: '思源宋体', changed: true });
    expect(byLabel.get('标题 1 字号')).toMatchObject({ current: '22pt', target: '16pt', changed: true });
    expect(byLabel.get('页眉文字')).toMatchObject({ current: '—', target: 'XX大学硕士学位论文', changed: true });
    // 两侧相同的项不算变化。
    expect(rows.some((row) => row.label === '页眉距边界' && row.changed)).toBe(false);
  });

  it('returns an empty list when the profile has nothing comparable', () => {
    const empty: TypesetProfile = {
      schemaVersion: 1,
      page: {},
      styles: { headings: [] },
      sections: [],
      cover: { detected: false, fields: [] },
      warnings: [],
      evidence: [],
      sources: []
    };
    expect(profileDiffRows(undefined, empty)).toEqual([]);
  });

  it('falls back to dashes when the document snapshot is missing', () => {
    const rows = profileDiffRows(undefined, sampleProfile());
    const top = rows.find((row) => row.label === '上边距');
    expect(top?.current).toBe('—');
    expect(top?.changed).toBe(true);
  });
});
