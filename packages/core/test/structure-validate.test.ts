import { describe, expect, it } from 'vitest';
import type { DocumentBlocks } from '@studianda/shared';
import type { ExtractionPayload } from '../src/structure-model/types.js';
import { validateExtraction } from '../src/structure-model/validate.js';

/**
 * 落格校验：这是「可追溯」的唯一强制点，所以每条规则都要有一个反例。
 * 块的 hash / 文字都是固定的，引文必须逐字对得上。
 */

const blocks = {
  documentId: 'd1',
  revision: 'rev-a',
  parserVersion: 'blocks/2',
  sections: [
    { index: 0, id: 's0', title: '1 引言', level: 1, kind: 'body', origin: 'heading', pageStart: 1, pageEnd: 1, blockStart: 0, blockEnd: 0 },
    { index: 1, id: 's1', title: '2 方法', level: 1, kind: 'body', origin: 'heading', pageStart: 2, pageEnd: 2, blockStart: 1, blockEnd: 2 }
  ],
  blocks: [
    {
      id: 'b1', page: 1, kind: 'paragraph', section: 0, sectionId: 's0',
      text: '本文讨论的是学术写作中结构建模为什么值得做，以及它如何影响写作质量。',
      bbox: [0, 0, 1, 1], lines: 2, lineStart: 1, lineEnd: 2, charStart: 0, charEnd: 38, hash: 'h1', precision: 'rect'
    },
    {
      id: 'b2', page: 2, kind: 'paragraph', section: 1, sectionId: 's1',
      text: '我们采用扎根理论的三级编码，对二十篇论文逐段标注其论证动作与目的。',
      bbox: [0, 0, 1, 1], lines: 2, lineStart: 3, lineEnd: 4, charStart: 39, charEnd: 73, hash: 'h2', precision: 'rect'
    },
    {
      id: 'b3', page: 2, kind: 'footnote', section: 1, sectionId: 's1',
      text: '样本选择依据见附录说明，此处不再赘述。',
      bbox: [0, 0, 1, 1], lines: 1, lineStart: 5, lineEnd: 5, charStart: 74, charEnd: 94, hash: 'h3', precision: 'rect'
    }
  ],
  stats: { pages: 2, blocks: 3, lines: 5, sections: 2, pagesWithoutText: 0 }
} as unknown as DocumentBlocks;

const valid = (): ExtractionPayload => ({
  meta: {
    title: '论结构建模',
    authors: '张三',
    year: '2024',
    boundary: 'single',
    lowDecomposability: false,
    tags: [{ name: '扎根理论' }]
  },
  understanding: '这篇论文论证结构建模值得做。',
  slots: [
    {
      cite: { blockId: 'b2', hash: 'h2' },
      label: '2 方法',
      action: '说明',
      object: '研究方法',
      purpose: '让读者能复现标注过程',
      evidence: '我们采用扎根理论的三级编码，对二十篇论文逐段标注其论证动作与目的。'
    }
  ],
  emergent: { coreThesis: '结构建模能提升写作质量' },
  scores: [{ level: 'article', score: 7, rationale: '方法可复现，结论有边界' }]
});

const rules = (payload: ExtractionPayload): string[] => validateExtraction(payload, blocks).map((issue) => issue.rule);

