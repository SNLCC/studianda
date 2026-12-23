import { describe, expect, it } from 'vitest';
import { findMineruMiddleJson, parseMineruMiddleJson } from '../src/mineru-layout.js';
import { locateLineBoxForMatch } from '../src/search-locate.js';

const middleJson = JSON.stringify({
  pdf_info: [
    {
      page_size: [1000, 2000],
      para_blocks: [
        {
          lines: [
            {
              bbox: [100, 200, 900, 240],
              spans: [
                { bbox: [100, 200, 200, 240], content: '示例' },
                { bbox: [200, 200, 300, 240], content: '对象' },
                { bbox: [300, 200, 900, 240], content: '的结构' }
              ]
            }
          ]
        },
        {
          lines: [{ bbox: [100, 300, 900, 340], spans: [{ content: '第二行文字' }] }]
        }
      ]
    }
  ]
});

describe('parseMineruMiddleJson', () => {
  it('解析逐行 bbox、单词框与归一化坐标', () => {
    const lines = parseMineruMiddleJson(middleJson, { width: 1000, height: 2000 });
    expect(lines).toHaveLength(2);
    expect(lines[0]!.text).toBe('示例对象的结构');
    expect(lines[0]!.bbox[0]).toBeCloseTo(0.1, 5);
    expect(lines[0]!.bbox[1]).toBeCloseTo(0.1, 5);
    expect(lines[0]!.bbox[2]).toBeCloseTo(0.9, 5);
    expect(lines[0]!.words).toHaveLength(3);
    expect(lines[0]!.words![1]!.text).toBe('对象');
    expect(lines[0]!.words![1]!.bbox[0]).toBeCloseTo(0.2, 5);
    // 第二行没有 bbox 的 span 不产出单词框，但行文本仍保留。
    expect(lines[1]!.text).toBe('第二行文字');
    expect(lines[1]!.words).toBeUndefined();
  });

  it('page_size 缺失时用渲染尺寸；坏 JSON 返回空', () => {
    const noSize = JSON.stringify({
      pdf_info: [{ para_blocks: [{ lines: [{ bbox: [50, 100, 500, 150], spans: [{ content: 'a' }] }] }] }]
    });
    const lines = parseMineruMiddleJson(noSize, { width: 1000, height: 1000 });
    expect(lines).toHaveLength(1);
    expect(lines[0]!.bbox[0]).toBeCloseTo(0.05, 5);
    expect(parseMineruMiddleJson('{not json', { width: 1, height: 1 })).toEqual([]);
    expect(parseMineruMiddleJson('{}', { width: 1, height: 1 })).toEqual([]);
  });
});

describe('findMineruMiddleJson', () => {
  it('在 zip 条目里找 *_middle.json 并跳过其他文件', () => {
    const entries: Array<[string, Uint8Array]> = [
      ['result/full.md', new TextEncoder().encode('# 标题')],
      ['result/page_1_middle.json', new TextEncoder().encode('{"pdf_info":[]}')]
    ];
    const decode = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);
    expect(findMineruMiddleJson(entries, decode)).toBe('{"pdf_info":[]}');
    expect(findMineruMiddleJson([entries[0]!], decode)).toBeNull();
  });
});

describe('命中跨行/漏字时的兜底定位', () => {
  it('整词不在同一行时，框住能对上的最长片段', () => {
    const lines = [
      { text: '合成样张的第一行', bbox: [0.1, 0.2, 0.9, 0.22] as [number, number, number, number] },
      { text: '测试后缀被漏掉', bbox: [0.1, 0.24, 0.9, 0.26] as [number, number, number, number] }
    ];
    // 命中词最后两字被 OCR 漏掉：整词不在任何一行，但第二行能对上“测试后缀被漏掉”。
    const located = locateLineBoxForMatch(lines, '测试后缀被漏掉的', '测试后缀被漏掉的', 0);
    expect(located).not.toBeNull();
    expect(located!.bbox[1]).toBeCloseTo(0.24, 3);
    // 框在单行高度上（不是整段），水平范围最多就是这一行的宽度。
    expect(located!.bbox[3] - located!.bbox[1]).toBeCloseTo(0.02, 3);
    expect(located!.bbox[2] - located!.bbox[0]).toBeLessThanOrEqual(0.81);
  });

  it('上下文相近但词对不上时退到单行框（不是整段）', () => {
    const lines = [
      { text: '示例对象告诉我们，合成文本可以用于回归测试。', bbox: [0.1, 0.3, 0.9, 0.32] as [number, number, number, number] }
    ];
    const located = locateLineBoxForMatch(lines, '示例对象告诉我们，合成文本可以用于回归测试。', '示例', 0);
    expect(located).not.toBeNull();
    expect(located!.bbox[1]).toBeCloseTo(0.3, 3);
  });
});