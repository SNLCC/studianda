import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import { readImageProvenance } from '../src/image-provenance.js';

/**
 * image-provenance 解析器的单元测试。
 *
 * 夹具全部用 Buffer 手工拼出「最小容器」：解析器只读元数据段、不校验像素与 CRC，
 * 所以这些字节不要求是像素合法的图片。
 */

const TRAINED_IRI = 'http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia';
const COMPOSITE_IRI =
  'http://cv.iptc.org/newscodes/digitalsourcetype/compositeWithTrainedAlgorithmicMedia';

/** JPEG APPn 段：FF + marker + 2 字节长度（含长度字段）+ 载荷。 */
function jpegSegment(marker: number, payload: Buffer): Buffer {
  const header = Buffer.alloc(4);
  header[0] = 0xff;
  header[1] = marker;
  header.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([header, payload]);
}

/** 最小 JPEG：SOI + 若干 APPn 段 + EOI。 */
function jpegWith(...segments: Buffer[]): Buffer {
  return Buffer.concat([Buffer.from([0xff, 0xd8]), ...segments, Buffer.from([0xff, 0xd9])]);
}

/** 只含 IFD0 一条 Software(0x0131) 记录的 TIFF/EXIF 数据（默认小端、单条 IFD）。 */
function tiffWithSoftware(software: string, littleEndian = true): Buffer {
  const value = Buffer.from(software + '\u0000', 'latin1');
  const tiff = Buffer.alloc(26 + value.length);
  tiff.write(littleEndian ? 'II' : 'MM', 0, 'latin1');
  const write16 = (number: number, offset: number): void => {
    if (littleEndian) tiff.writeUInt16LE(number, offset);
    else tiff.writeUInt16BE(number, offset);
  };
  const write32 = (number: number, offset: number): void => {
    if (littleEndian) tiff.writeUInt32LE(number, offset);
    else tiff.writeUInt32BE(number, offset);
  };
  write16(42, 2);
  write32(8, 4);
  write16(1, 8);
  write16(0x0131, 10);
  write16(2, 12);
  write32(value.length, 14);
  write32(26, 18);
  write32(0, 22);
  value.copy(tiff, 26);
  return tiff;
}

const EXIF_HEADER = Buffer.from('Exif\u0000\u0000', 'latin1');

function exifSegment(software: string): Buffer {
  return jpegSegment(0xe1, Buffer.concat([EXIF_HEADER, tiffWithSoftware(software)]));
}

const XMP_HEADER = Buffer.from('http://ns.adobe.com/xap/1.0/\u0000', 'latin1');

function xmpSegment(xmp: string): Buffer {
  return jpegSegment(0xe1, Buffer.concat([XMP_HEADER, Buffer.from(xmp, 'utf8')]));
}

/** 带 digitalSourceType 的最小 XMP 包（属性形式、完整 IRI）。 */
function xmpWithDigitalSourceType(iri: string): string {
  return [
    '<x:xmpmeta xmlns:x="adobe:ns:meta/">',
    '  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">',
    '    <rdf:Description xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/"',
    '      Iptc4xmpExt:DigitalSourceType="' + iri + '"/>',
    '  </rdf:RDF>',
    '</x:xmpmeta>'
  ].join('\n');
}

/** XMP 形式的 AIGC 标识（AIGC 命名空间 + Label）。 */
function xmpWithAigcNamespace(label: string): string {
  return [
    '<x:xmpmeta xmlns:x="adobe:ns:meta/">',
    '  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">',
    '    <rdf:Description xmlns:AIGC="https://www.aigc.cn/ns/1.0/"',
    '      AIGC:Label="' + label + '" AIGC:ContentProducer="豆包"/>',
    '  </rdf:RDF>',
    '</x:xmpmeta>'
  ].join('\n');
}

/** CBOR 短文本串（测试里的生成方名字都短于 24 字节）。 */
function cborText(value: string): Buffer {
  const bytes = Buffer.from(value, 'utf8');
  return Buffer.concat([Buffer.from([0x60 + bytes.length]), bytes]);
}

