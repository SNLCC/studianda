import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DocumentBlocks, DocumentExclusionZones } from '@studianda/shared';
import {
  BLOCKS_PARSER_VERSION,
  headingLevel,
  normalizeHeadingTitle,
  recognizeBlocks,
  sectionKindOf
} from '../src/blocks.js';
import type { LayoutLine, LayoutPage, OutlineEntry, PdfLayout } from '../src/pdf-layout.js';
import type { PageMask } from '../src/structure.js';
import { SecretStore } from '../src/secrets.js';
import { buildServer } from '../src/server.js';
import { Store } from '../src/store.js';

/**
 * 内容块 / 章节识别的行为契约：
 *
 * 1. 版面还原：同一自然段的多行合成一块；标题/列表/题注/脚注/公式各自成块；
 * 2. 章节：有 PDF 目录时按目录落块，没有目录时按标题行；参考文献小节里的正文改标 reference；
 * 3. 页遮罩：被遮罩的行不进入块文本；
 * 4. 双栏：同一块不跨栏串行；
 * 5. 章节级索引片段：带章节标题、不超过 max_chars、id 稳定；
 * 6. Store/API：缓存命中、遮罩变化后失效、HTTP 端点返回 200/400/404。
 */

const W = 600;
const H = 800;

function line(
  text: string,
  x: number,
  y: number,
  options: { size?: number; width?: number; gap?: number } = {}
): LayoutLine {
  const size = options.size ?? 10;
  const width = options.width ?? 480;
  return {
    text,
    bbox: [x / W, y / H, (x + width) / W, (y + size * 1.15) / H],
    size,
    ...(options.gap !== undefined ? { gap: options.gap } : {})
  };
}

function page(pageNumber: number, lines: LayoutLine[]): LayoutPage {
  return { page: pageNumber, width: W, height: H, lines };
}

function layout(pages: LayoutPage[], outline: OutlineEntry[] = []): PdfLayout {
  return { pages, author: '', outline };
}

/** 三页小文献：标题 / 两节正文 / 列表 / 题注 / 脚注 / 参考文献。 */
function sampleLayout(): PdfLayout {
  return layout([
    page(1, [
      line('A Study of Things', 175, 40, { size: 20, width: 250 }),
      line('1 INTRODUCTION', 60, 110, { size: 14, width: 220 }),
      line('This is the first line of the opening paragraph,', 60, 150),
      line('which continues on the second line with more text,', 60, 170),
      line('and ends here.', 60, 190, { width: 220 }),
      line('2 METHODS', 60, 240, { size: 14, width: 180 }),
      line('The method paragraph explains how the study was done', 60, 280),
      line('in enough detail to be testable.', 60, 300, { width: 300 }),
      line('• first item', 60, 350, { width: 220 }),
      line('• second item', 60, 370, { width: 240 }),
      line('Figure 1: Overview of the model.', 60, 420, { size: 9, width: 300 }),
      line('1 This is a footnote for the page.', 60, 740, { size: 7, width: 320 })
    ]),
    page(2, [
      line('3 DISCUSSION', 60, 60, { size: 14, width: 200 }),
      line('The discussion paragraph revisits the findings and', 60, 100),
      line('compares them with the prior literature.', 60, 120, { width: 320 })
    ]),
    page(3, [
      line('REFERENCES', 60, 60, { size: 14, width: 200 }),
      line('Smith, J. (2020). Alpha study. Journal A.', 60, 120, { size: 9, width: 380 }),
      line('Doe, A. (2021). Beta study. Journal B.', 60, 150, { size: 9, width: 380 }),
      line('Roe, B. (2022). Gamma study. Journal C.', 60, 180, { size: 9, width: 380 })
    ])
  ]);
}

function blockTexts(result: DocumentBlocks): string[] {
  return result.blocks.map((block) => block.text);
}

function textOfSection(result: DocumentBlocks, index: number): string {
  const section = result.sections[index];
  if (!section) return '';
  return result.blocks
    .slice(section.blockStart, section.blockEnd + 1)
    .map((block) => block.text)
    .join('\n');
}

