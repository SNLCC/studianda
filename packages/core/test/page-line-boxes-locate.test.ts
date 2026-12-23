import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { LayoutLine } from '../src/pdf-layout.js';
import { locateLineBoxForMatch, type LocateLine } from '../src/search-locate.js';
import { Store } from '../src/store.js';
import { parsePageEditBoxes, parsePageEditBoxesInfo } from '../src/store/documents.js';
import { encodeSupplementaryLineBoxes } from '../src/store/documents.js';

const dir = mkdtempSync(path.join(tmpdir(), 'studianda-line-boxes-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const LINES: LayoutLine[] = [
  { text: '合 成 文本 展示 测试 内容 ， 这 些 用 例 用 于 校验 定位', bbox: [0.11, 0.14, 0.91, 0.157] },
  { text: '另 一 段 示 例 说 明 ， 测试 流程 随后 继续 :', bbox: [0.17, 0.268, 0.91, 0.284] },
  { text: '这种 合成 内容 不 包含 任何 真实 文献 或 个人 信息 。', bbox: [0.11, 0.30, 0.91, 0.316] },
  { text: '实际 上 ， 示 例 对象 的 位置 需要 精确 标定 。 因为 校验 需要 稳定', bbox: [0.11, 0.60, 0.91, 0.616] }
];

// 同一行里“示例”出现两次：命中上下文不同必须框到不同的那一次。
const SAME_LINE: LocateLine[] = [
  {
    text: '理解 示例 的 用途 , 有 必要 了 解 它 的 构造 。 示 例 出 现 于 测试 中 ，',
    bbox: [0.14, 0.65, 0.98, 0.669],
    words: [
      { text: '理解', bbox: [0.14, 0.65, 0.19, 0.669] },
      { text: '示例', bbox: [0.19, 0.65, 0.24, 0.669] },
      { text: '的用途,', bbox: [0.24, 0.65, 0.36, 0.669] },
      { text: '有必要了解它的', bbox: [0.36, 0.65, 0.62, 0.669] },
      { text: '构造。', bbox: [0.62, 0.65, 0.70, 0.669] },
      { text: '示例', bbox: [0.70, 0.65, 0.78, 0.669] },
      { text: '出现于', bbox: [0.78, 0.65, 0.86, 0.669] },
      { text: '测试中，', bbox: [0.86, 0.65, 0.98, 0.669] }
    ]
  }
];

describe('locateLineBoxForMatch', () => {
  it('按命中上下文选到正确的一行（同页重复词不会选第一处）', () => {
    const context = '实际上，示例对象的位置需要精确标定。因为校验需要稳定';
    const located = locateLineBoxForMatch(LINES, context, '示例', context.indexOf('示例'));
    expect(located).not.toBeNull();
    expect(located!.bbox[1]).toBeCloseTo(0.60, 3);
    expect(located!.exact).toBe(true);
  });

  it('行内命中按字符位置缩成窄框，而不是整行', () => {
    const context = '另一段示例说明，测试流程随后继续';
    const located = locateLineBoxForMatch(LINES, context, '示例', 0);
    expect(located).not.toBeNull();
    const [x0, , x1] = located!.bbox;
    expect(x1 - x0).toBeLessThan(0.12);
    expect(x0).toBeGreaterThanOrEqual(0.17);
  });

  it('同一行两次出现：第一次/第二次命中各自框到自己的位置', () => {
    const firstContext = '前文占位。\n\n理解示例的用途，有必要了解它的构造。示例出现于测试中，后续';
    const first = locateLineBoxForMatch(
      SAME_LINE,
      firstContext,
      '示例',
      firstContext.indexOf('示例')
    );
    const secondContext = '理解示例的用途，有必要了解它的构造。示例出现于测试中，后续';
    const second = locateLineBoxForMatch(
      SAME_LINE,
      secondContext,
      '示例',
      secondContext.lastIndexOf('示例')
    );
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    // 有单词框时直接用单词框：第一次命中 = 句首的“示例”，第二次 = “构造。”后面的“示例”。
    expect(first!.precise).toBe(true);
    expect(second!.precise).toBe(true);
    expect(first!.bbox[0]).toBeCloseTo(0.19, 2);
    expect(first!.bbox[2]).toBeCloseTo(0.24, 2);
    expect(second!.bbox[0]).toBeCloseTo(0.70, 2);
    expect(second!.bbox[2]).toBeCloseTo(0.78, 2);
  });

  it('上下文与任何一行都不像时宁可不框', () => {
    expect(locateLineBoxForMatch(LINES, '完全无关的合成检索词', '量子', 0)).toBeNull();
  });
});

describe('page_edits 补充定位行框', () => {
  it('解析两种落库形态', () => {
    const plain = JSON.stringify([{ text: 'a', bbox: [0, 0, 1, 0.1] }]);
    expect(parsePageEditBoxes(plain)).toHaveLength(1);
    expect(parsePageEditBoxesInfo(plain).supplementary).toBe(false);
    const supplementary = encodeSupplementaryLineBoxes([
      { text: 'a b', bbox: [0, 0, 1, 0.1] }
    ]);
    expect(parsePageEditBoxesInfo(supplementary).supplementary).toBe(true);
    expect(parsePageEditBoxes(supplementary)).toHaveLength(1);
    // 单词框是精确到词的依据，序列化后必须还在。
    const withWords = encodeSupplementaryLineBoxes([
      {
        text: '示 例 对象',
        bbox: [0, 0, 1, 0.1],
        words: [
          { text: '示例', bbox: [0, 0, 0.3, 0.1] },
          { text: '对象', bbox: [0.3, 0, 0.6, 0.1] }
        ]
      } as LocateLine
    ]);
    const parsedWords = parsePageEditBoxesInfo(withWords).lines[0] as LocateLine;
    expect(parsedWords.words).toHaveLength(2);
  });

  it('补行框不换正文，检索命中带精确行内框', async () => {
    const store = new Store(dir);
    try {
      const document = await store.importDocument(
        path.join(import.meta.dirname, 'fixtures', 'sample-paper.pdf'),
        '补行框测试',
        true
      );
      const text = [
        '合成文本展示测试内容，这些用例用于校验定位。',
        '',
        '另一段示例说明，测试流程随后继续。',
        '',
        '这是一段额外的合成占位内容，用于拉开两次命中的距离。',
        '',
        '实际上，示例对象的位置需要精确标定。因为校验需要稳定。'
      ].join('\n');
      store.cacheOcrPage(document.id, 1, text, []);
      expect(store.getPageText(document.id, 1)).toBe(text);
      expect(store.savePageLineBoxes(document.id, 1, LINES)).toBe(true);
      // 正文仍是外部解析的结果（没有被 Tesseract 行文本替换）。
      expect(store.getPageText(document.id, 1)).toBe(text);
      const result = store.searchDocumentText(document.id, '示例', 10);
      expect(result.total).toBe(2);
      const page1 = result.hits.filter((hit) => hit.page === 1);
      expect(page1).toHaveLength(2);
      for (const hit of page1) expect(hit.matchBbox).toBeDefined();
      // matchStart 是再次定位时区分同页重复词的依据。
      expect(page1[0]!.matchStart).toBe(text.indexOf('示例'));
      expect(page1[1]!.matchStart).toBe(text.lastIndexOf('示例'));
      const first = page1[0]!.matchBbox!;
      expect(first[1]).toBeCloseTo(0.268, 2);
      expect(first[2] - first[0]).toBeLessThan(0.2);
      const second = page1[1]!.matchBbox!;
      expect(second[1]).toBeCloseTo(0.60, 2);
      // 只读定位接口：无 IO，直接复用已存行框。
      const context = '实际上，示例对象的位置需要精确标定。';
      const located = store.locatePageLineBoxes(
        document.id,
        1,
        context,
        '示例',
        context.indexOf('示例')
      );
      expect(located.hasLineBoxes).toBe(true);
      expect(located.boxes[0]![1]).toBeCloseTo(0.60, 2);
    } finally {
      store.close();
    }
  }, 30000);

  it('没有正文的页不凭空补行框', async () => {
    const store = new Store(dir);
    try {
      const document = await store.importDocument(
        path.join(import.meta.dirname, 'fixtures', 'sample-paper.pdf'),
        '空页测试',
        true
      );
      expect(store.savePageLineBoxes(document.id, 2, LINES)).toBe(false);
    } finally {
      store.close();
    }
  }, 30000);
});