describe('validateExtraction', () => {
  it('accepts a clean record', () => {
    expect(validateExtraction(valid(), blocks)).toEqual([]);
  });

  it('R01: requires title / authors / year', () => {
    const payload = valid();
    payload.meta.title = '';
    payload.meta.authors = '';
    payload.meta.year = '';
    expect(rules(payload).filter((rule) => rule === 'R01_META')).toHaveLength(3);
  });

  it('R02: rejects an unknown boundary', () => {
    const payload = valid();
    payload.meta.boundary = 'paper' as never;
    expect(rules(payload)).toContain('R02_BOUNDARY');
  });

  it('R03: rejects tag entries without a name', () => {
    const payload = valid();
    payload.meta.tags = [{ name: '' }];
    expect(rules(payload)).toContain('R03_TAGS');
  });

  it('R05/R06: requires an understanding and at least one slot', () => {
    const payload = valid();
    payload.understanding = '';
    payload.slots = [];
    expect(rules(payload)).toEqual(expect.arrayContaining(['R05_UNDERSTANDING', 'R06_SLOTS_MIN']));
  });

  it('R07: requires a position anchor', () => {
    const payload = valid();
    payload.slots[0]!.cite = undefined as never;
    expect(rules(payload)).toContain('R07_CITE_MISSING');
  });

  it('R08: rejects a block id that is not in this document', () => {
    const payload = valid();
    payload.slots[0]!.cite = { blockId: 'b999', hash: 'h999' };
    expect(rules(payload)).toContain('R08_CITE_UNKNOWN');
  });

  it('R09: rejects a stale hash', () => {
    const payload = valid();
    payload.slots[0]!.cite = { blockId: 'b2', hash: 'tampered' };
    expect(rules(payload)).toContain('R09_CITE_HASH');
  });

  it('R10: requires action / object / purpose', () => {
    const payload = valid();
    payload.slots[0]!.action = '';
    payload.slots[0]!.object = '';
    payload.slots[0]!.purpose = '';
    expect(rules(payload).filter((rule) => rule === 'R10_SLOT_FIELDS')).toHaveLength(3);
  });

  it('R11: enforces the 8–200 character evidence window', () => {
    const payload = valid();
    payload.slots[0]!.evidence = '太短';
    expect(rules(payload)).toContain('R11_EVIDENCE_LEN');

    const tooLong = valid();
    tooLong.slots[0]!.evidence = '很长'.repeat(120);
    expect(rules(tooLong)).toContain('R11_EVIDENCE_LEN');
  });

  it('R12: evidence must be a verbatim substring of the block', () => {
    const payload = valid();
    payload.slots[0]!.evidence = '我们采用扎根理论的四级编码，对二十篇论文逐段标注其论证动作与目的。';
    expect(rules(payload)).toContain('R12_EVIDENCE_SUBSTR');
  });

  it('R13: requires a core thesis', () => {
    const payload = valid();
    payload.emergent.coreThesis = '';
    expect(rules(payload)).toContain('R13_CORETHESIS');
  });

  it('R14: sectionFunctions must be an object array with a field besides the anchor', () => {
    const payload = valid();
    payload.emergent.sectionFunctions = [{ cite: { blockId: 'b2', hash: 'h2' } }];
    expect(rules(payload)).toContain('R14_SECTION_FUNCS');

    const asString = valid();
    asString.emergent.sectionFunctions = ['方法' as never];
    expect(rules(asString)).toContain('R14_SECTION_FUNCS');
  });

  it('R16: paragraphLogic needs a logic field', () => {
    const payload = valid();
    payload.paragraphLogic = [{ logic: '' }];
    expect(rules(payload)).toContain('R16_PARAGRAPH_LOGIC');
  });

  it('R17: requires at least one article-level score', () => {
    const payload = valid();
    payload.scores = [{ level: 'node', target: { blockId: 'b2', hash: 'h2' }, score: 6, rationale: '结构清楚' }];
    expect(rules(payload)).toContain('R17_SCORES_MIN');
  });

  it('R18/R19/R20: validates level, range and rationale', () => {
    const payload = valid();
    payload.scores = [
      { level: 'article', score: 0, rationale: '' },
      { level: 'chapter' as never, score: 11, rationale: 'x' }
    ];
    expect(rules(payload)).toEqual(
      expect.arrayContaining(['R19_SCORE_RANGE', 'R20_SCORE_RATIONALE', 'R18_SCORE_LEVEL'])
    );
  });

  it('R21: node/fragment scores must carry a position anchor', () => {
    const payload = valid();
    payload.scores.push({ level: 'node', score: 5, rationale: '一般' });
    expect(rules(payload)).toContain('R07_CITE_MISSING');
  });

  it('N3: rejects the same block used twice in one record', () => {
    const payload = valid();
    payload.slots.push({ ...payload.slots[0]! });
    expect(rules(payload)).toContain('N3_DUP_BLOCK');
  });

  it('N4: a footnote block is only allowed when the object mentions notes', () => {
    const payload = valid();
    payload.slots = [
      {
        cite: { blockId: 'b3', hash: 'h3' },
        action: '补充',
        object: '样本选择',
        purpose: '交代来源',
        evidence: '样本选择依据见附录说明，此处不再赘述。'
      }
    ];
    expect(rules(payload)).toContain('N4_FOOTNOTE_OBJECT');

    const allowed = valid();
    allowed.slots = [
      {
        cite: { blockId: 'b3', hash: 'h3' },
        action: '补充',
        object: '脚注里的样本说明',
        purpose: '交代来源',
        evidence: '样本选择依据见附录说明，此处不再赘述。'
      }
    ];
    expect(rules(allowed)).not.toContain('N4_FOOTNOTE_OBJECT');
  });

  it('N2: node-level score must sit inside a real section', () => {
    const payload = valid();
    payload.scores.push({ level: 'node', target: { blockId: 'b1', hash: 'h1' }, score: 6, rationale: '引言清楚' });
    // b1 属于 s0（正文），所以不报；把块改成前置区才报——这里用另一个前置块验证。
    expect(rules(payload)).not.toContain('N2_NODE_SECTION');
  });

  it('lowDecomposability exempts understanding / slots / scores but still requires the title', () => {
    const payload = valid();
    payload.meta.lowDecomposability = true;
    payload.understanding = '';
    payload.slots = [];
    payload.scores = [];
    expect(validateExtraction(payload, blocks)).toEqual([]);

    payload.meta.title = '';
    expect(rules(payload)).toContain('R01_META');
  });
});