describe('内容块识别（版面还原）', () => {
  it('把同一自然段的多行合成一块，并保持块 id 稳定', () => {
    const result = recognizeBlocks(sampleLayout(), [], { documentId: 'doc-1' });
    const opening = result.blocks.find((block) => block.text.startsWith('This is the first line'));
    expect(opening?.kind).toBe('paragraph');
    expect(opening?.text).toBe(
      'This is the first line of the opening paragraph, which continues on the second line with more text, and ends here.'
    );
    expect(opening?.lines).toBe(3);
    expect(opening?.page).toBe(1);
    // id = 阅读顺序 b0..bn；重算同一版面 id/文本完全一致。
    expect(result.blocks[0]?.id).toBe('b0');
    const again = recognizeBlocks(sampleLayout(), [], { documentId: 'doc-1' });
    expect(again.blocks.map((block) => block.id)).toEqual(
      result.blocks.map((block) => block.id)
    );
    expect(blockTexts(again)).toEqual(blockTexts(result));
  });

  it('识别标题/列表/题注/脚注/参考文献等块类别', () => {
    const result = recognizeBlocks(sampleLayout(), [], { documentId: 'doc-1' });
    const kinds = result.blocks.map((block) => block.kind);
    expect(kinds).toContain('heading');
    expect(kinds).toContain('paragraph');
    expect(kinds).toContain('caption');
    expect(kinds).toContain('footnote');
    expect(kinds).toContain('reference');

    // 列表项各自成块，不会把两条列表或后面正文并进同一块。
    const lists = result.blocks.filter((block) => block.kind === 'list');
    expect(lists.map((block) => block.text)).toEqual(['• first item', '• second item']);
    for (const list of lists) expect(list.lines).toBe(1);

    const caption = result.blocks.find((block) => block.kind === 'caption');
    expect(caption?.text).toBe('Figure 1: Overview of the model.');
    const footnote = result.blocks.find((block) => block.kind === 'footnote');
    expect(footnote?.text).toContain('footnote for the page');

    expect(result.stats.headings).toBeGreaterThanOrEqual(5);
    expect(result.stats.paragraphs).toBeGreaterThanOrEqual(2);
    expect(result.stats.lists).toBe(2);
    expect(result.stats.captions).toBe(1);
    expect(result.stats.footnotes).toBe(1);
    expect(result.stats.references).toBeGreaterThanOrEqual(1);
  });

  it('标题层级与块 bbox 都在页面范围内', () => {
    const result = recognizeBlocks(sampleLayout(), [], { documentId: 'doc-1' });
    const introduction = result.blocks.find((block) => block.text === '1 INTRODUCTION');
    expect(introduction?.kind).toBe('heading');
    expect(introduction?.level).toBe(1);
    const methods = result.blocks.find((block) => block.text === '2 METHODS');
    expect(methods?.level).toBe(1);
    for (const block of result.blocks) {
      expect(block.id).toMatch(/^b\d+$/);
      const [x0, y0, x1, y1] = block.bbox;
      expect(x0).toBeGreaterThanOrEqual(0);
      expect(y0).toBeGreaterThanOrEqual(0);
      expect(x1).toBeLessThanOrEqual(1.0001);
      expect(y1).toBeLessThanOrEqual(1.0001);
      expect(x1).toBeGreaterThan(x0);
      expect(y1).toBeGreaterThan(y0);
    }
  });

  it('有 PDF 目录时按目录落块，章节标题用目录文字', () => {
    const outline: OutlineEntry[] = [
      { title: '第一章 导论', page: 1, level: 1, origin: 'PDF 目录' },
      { title: '第二章 方法', page: 2, level: 1, origin: 'PDF 目录' },
      { title: '参考文献', page: 3, level: 1, origin: 'PDF 目录' }
    ];
    const result = recognizeBlocks(sampleLayout(), [], {
      documentId: 'doc-1',
      title: 'A Study of Things'
    });
    const withOutline = recognizeBlocks(
      { ...sampleLayout(), outline },
      [],
      { documentId: 'doc-1' }
    );
    expect(result.stats.basis).toBe('heading');
    expect(withOutline.stats.basis).toBe('outline');
    expect(withOutline.sections.map((section) => section.title)).toEqual([
      '第一章 导论',
      '第二章 方法',
      '参考文献'
    ]);
    expect(withOutline.sections.map((section) => section.origin)).toEqual([
      'outline',
      'outline',
      'outline'
    ]);
    expect(withOutline.sections[2]?.kind).toBe('references');
    // 目录项落到对应页的第一个块：章节页码正确。
    expect(withOutline.sections.map((section) => section.pageStart)).toEqual([1, 2, 3]);
    expect(withOutline.sections[0]?.parent).toBeNull();
  });

  it('没有目录时按标题行分节，参考文献小节内的正文标为 reference', () => {
    const result = recognizeBlocks(sampleLayout(), [], {
      documentId: 'doc-1',
      title: 'A Study of Things'
    });
    expect(result.stats.basis).toBe('heading');
    // 首个标题（题名）在块 0，因此没有前置部分。
    expect(result.sections[0]?.title).toBe('A Study of Things');
    const references = result.sections.find((section) => section.kind === 'references');
    expect(references?.title).toBe('REFERENCES');
    const referenceBlocks = result.blocks.filter((block) => block.kind === 'reference');
    expect(referenceBlocks.length).toBeGreaterThanOrEqual(1);
    for (const block of referenceBlocks) expect(block.section).toBe(references?.index);
    // 参考文献块不会被误标成脚注（字号小但不在页底）。
    expect(referenceBlocks.some((block) => block.kind === 'footnote')).toBe(false);
    // 每块都有章节归属（本章识别到的章节）。
    expect(result.blocks.every((block) => block.section >= 0)).toBe(true);
  });


  it('逐字空格的参考文献标题即使不是 heading 也建立 references 小节', () => {
    const sample = layout([
      page(1, [
        line('导 言', 60, 40, { size: 14, width: 200 }),
        line('正文第一段。', 60, 90),
        line('参 考 文 献', 60, 200, { size: 10, width: 200 }),
        line('1. 张三. 2020. 测试研究. 学报, 12(3): 45-68.', 60, 240, { size: 9, width: 420 })
      ])
    ]);
    const result = recognizeBlocks(sample, [], { documentId: 'doc-spaced-refs' });
    const references = result.sections.find((section) => section.kind === 'references');
    expect(references?.title.replace(/\s+/g, '')).toBe('参考文献');
    expect(result.blocks.filter((block) => block.kind === 'reference').length).toBeGreaterThanOrEqual(1);
  });

  it('PDF 目录缺参考文献项时仍按印刷标题补边界', () => {
    const sample = layout(
      [
        page(1, [
          line('导 言', 60, 40, { size: 14, width: 200 }),
          line('正文第一段。', 60, 90),
          line('参 考 文 献', 60, 200, { size: 10, width: 200 }),
          line('1. 张三. 2020. 测试研究. 学报, 12(3): 45-68.', 60, 240, { size: 9, width: 420 })
        ])
      ],
      [{ title: '导 言', page: 1, level: 1, origin: 'PDF 目录' }]
    );
    const result = recognizeBlocks(sample, [], { documentId: 'doc-outline-no-refs' });
    expect(result.stats.basis).toBe('outline');
    expect(result.sections.some((section) => section.kind === 'references')).toBe(true);
    expect(result.blocks.some((block) => block.kind === 'reference')).toBe(true);
  });

  it('页遮罩屏蔽的行不进入块文本', () => {
    const masked = layout([
      page(1, [
        line('Hidden Running Header', 60, 8, { size: 8, width: 200 }),
        line('1 INTRODUCTION', 60, 80, { size: 14, width: 220 }),
        line('Body text of the page.', 60, 120),
        line('Second body line of the page.', 60, 140)
      ])
    ]);
    const masks: PageMask[] = [
      {
        id: 'm1',
        documentId: 'doc-1',
        page: 1,
        scope: 'page',
        x0: 0,
        y0: 0,
        x1: 1,
        y1: 0.06
      }
    ];
    const result = recognizeBlocks(masked, masks, { documentId: 'doc-1' });
    expect(blockTexts(result).some((text) => text.includes('Hidden Running Header'))).toBe(false);
    expect(blockTexts(result).some((text) => text.includes('Body text of the page'))).toBe(true);
  });

  it('双栏页的块不会横跨两栏', () => {
    const left = [100, 116, 132, 148, 164].map((y, index) =>
      line(`L${index + 1} left column line of text`, 30, y, { width: 280 })
    );
    const right = [100, 116, 132, 148, 164].map((y, index) =>
      line(`R${index + 1} right column line of text`, 320, y, { width: 280 })
    );
    // 按版面原始顺序给出（左栏、右栏交替）；识别内部按阅读顺序重排。
    const result = recognizeBlocks(
      layout([page(1, [left[0]!, right[0]!, left[1]!, right[1]!, left[2]!, right[2]!, left[3]!, right[3]!, left[4]!, right[4]!])]),
      [],
      { documentId: 'doc-1' }
    );
    const blocks = result.blocks.filter((block) => block.text.trim().length > 0);
    expect(blocks.length).toBeGreaterThanOrEqual(2);
    for (const block of blocks) {
      const hasLeft = /\bL\d\b/.test(block.text);
      const hasRight = /\bR\d\b/.test(block.text);
      expect(hasLeft && hasRight).toBe(false);
    }
  });

  it('空版面返回空结果而不抛错', () => {
    const empty = recognizeBlocks(layout([page(1, [])]), [], { documentId: 'doc-1' });
    expect(empty.blocks).toEqual([]);
    expect(empty.sections).toEqual([]);
    expect(empty.stats.basis).toBe('none');
    expect(empty.stats.pages).toBe(1);
  });
});

