import { describe, expect, it } from 'vitest';
import type { LayoutLine, LayoutPage, PdfLayout } from '../src/pdf-layout.js';
import { recognizeBlocks } from '../src/blocks.js';
import {
  captureCitations,
  citationForBlock,
  citationForBlockId,
  citationForText,
  citationToken,
  verifyCitation
} from '../src/citation.js';

/**
 * 引用记录契约：AI 回答里的引用与用户复制文本生成的引用必须是**同一种记录**，
 * 并且都能在原文变化后如实降级（版本变、块没了、文字改了），而不是继续假装可跳转。
 */

const W = 600;
const H = 800;

function line(text: string, x: number, y: number, options: { size?: number; width?: number } = {}): LayoutLine {
  const size = options.size ?? 10;
  const width = options.width ?? 480;
  return { text, bbox: [x / W, y / H, (x + width) / W, (y + size * 1.15) / H], size };
}

function page(pageNumber: number, lines: LayoutLine[]): LayoutPage {
  return { page: pageNumber, width: W, height: H, lines };
}

function layout(): PdfLayout {
  return {
    author: '',
    outline: [],
    pages: [
      page(1, [
        line('1 INTRODUCTION', 60, 60, { size: 14, width: 220 }),
        line('The opening paragraph explains the problem in detail', 60, 110),
        line('and continues on a second line with more evidence.', 60, 130, { width: 380 }),
        line('2 METHODS', 60, 200, { size: 14, width: 180 }),
        line('The method paragraph describes the procedure step by step.', 60, 240)   
      ])
    ]
  };
}

const blocks = recognizeBlocks(layout(), [], { documentId: 'doc-1', revision: 'rev-1' });
const paragraph = blocks.blocks.find((block) => block.kind === 'paragraph')!;
const citation = citationForBlock(blocks, paragraph, 'opening paragraph');

describe('citationForBlock / citationForBlockId', () => {
  it('把块的位置、版本与指纹整体带过去', () => {
    expect(citation.documentId).toBe('doc-1');
    expect(citation.revision).toBe('rev-1');
    expect(citation.parserVersion).toBe(blocks.parserVersion);
    expect(citation.blockId).toBe(paragraph.id);
    expect(citation.sectionId).toBe(paragraph.sectionId);
    expect(citation.page).toBe(paragraph.page);
    expect(citation.bbox).toEqual(paragraph.bbox);
    expect(citation.lineStart).toBe(paragraph.lineStart);
    expect(citation.hash).toBe(paragraph.hash);
    expect(citation.precision).toBe('rect');
    expect(citation.quote).toBe('opening paragraph');
  });

  it('块 id 不存在时返回 null，不编造位置', () => {
    expect(citationForBlockId(blocks, 'b999')).toBeNull();
    expect(citationForBlockId(blocks, paragraph.id)?.blockId).toBe(paragraph.id);
  });
});

describe('citationForText（用户复制文本）', () => {
  it('忽略空白差异仍能落到同一块', () => {
    const copied = 'The opening paragraph   explains\nthe problem in detail';
    expect(citationForText(blocks, copied)?.blockId).toBe(paragraph.id);
  });

  it('跨块选区落到起始块，摘录保留用户复制的原文', () => {
    const next = blocks.blocks.find((block) => block.kind === 'paragraph' && block.id !== paragraph.id)!;
    const copied = `${paragraph.text} ${next.text}`;
    const found = citationForText(blocks, copied);
    expect(found?.blockId).toBe(paragraph.id);
    expect(found?.quote).toBe(copied);
  });

  it('太短或原文里没有的片段返回 null', () => {
    expect(citationForText(blocks, 'opening')).toBeNull();
    expect(citationForText(blocks, '这段文字根本不存在于本文献中')).toBeNull();
  });
});

describe('verifyCitation', () => {
  it('版本/块/指纹都对上时通过，并给出当前块', () => {
    const check = verifyCitation(blocks, citation);
    expect(check.status).toBe('ok');
    expect(check.block?.id).toBe(paragraph.id);
  });

  it('文档、识别模型、原文版本、块、指纹五级降级', () => {
    expect(verifyCitation(blocks, { ...citation, documentId: 'doc-2' }).status).toBe(
      'document_mismatch'
    );
    expect(verifyCitation(blocks, { ...citation, parserVersion: 'blocks/2' }).status).toBe(
      'parser_changed'
    );
    expect(verifyCitation(blocks, { ...citation, revision: 'rev-0' }).status).toBe(
      'revision_changed'
    );
    expect(verifyCitation(blocks, { ...citation, blockId: 'b999' }).status).toBe('block_missing');
    expect(verifyCitation(blocks, { ...citation, hash: 'deadbeefdeadbeef' }).status).toBe(
      'text_changed'
    );
  });

  it('原文重算后（版本指针变了）旧引用不再通过', () => {
    const reRecognized = recognizeBlocks(layout(), [], { documentId: 'doc-1', revision: 'rev-2' });
    const check = verifyCitation(reRecognized, citation);
    expect(check.status).toBe('revision_changed');
    expect(check.block).toBeUndefined();
  });
});

describe('引用标记（AI 回答路径）', () => {
  it('标记只带块 id 与指纹前 8 位', () => {
    const token = citationToken(citation);
    expect(token).toBe(`{{cite:${paragraph.id}:${paragraph.hash.slice(0, 8)}}}`);
  });

  it('通过校验的标记还原成完整引用', () => {
    const answer = `如原文所述 ${citationToken(citation)}，该问题被明确提出。`;
    const captured = captureCitations(blocks, answer);
    expect(captured).toHaveLength(1);
    expect(captured[0]?.check.status).toBe('ok');
    expect(captured[0]?.citation?.blockId).toBe(paragraph.id);
    expect(captured[0]?.citation?.revision).toBe('rev-1');
  });

  it('不存在的块与指纹不符都丢弃，并保留失败原因', () => {
    const bogus = captureCitations(blocks, '答案 {{cite:b999:abcd1234}} 与 {{cite:' + paragraph.id + ':00000000}}');
    expect(bogus.map((item) => item.check.status)).toEqual(['block_missing', 'text_changed']);
    expect(bogus.every((item) => item.citation === null)).toBe(true);
    expect(bogus[0]?.check.message.length).toBeGreaterThan(0);
  });

  it('没有标记的回答不会凭空产生引用', () => {
    expect(captureCitations(blocks, '一段没有任何标记的回答。')).toEqual([]);
  });
});