/** C2PA 的 APP11 JUMBF 段：含 claim_generator，可选带 trainedAlgorithmicMedia 断言。 */
function c2paSegment(claimGenerator: string, withAiAssertion: boolean): Buffer {
  const body = Buffer.concat([
    Buffer.from('jumb', 'latin1'),
    Buffer.from('claim_generator', 'latin1'),
    cborText(claimGenerator),
    Buffer.from('c2pa.assertions', 'latin1'),
    Buffer.from(withAiAssertion ? TRAINED_IRI : 'c2pa.claim', 'latin1')
  ]);
  const header = Buffer.alloc(6);
  header[0] = 0x4a; // 'J'
  header[1] = 0x50; // 'P'
  header.writeUInt32BE(body.length + 8, 2);
  return jpegSegment(0xeb, Buffer.concat([header, body]));
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function pngChunk(type: string, data: Buffer): Buffer {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(data.length, 0);
  header.write(type, 4, 'latin1');
  // 解析器不校验 CRC，填 0 即可。
  return Buffer.concat([header, data, Buffer.alloc(4)]);
}

function pngWith(...chunks: Buffer[]): Buffer {
  return Buffer.concat([PNG_SIGNATURE, ...chunks, pngChunk('IEND', Buffer.alloc(0))]);
}

/** iTXt：keyword\0 压缩标志(0) 压缩方法(0) 语言标签\0 翻译关键字\0 文本。 */
function itxtChunk(keyword: string, text: string): Buffer {
  const data = Buffer.concat([
    Buffer.from(keyword, 'latin1'),
    Buffer.from([0, 0, 0]),
    Buffer.from([0]),
    Buffer.from([0]),
    Buffer.from(text, 'utf8')
  ]);
  return pngChunk('iTXt', data);
}

/** tEXt：keyword\0 文本。 */
function textChunk(keyword: string, text: string): Buffer {
  return pngChunk(
    'tEXt',
    Buffer.concat([Buffer.from(keyword, 'latin1'), Buffer.from([0]), Buffer.from(text, 'utf8')])
  );
}

function webpChunk(fourcc: string, data: Buffer): Buffer {
  const header = Buffer.alloc(8);
  header.write(fourcc, 0, 'latin1');
  header.writeUInt32LE(data.length, 4);
  const padding = data.length % 2 === 0 ? Buffer.alloc(0) : Buffer.alloc(1);
  return Buffer.concat([header, data, padding]);
}

function webpWith(...chunks: Buffer[]): Buffer {
  const body = Buffer.concat([Buffer.from('WEBP', 'latin1'), ...chunks]);
  const header = Buffer.alloc(8);
  header.write('RIFF', 0, 'latin1');
  header.writeUInt32LE(body.length, 4);
  return Buffer.concat([header, body]);
}

function gifSubBlocks(data: Buffer): Buffer {
  const parts: Buffer[] = [];
  for (let offset = 0; offset < data.length; offset += 255) {
    const chunk = data.subarray(offset, offset + 255);
    parts.push(Buffer.from([chunk.length]), chunk);
  }
  parts.push(Buffer.from([0]));
  return Buffer.concat(parts);
}

/** 最小 GIF89a 头 + 逻辑屏幕描述符（1x1、无全局色表）。 */
function gifHeader(): Buffer {
  return Buffer.concat([
    Buffer.from('GIF89a', 'latin1'),
    Buffer.from([0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00])
  ]);
}

/** GIF XMP 的 258 字节魔数尾：01 FF FE ... 01 00 00，恰好能被按数据子块解析并结束。 */
function gifXmpTrailer(): Buffer {
  const bytes = [0x01];
  for (let value = 0xff; value >= 0x01; value -= 1) bytes.push(value);
  bytes.push(0x00, 0x00);
  return Buffer.from(bytes);
}

/** 真实布局的 GIF XMP：XMP 包原样存储，后跟 258 字节魔数尾。 */
function gifWithXmp(xmp: string): Buffer {
  const applicationExtension = Buffer.concat([
    Buffer.from([0x21, 0xff]),
    Buffer.from('XMP DataXMP', 'latin1'),
    Buffer.from(xmp, 'utf8'),
    gifXmpTrailer()
  ]);
  return Buffer.concat([gifHeader(), applicationExtension, Buffer.from([0x3b])]);
}

/** 兜底布局：XMP 被当作普通数据子块编码（没有魔数尾）。 */
function gifWithXmpSubBlocks(xmp: string): Buffer {
  const applicationExtension = Buffer.concat([
    Buffer.from([0x21, 0xff]),
    Buffer.from('XMP DataXMP', 'latin1'),
    gifSubBlocks(Buffer.from(xmp, 'utf8'))
  ]);
  return Buffer.concat([gifHeader(), applicationExtension, Buffer.from([0x3b])]);
}

/** APP13：Photoshop IRB 里放一条 IPTC-NAA（资源 0x0404）。 */
function app13IptcSegment(digitalSourceType: string): Buffer {
  const iptc = Buffer.concat([
    Buffer.from([0x1c, 0x02, 0x79, 0x00, 0x00]), // IPTC 数据集 2:121（DigitalSourceType）
    Buffer.from(digitalSourceType, 'latin1')
  ]);
  const irbHeader = Buffer.alloc(8);
  irbHeader.write('8BIM', 0, 'latin1');
  irbHeader.writeUInt16BE(0x0404, 4);
  // 6: Pascal 名字长度 0；7: 名字补齐字节。
  const size = Buffer.alloc(4);
  size.writeUInt32BE(iptc.length, 0);
  const padding = iptc.length % 2 === 0 ? Buffer.alloc(0) : Buffer.alloc(1);
  return jpegSegment(
    0xed,
    Buffer.concat([
      Buffer.from('Photoshop 3.0\u0000', 'latin1'),
      irbHeader,
      size,
      iptc,
      padding
    ])
  );
}

describe('readImageProvenance', () => {
  it('纯 PNG 无元数据 → 非 AI', () => {
    expect(readImageProvenance(pngWith())).toEqual({
      aiGenerated: false,
      sources: [],
      producer: ''
    });
  });

  it('JPEG APP1 XMP 的 digitalSourceType=trainedAlgorithmicMedia → AI + XMP', () => {
    const result = readImageProvenance(
      jpegWith(xmpSegment(xmpWithDigitalSourceType(TRAINED_IRI)))
    );
    expect(result).toEqual({ aiGenerated: true, sources: ['XMP'], producer: '' });
  });

  it('JPEG APP1 EXIF Software=Midjourney v6 → AI + EXIF + producer', () => {
    const result = readImageProvenance(jpegWith(exifSegment('Midjourney v6')));
    expect(result).toEqual({ aiGenerated: true, sources: ['EXIF'], producer: 'Midjourney v6' });
  });

  it('PNG iTXt XMP 的 compositeWithTrainedAlgorithmicMedia → AI + XMP', () => {
    const result = readImageProvenance(
      pngWith(itxtChunk('XML:com.adobe.xmp', xmpWithDigitalSourceType(COMPOSITE_IRI)))
    );
    expect(result).toEqual({ aiGenerated: true, sources: ['XMP'], producer: '' });
  });

  it('PNG tEXt 里的 XMP 同样识别', () => {
    const result = readImageProvenance(
      pngWith(textChunk('XML:com.adobe.xmp', xmpWithDigitalSourceType(TRAINED_IRI)))
    );
    expect(result.aiGenerated).toBe(true);
    expect(result.sources).toEqual(['XMP']);
  });

  it('C2PA APP11 JUMBF 含 claim_generator 与 AI 断言 → AI + C2PA + producer', () => {
    const result = readImageProvenance(jpegWith(c2paSegment('Adobe Firefly', true)));
    expect(result).toEqual({
      aiGenerated: true,
      sources: ['C2PA'],
      producer: 'Adobe Firefly'
    });
  });

  it('AIGC JSON（Label + ContentProducer）→ AI + AIGC + producer', () => {
    const json = JSON.stringify({ AIGC: { Label: 1, ContentProducer: '即梦AI' } });
    const result = readImageProvenance(pngWith(textChunk('AIGC', json)));
    expect(result).toEqual({ aiGenerated: true, sources: ['AIGC'], producer: '即梦AI' });
  });

  it('XMP 的 AIGC 命名空间 + Label=1 → AI + AIGC', () => {
    const result = readImageProvenance(jpegWith(xmpSegment(xmpWithAigcNamespace('1'))));
    expect(result).toEqual({ aiGenerated: true, sources: ['AIGC'], producer: '豆包' });
  });

  it('截断/畸形字节不抛错且回退为空结果', () => {
    const validJpeg = jpegWith(xmpSegment(xmpWithDigitalSourceType(TRAINED_IRI)));
    const validPng = pngWith(itxtChunk('XML:com.adobe.xmp', xmpWithDigitalSourceType(TRAINED_IRI)));
    const cases: Buffer[] = [
      Buffer.alloc(0),
      Buffer.from('not-an-image', 'utf8'),
      validJpeg.subarray(0, 20), // JPEG 段长度越界
      validPng.subarray(0, 12), // PNG 头之后立即截断
      validPng.subarray(0, 100), // PNG chunk 长度越界（元数据块被截断）
      // eXIf chunk 声明 40 字节但没有任何数据
      Buffer.concat([PNG_SIGNATURE, Buffer.from([0, 0, 0, 40, 0x65, 0x58, 0x49, 0x66])])
    ];
    for (const bytes of cases) {
      expect(() => readImageProvenance(bytes)).not.toThrow();
      expect(readImageProvenance(bytes)).toEqual({
        aiGenerated: false,
        sources: [],
        producer: ''
      });
    }
  });

  it('出现结构性损坏时整体丢弃证据（即使前面已有完整 XMP）', () => {
    const xmp = xmpWithDigitalSourceType(TRAINED_IRI);
    // JPEG：完整 XMP 段之后跟一个声明 64 字节长度、但没有数据的 APP1 段（截断）。
    const damagedJpeg = Buffer.concat([
      Buffer.from([0xff, 0xd8]),
      xmpSegment(xmp),
      Buffer.from([0xff, 0xe1, 0x00, 0x40])
    ]);
    expect(readImageProvenance(damagedJpeg)).toEqual({
      aiGenerated: false,
      sources: [],
      producer: ''
    });

    // PNG：完整 iTXt XMP 之后跟一个声明 40 字节长度、但没有数据的 eXIf chunk（截断）。
    const damagedPng = Buffer.concat([
      PNG_SIGNATURE,
      itxtChunk('XML:com.adobe.xmp', xmp),
      Buffer.from([0, 0, 0, 40, 0x65, 0x58, 0x49, 0x66])
    ]);
    expect(readImageProvenance(damagedPng)).toEqual({
      aiGenerated: false,
      sources: [],
      producer: ''
    });
  });

  it('普通 Photoshop Software 不误报', () => {
    const result = readImageProvenance(jpegWith(exifSegment('Adobe Photoshop 25.0 (Windows)')));
    expect(result.aiGenerated).toBe(false);
    expect(result.sources).toEqual([]);
    // producer 是描述性字段：即使不是 AI，也按 EXIF Software 记录原文。
    expect(result.producer).toBe('Adobe Photoshop 25.0 (Windows)');
  });

  it('同一文件多来源命中时 sources 去重且顺序稳定', () => {
    const result = readImageProvenance(
      jpegWith(
        exifSegment('ComfyUI'),
        xmpSegment(xmpWithDigitalSourceType(TRAINED_IRI)),
        xmpSegment(xmpWithDigitalSourceType(COMPOSITE_IRI)), // 重复来源，验证去重
        c2paSegment('Adobe Firefly', true)
      )
    );
    expect(result.aiGenerated).toBe(true);
    expect(result.sources).toEqual(['C2PA', 'XMP', 'EXIF']);
    expect(result.producer).toBe('Adobe Firefly');
  });

  it('只有 C2PA 清单、没有 AI 断言 → 非 AI，但记录 producer', () => {
    const result = readImageProvenance(jpegWith(c2paSegment('Adobe Photoshop', false)));
    expect(result).toEqual({
      aiGenerated: false,
      sources: [],
      producer: 'Adobe Photoshop'
    });
  });

  it('WebP 的 EXIF + XMP 命中 → AI + 顺序稳定', () => {
    const result = readImageProvenance(
      webpWith(
        webpChunk('XMP ', Buffer.from(xmpWithDigitalSourceType(TRAINED_IRI), 'utf8')),
        webpChunk(
          'EXIF',
          Buffer.concat([EXIF_HEADER, tiffWithSoftware('Stable Diffusion')])
        )
      )
    );
    expect(result.aiGenerated).toBe(true);
    expect(result.sources).toEqual(['XMP', 'EXIF']);
    expect(result.producer).toBe('Stable Diffusion');
  });

  it('GIF 的 XMP DataXMP 扩展（原样包 + 258 字节魔数尾）→ AI + XMP', () => {
    const xmp = xmpWithDigitalSourceType(COMPOSITE_IRI) + '<!-- ' + 'x'.repeat(300) + ' -->';
    const result = readImageProvenance(gifWithXmp(xmp));
    expect(result.aiGenerated).toBe(true);
    expect(result.sources).toEqual(['XMP']);
  });

  it('GIF 的 XMP 兜底：按数据子块编码时也能读出', () => {
    const result = readImageProvenance(gifWithXmpSubBlocks(xmpWithDigitalSourceType(TRAINED_IRI)));
    expect(result.aiGenerated).toBe(true);
    expect(result.sources).toEqual(['XMP']);
  });

  it('JPEG APP13 IPTC 的 digitalSourceType IRI → AI + IPTC', () => {
    const result = readImageProvenance(jpegWith(app13IptcSegment(TRAINED_IRI)));
    expect(result).toEqual({ aiGenerated: true, sources: ['IPTC'], producer: '' });
  });

  it('PNG 文本 Software 命中生成式工具名 → AI + EXIF', () => {
    const result = readImageProvenance(pngWith(textChunk('Software', '即梦AI 2.0')));
    expect(result).toEqual({ aiGenerated: true, sources: ['EXIF'], producer: '即梦AI 2.0' });
  });

  it('AIGC JSON 显式 Label=0 → 非 AI（保守解释）', () => {
    const json = JSON.stringify({ Label: 0, ContentProducer: '某工具' });
    expect(readImageProvenance(pngWith(textChunk('AIGC', json)))).toEqual({
      aiGenerated: false,
      sources: [],
      producer: ''
    });
  });

  it('XMP 有 AIGC 命名空间但 Label 不是 1 → 不算 AI', () => {
    const result = readImageProvenance(jpegWith(xmpSegment(xmpWithAigcNamespace('0'))));
    expect(result).toEqual({ aiGenerated: false, sources: [], producer: '' });
  });

  it('仅出现 AIGC 字样但没有隐式标识 → 不误报', () => {
    const xmp = [
      '<x:xmpmeta xmlns:x="adobe:ns:meta/">',
      '  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">',
      '    <rdf:Description xmp:Label="1" xmp:CreatorTool="AIGC 生成工具"/>',
      '  </rdf:RDF>',
      '</x:xmpmeta>'
    ].join('\n');
    expect(readImageProvenance(jpegWith(xmpSegment(xmp)))).toEqual({
      aiGenerated: false,
      sources: [],
      producer: ''
    });
  });

  it('producer 按 Unicode 码点截断到 200 字符', () => {
    const result = readImageProvenance(jpegWith(exifSegment('A'.repeat(260))));
    expect(result.aiGenerated).toBe(false);
    expect(result.sources).toEqual([]);
    expect(result.producer).toBe('A'.repeat(200));
  });

  it('纯 JPEG 无元数据 → 非 AI', () => {
    expect(readImageProvenance(jpegWith())).toEqual({
      aiGenerated: false,
      sources: [],
      producer: ''
    });
  });

  it('EXIF 大端（MM）Software 同样识别', () => {
    const segment = jpegSegment(0xe1, Buffer.concat([EXIF_HEADER, tiffWithSoftware('DALL-E 3', false)]));
    expect(readImageProvenance(jpegWith(segment))).toEqual({
      aiGenerated: true,
      sources: ['EXIF'],
      producer: 'DALL-E 3'
    });
  });

  it('确定性伪随机畸形字节：不抛错且输出形状合法', () => {
    let state = 0x12345678;
    const next = (): number => {
      state = (state * 1103515245 + 12345) >>> 0;
      return state;
    };
    const prefixes: Buffer[] = [
      PNG_SIGNATURE,
      Buffer.from([0xff, 0xd8, 0xff]),
      Buffer.concat([
        Buffer.from('RIFF', 'latin1'),
        Buffer.from([0, 0, 0, 0]),
        Buffer.from('WEBP', 'latin1')
      ]),
      Buffer.from('GIF89a', 'latin1')
    ];
    const fixedOrder = ['C2PA', 'IPTC', 'XMP', 'EXIF', 'AIGC'];
    for (const prefix of prefixes) {
      for (let round = 0; round < 50; round += 1) {
        const length = next() % 256;
        const body = Buffer.alloc(length);
        for (let index = 0; index < length; index += 1) body[index] = next() & 0xff;
        const bytes = Buffer.concat([prefix, body]);
        expect(() => readImageProvenance(bytes)).not.toThrow();
        const result = readImageProvenance(bytes);
        expect(typeof result.aiGenerated).toBe('boolean');
        expect(result.producer.length).toBeLessThanOrEqual(200);
        expect(result.sources.every((source) => fixedOrder.includes(source))).toBe(true);
        expect(new Set(result.sources).size).toBe(result.sources.length);
      }
    }
  });
});