describe('内容块识别：题注/表格/续段/中文标题', () => {
  it('「Table I lists …」这类正文句子不算题注，真题注仍独立成块', () => {
    const sample = layout([
      page(1, [
        line('4 RESULTS', 60, 40, { size: 14, width: 200 }),
        line('Table I lists the approximate point sizes used in this sample.', 60, 100),
        line('The values are illustrative; a real submission should follow the template.', 60, 118),
        line('TABLE I. Sample Table Within a Column.', 60, 160, { size: 9, width: 300 }),
        line('Figure 3: Overview of the model pipeline.', 60, 200, { size: 9, width: 300 }),
        line('Figure 3 shows that the pipeline is stable across runs.', 60, 240),
        line('图 1 实验装置示意图', 60, 280, { size: 9, width: 300 }),
        // 中文正文引用「图1显示了…。」带句末标点，是正文不是题注。
        line('图1显示了实验结果随温度变化。', 60, 320, { size: 9, width: 300 })
      ])
    ]);
    const result = recognizeBlocks(sample, [], { documentId: 'doc-caption' });
    const captions = result.blocks
      .filter((block) => block.kind === 'caption')
      .map((block) => block.text);
    expect(captions).toEqual([
      'TABLE I. Sample Table Within a Column.',
      'Figure 3: Overview of the model pipeline.',
      '图 1 实验装置示意图'
    ]);
    expect(
      result.blocks.find((block) => block.text.startsWith('Table I lists'))?.kind
    ).toBe('paragraph');
    expect(
      result.blocks.find((block) => block.text.startsWith('Figure 3 shows'))?.kind
    ).toBe('paragraph');
    expect(
      result.blocks.find((block) => block.text.startsWith('图1显示了'))?.kind
    ).toBe('paragraph');
  });

  it('同页连续的表格行合成一个表格块（一行一块 → 一张表）', () => {
    // 三行左边界各差 12pt（超过缩进容差），段落识别会把它们切成三个块；
    // 垂直间距很紧（≤0.03）且水平重叠，应被合回一张表。
    const sample = layout([
      page(1, [
        line('4 RESULTS', 60, 40, { size: 14, width: 200 }),
        line('Element Style Size (pt)', 60, 100, { size: 9, width: 300, gap: 0.09 }),
        line('Title Bold, centered 18', 72, 118, { size: 9, width: 300, gap: 0.09 }),
        line('Body text Justified 10', 84, 136, { size: 9, width: 300, gap: 0.09 }),
        line('TABLE I. Sizes used in this sample.', 60, 170, { size: 9, width: 320 })
      ])
    ]);
    const result = recognizeBlocks(sample, [], { documentId: 'doc-table' });
    const tables = result.blocks.filter((block) => block.kind === 'table');
    expect(tables).toHaveLength(1);
    expect(tables[0]?.lines).toBe(3);
    expect(tables[0]?.text.split('\n')).toEqual([
      'Element Style Size (pt)',
      'Title Bold, centered 18',
      'Body text Justified 10'
    ]);
    expect(result.stats.tables).toBe(1);
  });

  it('栏断点处被硬换行切开的同一段接回一块，大写开头的新段不并', () => {
    const leftTexts = [
      'The approach separates the title block from the body and',
      'keeps the first section single-column so that the title,',
      'authors, and abstract span the full text width while the',
      'second section uses two columns with a moderate gutter and',
      'this paragraph continues across the break into'
    ];
    const rightTexts = [
      'moderate gutter. This arrangement is common in conference',
      'proceedings and balances readability with information',
      'density. The right column starts near the top of the page',
      'and the text keeps flowing in the usual way.'
    ];
    const sample = layout([
      page(1, [
        ...leftTexts.map((text, index) => line(text, 30, 600 + index * 16, { width: 280 })),
        ...rightTexts.map((text, index) => line(text, 320, 80 + index * 16, { width: 280 })),
        line('This second column paragraph starts with a capital letter.', 320, 240, {
          width: 280
        })
      ])
    ]);
    const result = recognizeBlocks(sample, [], { documentId: 'doc-columns' });
    expect(result.blocks).toHaveLength(2);
    expect(result.blocks[0]?.kind).toBe('paragraph');
    expect(result.blocks[0]?.lines).toBe(9);
    expect(result.blocks[0]?.text).toContain('break into moderate gutter.');
    expect(result.blocks[1]?.kind).toBe('paragraph');
    expect(result.blocks[1]?.text).toContain('starts with a capital letter');
  });

  it('中文编号标题（第一章/一、/（一）/1、）分别成块并带层级', () => {
    const sample = layout([
      page(1, [
        line('第一章 绪论', 60, 40, { size: 14, width: 200 }),
        line('一、研究背景', 60, 80, { size: 12, width: 200 }),
        line('（一）问题提出', 60, 110, { size: 12, width: 200 }),
        line('1、研究意义', 60, 140, { size: 12, width: 200 }),
        line('正文第一行内容，用来验证中文标题不影响正文段落识别。', 60, 180, {
          size: 10,
          width: 400
        }),
        line('正文第二行内容，继续说明研究背景与问题来源。', 60, 200, {
          size: 10,
          width: 400
        })
      ])
    ]);
    const result = recognizeBlocks(sample, [], { documentId: 'doc-cjk' });
    const headings = result.blocks
      .filter((block) => block.kind === 'heading')
      .map((block) => [block.text, block.level]);
    expect(headings).toEqual([
      ['第一章 绪论', 1],
      ['一、研究背景', 2],
      ['（一）问题提出', 3],
      ['1、研究意义', 1]
    ]);
    const paragraphs = result.blocks.filter((block) => block.kind === 'paragraph');
    expect(paragraphs).toHaveLength(1);
    expect(paragraphs[0]?.text.startsWith('正文第一行内容')).toBe(true);
  });

  it('公式行独立成块（符号密度规则），不并进正文', () => {
    const sample = layout([
      page(1, [
        line('The relation is given by the following expression.', 60, 100),
        line('∫ f(x) dx = F(x) ≈ 0', 60, 140, { size: 11, width: 240 }),
        line('where f is the density function used above.', 60, 180)
      ])
    ]);
    const result = recognizeBlocks(sample, [], { documentId: 'doc-formula' });
    const formula = result.blocks.find((block) => block.kind === 'formula');
    expect(formula?.text).toBe('∫ f(x) dx = F(x) ≈ 0');
    expect(formula?.lines).toBe(1);
    expect(result.stats.formulas).toBe(1);
  });

  it('参考文献区里的编号条目不会被标成 heading', () => {
    const sample = layout([
      page(1, [
        line('REFERENCES', 60, 40, { size: 14, width: 200 }),
        line('1. Smith, J. (2020). Alpha study. Journal A.', 60, 100, { size: 9, width: 380 }),
        line('2. Doe, A. (2021). Beta study. Journal B.', 60, 130, { size: 9, width: 380 }),
        line('3. Roe, B. (2022). Gamma study. Journal C.', 60, 160, { size: 9, width: 380 })
      ])
    ]);
    const result = recognizeBlocks(sample, [], { documentId: 'doc-refs' });
    const headings = result.blocks
      .filter((block) => block.kind === 'heading')
      .map((block) => block.text);
    expect(headings).toEqual(['REFERENCES']);
    expect(result.blocks.filter((block) => block.kind === 'reference')).toHaveLength(3);
    expect(result.sections).toHaveLength(1);
    expect(result.sections[0]?.kind).toBe('references');
  });
});


describe('页边噪声（选区/复制过滤依据）', () => {
  /** 两页短文：跨页重复的页眉 + 页底纯页码 + 一段正文。 */
  function noiseLayout(): PdfLayout {
    const header = 'Journal of Examples 12 (2020) 1-20';
    return layout([
      page(1, [
        line(header, 60, 12, { size: 8, width: 300 }),
        line('The first paragraph of the article body.', 60, 100),
        line('The second line of the article body.', 60, 120),
        line('12', 290, 780, { size: 9, width: 20 })
      ]),
      page(2, [
        line(header, 60, 12, { size: 8, width: 300 }),
        line('Another paragraph continues the discussion.', 60, 100),
        line('13', 290, 780, { size: 9, width: 20 })
      ])
    ]);
  }

  it('页眉与页边页码记入 noise，且不进入块文本', () => {
    const result = recognizeBlocks(noiseLayout(), [], { documentId: 'doc-noise' });
    const text = result.blocks.map((block) => block.text).join('\n');
    expect(text).not.toContain('Journal of Examples');
    expect(text).not.toContain('12');
    const kinds = (result.noise ?? []).map((item) => `${item.page}:${item.kind}`).sort();
    expect(kinds).toEqual(['1:margin', '1:page-number', '2:margin', '2:page-number']);
    for (const item of result.noise ?? []) {
      expect(item.bbox.every((value) => value >= 0 && value <= 1)).toBe(true);
      expect(item.bbox[2]).toBeGreaterThan(item.bbox[0]);
    }
  });

  it('被页遮罩盖住的页眉既不进块，也不重复进 noise', () => {
    const masks: PageMask[] = [
      {
        id: 'm1',
        documentId: 'doc-noise-mask',
        page: 0,
        scope: 'all',
        x0: 0,
        y0: 0,
        x1: 1,
        y1: 0.06
      }
    ];
    const result = recognizeBlocks(noiseLayout(), masks, { documentId: 'doc-noise-mask' });
    // 遮罩里的页眉行根本不参与识别，也不该再作为噪声框返回；页底页码照旧。
    expect((result.noise ?? []).map((item) => item.kind)).toEqual(['page-number', 'page-number']);
    expect(result.blocks.map((block) => block.text).join('\n')).not.toContain(
      'Journal of Examples'
    );
  });
});

describe('纯函数规则', () => {
  it('headingLevel 按编号层级判断', () => {
    expect(headingLevel('1 Introduction')).toBe(1);
    expect(headingLevel('2.1 Sampling Strategy')).toBe(2);
    expect(headingLevel('2.1.3 Details')).toBe(3);
    expect(headingLevel('第三章 方法')).toBe(1);
    expect(headingLevel('Chapter 3 Results')).toBe(1);
    expect(headingLevel('A. Subsection')).toBe(2);
    expect(headingLevel('一、导言')).toBe(2);
  });

  it('sectionKindOf 区分摘要/参考文献/附录/正文', () => {
    expect(sectionKindOf('Abstract')).toBe('abstract');
    expect(sectionKindOf('摘要')).toBe('abstract');
    expect(sectionKindOf('References')).toBe('references');
    expect(sectionKindOf('参考文献')).toBe('references');
    expect(sectionKindOf('参 考 文 献')).toBe('references');
    // 中文期刊常见带冒号/全角方括号的写法，不能因为装饰符漏掉整个参考文献小节。
    expect(sectionKindOf('参考文献：')).toBe('references');
    expect(sectionKindOf('参考文献:')).toBe('references');
    expect(sectionKindOf('［参考文献］')).toBe('references');
    expect(sectionKindOf('[References]')).toBe('references');
    expect(sectionKindOf('REFERENCES：')).toBe('references');
    expect(sectionKindOf('Appendix A')).toBe('appendix');
    expect(sectionKindOf('2 Methods')).toBe('body');
    expect(sectionKindOf('')).toBe('front');
  });

  it('normalizeHeadingTitle 用于目录与版面标题对齐', () => {
    expect(normalizeHeadingTitle('第1章 导论')).toBe('导论');
    expect(normalizeHeadingTitle('1. INTRODUCTION')).toBe('introduction');
    expect(normalizeHeadingTitle('Chapter 2: Method')).toBe('method');
    expect(normalizeHeadingTitle('2.1 方法')).toBe('方法');
  });
});

describe('Store 与 HTTP 端点', () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'studianda-blocks-'));
  const store = new Store(dataDir);
  const secrets = new SecretStore();
  const token = 'blocks-token';
  const server = buildServer({ token, version: 'test-version', store, secrets });
  let documentId = '';

  beforeAll(async () => {
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const header = 'JOURNAL OF EXAMPLES 12 (2020) 1-20';
    const first = pdf.addPage([400, 600]);
    first.drawText(header, { x: 30, y: 580, size: 8, font });
    first.drawText('1 INTRODUCTION', { x: 30, y: 560, size: 16, font });
    first.drawText('The opening paragraph of the paper explains the question.', {
      x: 30,
      y: 520,
      size: 11,
      font
    });
    first.drawText('It continues with a second sentence on the next line.', {
      x: 30,
      y: 500,
      size: 11,
      font
    });
    // 页底脚注：选区过滤要能把它和正文分开（脚注是内容，不是页边噪声）。
    first.drawText('This footnote explains the sample on page one.', {
      x: 30,
      y: 24,
      size: 7,
      font
    });
    const second = pdf.addPage([400, 600]);
    second.drawText(header, { x: 30, y: 580, size: 8, font });
    second.drawText('2 METHODS', { x: 30, y: 560, size: 16, font });
    second.drawText('The method paragraph describes the sample and the design.', {
      x: 30,
      y: 520,
      size: 11,
      font
    });
    const file = path.join(dataDir, 'blocks.pdf');
    writeFileSync(file, await pdf.save());
    const imported = await store.importDocument(file);
    documentId = imported.id;
  }, 120_000);

  afterAll(() => {
    try {
      store.close();
    } catch {
      // already closed
    }
    rmSync(dataDir, { recursive: true, force: true });
  });

  it('getDocumentBlocks 识别章节/段落并缓存（同一次读取返回同一对象）', async () => {
    const first = await store.getDocumentBlocks(documentId);
    expect(first.documentId).toBe(documentId);
    expect(first.stats.pages).toBe(2);
    expect(first.sections.length).toBeGreaterThanOrEqual(2);
    expect(first.sections.map((section) => section.title)).toContain('1 INTRODUCTION');
    expect(first.sections.map((section) => section.title)).toContain('2 METHODS');
    const paragraphs = first.blocks.filter((block) => block.kind === 'paragraph');
    expect(paragraphs.some((block) => block.text.includes('opening paragraph'))).toBe(true);
    const second = await store.getDocumentBlocks(documentId);
    expect(second).toBe(first);
  });


  it('HTTP: /documents/:id/exclusion-zones 返回噪声与脚注框，且与内容块同源', async () => {
    const headers = { 'x-studianda-token': token };
    const response = await server.inject({
      method: 'GET',
      url: `/api/v1/documents/${documentId}/exclusion-zones`,
      headers
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as DocumentExclusionZones;
    expect(body.documentId).toBe(documentId);
    expect(typeof body.revision).toBe('string');
    expect(typeof body.parserVersion).toBe('string');
    const kinds = new Set(body.zones.map((zone) => zone.kind));
    expect(kinds.has('margin')).toBe(true);
    expect(kinds.has('footnote')).toBe(true);
    for (const zone of body.zones) {
      expect(zone.page).toBeGreaterThanOrEqual(1);
      expect(zone.bbox.every((value) => value >= 0 && value <= 1)).toBe(true);
    }
    // 与内容块同源同版本：脚注块的条数必须与脚注框一一对应。
    const blocks = await store.getDocumentBlocks(documentId);
    expect(body.revision).toBe(blocks.revision);
    expect(body.zones.filter((zone) => zone.kind === 'footnote')).toHaveLength(
      blocks.blocks.filter((block) => block.kind === 'footnote').length
    );

    const missing = await server.inject({
      method: 'GET',
      url: '/api/v1/documents/no-such-document/exclusion-zones',
      headers
    });
    expect(missing.statusCode).toBe(404);
  });


  it('页遮罩变化后内容块缓存失效并重算', async () => {
    const before = await store.getDocumentBlocks(documentId);
    await store.addPageMask(documentId, { page: 1, x0: 0, y0: 0, x1: 1, y1: 0.08 });
    const after = await store.getDocumentBlocks(documentId);
    expect(after).not.toBe(before);
    const maskedText = after.blocks.map((block) => block.text).join('\n');
    expect(maskedText).not.toContain('1 INTRODUCTION');
    // 第二页不受遮罩影响，仍在结果中。
    expect(after.blocks.some((block) => block.page === 2)).toBe(true);
  });


  it('HTTP: /documents/:id/blocks 返回内容块，?text=0 省略块文字', async () => {
    const headers = { 'x-studianda-token': token };
    const response = await server.inject({
      method: 'GET',
      url: `/api/v1/documents/${documentId}/blocks`,
      headers
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as DocumentBlocks;
    expect(body.documentId).toBe(documentId);
    expect(body.blocks.length).toBeGreaterThan(0);
    expect(typeof body.blocks[0]?.text).toBe('string');
    expect(body.stats.basis).toBe('heading');

    const lite = await server.inject({
      method: 'GET',
      url: `/api/v1/documents/${documentId}/blocks?text=0`,
      headers
    });
    expect(lite.statusCode).toBe(200);
    const liteBody = lite.json() as { blocks: Array<Record<string, unknown>> };
    expect(liteBody.blocks.length).toBe(body.blocks.length);
    expect(liteBody.blocks.every((block) => !('text' in block))).toBe(true);

    // 逐行记录体量大：默认不返回，?lines=1 才附带，且与块的 lineStart/lineEnd 对得上。
    expect('lines' in body).toBe(false);
    const withLines = await server.inject({
      method: 'GET',
      url: `/api/v1/documents/${documentId}/blocks?lines=1`,
      headers
    });
    expect(withLines.statusCode).toBe(200);
    const linesBody = withLines.json() as DocumentBlocks;
    expect(linesBody.lines?.length).toBe(linesBody.stats.lines);
    expect(linesBody.lines?.[0]?.line).toBe(1);
    for (const block of linesBody.blocks) {
      expect(linesBody.lines?.[block.lineStart - 1]?.blockId).toBe(block.id);
      expect(linesBody.lines?.[block.lineEnd - 1]?.blockId).toBe(block.id);
    }
  });

});
/**
 * 位置字段契约：引用要能「精确到行、跳转到区域、原文变了能发现」，
 * 所以每个块必须自带行区间、字符区间、内容指纹与章节 id，且重算稳定。
 */
describe('内容块位置字段', () => {
  const result = recognizeBlocks(sampleLayout(), [], { documentId: 'doc-1', revision: 'rev-9' });

  it('带原文版本与识别模型版本', () => {
    expect(result.revision).toBe('rev-9');
    expect(result.parserVersion).toBe(BLOCKS_PARSER_VERSION);
    expect(result.stats.lines).toBe(result.lines?.length ?? 0);
    expect(result.stats.pagesWithoutText).toBe(0);
  });

  it('每块的行/字符区间、指纹与精度都齐全且自洽', () => {
    const text = result.blocks.map((block) => block.text).join('\n');
    for (const block of result.blocks) {
      expect(block.lineStart).toBeGreaterThan(0);
      expect(block.lineEnd).toBeGreaterThanOrEqual(block.lineStart);
      expect(text.slice(block.charStart, block.charEnd)).toBe(block.text);
      expect(block.hash).toMatch(/^[0-9a-f]{16}$/);
      expect(block.precision).toBe('rect');
    }
  });

  it('行序号从 1 连续，逐行记录归属到正确的块', () => {
    const lines = result.lines ?? [];
    expect(lines.map((line) => line.line)).toEqual(lines.map((_, index) => index + 1));
    for (const block of result.blocks) {
      for (let number = block.lineStart; number <= block.lineEnd; number += 1) {
        expect(lines[number - 1]?.blockId).toBe(block.id);
      }
    }
  });

  it('章节带稳定 id、父级 id、标题块与区间', () => {
    expect(result.sections.every((section) => section.id === `s${section.index}`)).toBe(true);
    const methods = result.sections.find((section) => section.title === '2 METHODS');
    expect(methods?.titleBlockId).toMatch(/^b\d+$/);
    expect(methods?.parentId).toBeNull();
    expect(methods!.lineStart).toBeGreaterThan(0);
    expect(methods!.charEnd).toBeGreaterThan(methods!.charStart);
  });

  it('同一版面重算结果一致（指纹与行区间稳定）', () => {
    const again = recognizeBlocks(sampleLayout());
    expect(again.blocks.map((block) => block.hash)).toEqual(
      result.blocks.map((block) => block.hash)
    );
    expect(again.blocks.map((block) => block.lineStart)).toEqual(
      result.blocks.map((block) => block.lineStart)
    );
    expect(again.sections.map((section) => section.id)).toEqual(
      result.sections.map((section) => section.id)
    );
  });
});
