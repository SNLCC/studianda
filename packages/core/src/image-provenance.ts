import { Buffer } from 'node:buffer';

/**
 * 图片 AI 来源元数据解析器（纯函数，只读容器元数据）。
 *
 * 背景：图片可能在容器元数据里带有 AI 生成/合成的「隐式标识」。本模块只读取这些
 * 元数据段（不解码像素、不引入任何第三方依赖），给出一个保守的判定。
 *
 * 支持格式：
 * - JPEG：APP1 EXIF（Exif\0\0）、APP1 XMP（http://ns.adobe.com/xap/1.0/\0）、
 *   APP11 JUMBF（JP）、APP13 IPTC（Photoshop 3.0 IRB）；
 * - PNG：eXIf chunk、iTXt/tEXt 里的 XML:com.adobe.xmp、Software/AIGC 文本、caBX（C2PA）；
 * - WebP：RIFF 的 EXIF / XMP / C2PA chunk；
 * - GIF：XMP DataXMP 应用扩展。
 *
 * AI 判定只认明确的隐式标识：
 * - IPTC/XMP 与 C2PA 的 digitalSourceType = trainedAlgorithmicMedia /
 *   compositeWithTrainedAlgorithmicMedia（完整 IRI 或片段）；
 * - 图片容器中的 AIGC 元数据：JSON 里「Label」与「ContentProducer」同处一个对象
 *   （Label 显式为 0 视为不是 AI），或 XMP 声明 AIGC 命名空间且 Label=1；
 * - EXIF Software（含 PNG 文本 Software）命中已知生成式工具名。
 * 仅出现 AIGC 三个字母、或只有 C2PA 清单而没有 AI 断言，都不算 AI 生成。
 *
 * 防御性：段/块长度越界、截断、乱码只导致「停止继续解析」，绝不抛错；出现结构性
 * 损坏（段/块长度越界、截断、未知块）时整体丢弃已收集的证据并返回空结果。
 *
 * 约定：sources 只列出支撑本次 AI 判定的来源标签，因此 aiGenerated=false 时一定为空；
 * producer 是描述性字段，按 C2PA claim_generator -> AIGC ContentProducer ->
 * EXIF Software 的优先级取值，即使 aiGenerated=false 也可能非空。
 */

export interface ImageProvenance {
  /** true = 有可靠 AI 生成/合成标识 */
  aiGenerated: boolean;
  /** 命中的来源标签，去重后按固定顺序，如 'C2PA' | 'IPTC' | 'XMP' | 'EXIF' | 'AIGC' */
  sources: string[];
  /** 生成方/工具名（C2PA claim_generator、EXIF Software、AIGC ContentProducer），可空串 */
  producer: string;
}

/** 来源标签的固定输出顺序（去重后按此顺序输出）。 */
const SOURCE_ORDER = ['C2PA', 'IPTC', 'XMP', 'EXIF', 'AIGC'] as const;

type SourceTag = (typeof SOURCE_ORDER)[number];

/** producer 最大长度（按 Unicode 码点截断）。 */
const MAX_PRODUCER_LENGTH = 200;

/** 解析防护上限：畸形文件不允许拖垮调用方（也不允许无限循环）。 */
const MAX_SEGMENTS = 4096;
const MAX_CHUNKS = 4096;
const MAX_BLOCKS = 4096;
const MAX_SUB_BLOCKS = 4096;
const MAX_IRB_RESOURCES = 1024;
const MAX_CHUNK_BYTES = 8 * 1024 * 1024;
const MAX_METADATA_TEXT_BYTES = 8 * 1024 * 1024;
const MAX_JSON_OBJECT_CHARS = 64 * 1024;

/** 明确的 AI 隐式标识取值（大小写不敏感；compositeWithTrainedAlgorithmicMedia 也包含该片段）。 */
const TRAINED_MEDIA_PATTERN = /trainedalgorithmicmedia/i;

/** AIGC 元数据的 XMP 命名空间声明。 */
const AIGC_NAMESPACE_PATTERN = /xmlns:aigc\s*=/i;

/** 各容器的固定魔数与元数据前缀。 */
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const EXIF_PREFIX = Buffer.from('Exif\u0000\u0000', 'latin1');
const XMP_PREFIX = Buffer.from('http://ns.adobe.com/xap/1.0/\u0000', 'latin1');
const XMP_EXTENSION_PREFIX = Buffer.from('http://ns.adobe.com/xmp/extension/\u0000', 'latin1');
const PHOTOSHOP_IRB_PREFIX = Buffer.from('Photoshop 3.0\u0000', 'latin1');
const JUMBF_APP11_PREFIX = Buffer.from('JP', 'latin1');
const GIF_XMP_APPLICATION_ID = 'XMP DataXMP';
/** GIF XMP 魔数尾的起始字节：01 FF FE FD（之后递减，最后 01 00 00）。 */
const GIF_XMP_TRAILER_MARKER = Buffer.from([0x01, 0xff, 0xfe, 0xfd]);
const XMP_XPACKET_PREFIX = Buffer.from('<?xpacket', 'latin1');
const XMP_X_PREFIX = Buffer.from('<x:', 'latin1');

/** 从容器里收集到的原始元数据片段。 */
interface Evidence {
  /** XMP 包文本（可能来自多段）。 */
  xmpTexts: string[];
  /** EXIF/TIFF 原始字节（不含 Exif\0\0 前缀或含前缀均可）。 */
  exifBlobs: Buffer[];
  /** C2PA/JUMBF 原始字节。 */
  c2paBlobs: Buffer[];
  /** IPTC IIM 原始字节。 */
  iptcBlobs: Buffer[];
  /** PNG 文本块里的 Software 文本。 */
  softwareTexts: string[];
  /** PNG 文本块里的 AIGC 文本（第三方工具写入的 JSON）。 */
  aigcTexts: string[];
  /** 容器框架是否出现结构性损坏（段/块长度越界、截断、未知块）。 */
  damaged: boolean;
}

/** 判定过程中的中间结果。 */
interface Findings {
  tags: Set<SourceTag>;
  c2paProducer: string;
  aigcProducer: string;
  software: string;
}

/** AIGC 元数据判定结果。 */
interface AigcMark {
  hit: boolean;
  producer: string;
}

/**
 * 读取图片的 AI 来源元数据。
 *
 * 纯函数：不修改入参、不抛错。任意截断/畸形字节都会退化成
 * { aiGenerated: false, sources: [], producer: '' }。
 */
export function readImageProvenance(bytes: Buffer): ImageProvenance {
  try {
    const buffer = toBuffer(bytes);
    if (buffer.length < 4) return emptyProvenance();
    return analyze(buffer);
  } catch {
    // 兜底：任何未预料的畸形输入都退化为「无 AI 标识」。
    return emptyProvenance();
  }
}

function emptyProvenance(): ImageProvenance {
  return { aiGenerated: false, sources: [], producer: '' };
}

/** 兼容传入 Uint8Array 等 Buffer 视图的运行时情形。 */
function toBuffer(bytes: Buffer): Buffer {
  return Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
}

function analyze(buffer: Buffer): ImageProvenance {
  const evidence = collectEvidence(buffer);
  // 出现结构性损坏时整体丢弃：宁可不判 AI，也不基于半截元数据给出结论。
  if (evidence.damaged) return emptyProvenance();
  return toProvenance(detectEvidence(evidence));
}

/** 按魔数分流到各容器解析器；不认识的格式直接返回空证据。 */
function collectEvidence(buffer: Buffer): Evidence {
  const evidence = emptyEvidence();
  if (startsWith(buffer, PNG_SIGNATURE)) {
    parsePng(buffer, evidence);
  } else if (
    buffer.length >= 3 &&
    byteAt(buffer, 0) === 0xff &&
    byteAt(buffer, 1) === 0xd8 &&
    byteAt(buffer, 2) === 0xff
  ) {
    parseJpeg(buffer, evidence);
  } else if (
    buffer.length >= 12 &&
    buffer.toString('latin1', 0, 4) === 'RIFF' &&
    buffer.toString('latin1', 8, 12) === 'WEBP'
  ) {
    parseWebp(buffer, evidence);
  } else {
    const magic6 = buffer.length >= 6 ? buffer.toString('latin1', 0, 6) : '';
    if (magic6 === 'GIF87a' || magic6 === 'GIF89a') parseGif(buffer, evidence);
  }
  return evidence;
}

function emptyEvidence(): Evidence {
  return {
    xmpTexts: [],
    exifBlobs: [],
    c2paBlobs: [],
    iptcBlobs: [],
    softwareTexts: [],
    aigcTexts: [],
    damaged: false
  };
}

/**
 * JPEG：从 SOI 之后逐段推进，只关心 APP1（EXIF/XMP）、APP11（JUMBF）、APP13（IPTC）。
 * SOS 之后是熵编码像素数据，元数据不会再出现，遇到即停止。
 */
function parseJpeg(buffer: Buffer, evidence: Evidence): void {
  let pos = 2;
  let guard = 0;
  let terminated = false;
  while (pos + 1 < buffer.length && guard < MAX_SEGMENTS) {
    guard += 1;
    if (byteAt(buffer, pos) !== 0xff) {
      // 段与段之间只允许 0xFF 填充；其它字节说明结构已损坏。
      evidence.damaged = true;
      break;
    }
    while (pos < buffer.length && byteAt(buffer, pos) === 0xff) pos += 1;
    if (pos >= buffer.length) {
      evidence.damaged = true;
      break;
    }
    const marker = byteAt(buffer, pos);
    pos += 1;
    if (marker <= 0 || marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) {
      // EOI 或 SOS：元数据段已经扫完，像素数据不再解析。
      terminated = true;
      break;
    }
    if (pos + 2 > buffer.length) {
      evidence.damaged = true;
      break;
    }
    const segmentLength = buffer.readUInt16BE(pos);
    if (segmentLength < 2) {
      evidence.damaged = true;
      break;
    }
    const segmentEnd = pos + segmentLength;
    if (segmentEnd > buffer.length) {
      evidence.damaged = true;
      break;
    }
    const segment = buffer.subarray(pos + 2, segmentEnd);
    if (marker === 0xe1) {
      parseJpegApp1(segment, evidence);
    } else if (marker === 0xed) {
      parseJpegApp13(segment, evidence);
    } else if (marker === 0xeb) {
      parseJpegApp11(segment, evidence);
    }
    pos = segmentEnd;
  }
  // 没有看到 EOI/SOS 就结束了：文件被截断或结构损坏。
  if (!terminated) evidence.damaged = true;
}

/** APP1：EXIF（Exif\0\0）或 XMP（xap/1.0 或 extension 前缀）。 */
function parseJpegApp1(segment: Buffer, evidence: Evidence): void {
  if (startsWith(segment, EXIF_PREFIX)) {
    evidence.exifBlobs.push(segment.subarray(EXIF_PREFIX.length));
  } else if (startsWith(segment, XMP_PREFIX)) {
    evidence.xmpTexts.push(decodeText(segment.subarray(XMP_PREFIX.length)));
  } else if (startsWith(segment, XMP_EXTENSION_PREFIX)) {
    // 扩展 XMP：本解析器不做分片重组，但分片里出现的显式标识仍然有效。
    evidence.xmpTexts.push(decodeText(segment.subarray(XMP_EXTENSION_PREFIX.length)));
  }
}

/** APP11：C2PA 的 JUMBF 段以 JP 开头。 */
function parseJpegApp11(segment: Buffer, evidence: Evidence): void {
  if (startsWith(segment, JUMBF_APP11_PREFIX)) evidence.c2paBlobs.push(segment);
}

/** APP13：Photoshop IRB 里的 IPTC IIM（资源 0x0404）；解析失败时整段作为候选。 */
function parseJpegApp13(segment: Buffer, evidence: Evidence): void {
  if (startsWith(segment, PHOTOSHOP_IRB_PREFIX)) {
    const iptc = parsePhotoshopIrb(segment.subarray(PHOTOSHOP_IRB_PREFIX.length));
    if (iptc.length > 0) {
      evidence.iptcBlobs.push(...iptc);
      return;
    }
  }
  // 非标准写法：整段作为候选。检索目标是标准 IRI 片段，不会因普通文本误报。
  evidence.iptcBlobs.push(segment);
}

/** 解析 Photoshop 图像资源块（8BIM），返回其中 IPTC-NAA 资源的数据。 */
function parsePhotoshopIrb(data: Buffer): Buffer[] {
  const resources: Buffer[] = [];
  let pos = 0;
  let guard = 0;
  while (pos + 8 <= data.length && guard < MAX_IRB_RESOURCES) {
    guard += 1;
    if (data.toString('latin1', pos, pos + 4) !== '8BIM') break;
    const resourceId = readUInt16(data, pos + 4, false);
    const nameLength = byteAt(data, pos + 6);
    if (nameLength < 0) break;
    // Pascal 名字：1 字节长度 + 内容，总长补齐到偶数字节。
    const nameTotal = nameLength + 1;
    const namePadded = nameTotal + (nameTotal % 2);
    const sizePos = pos + 6 + namePadded;
    if (sizePos + 4 > data.length) break;
    const size = data.readUInt32BE(sizePos);
    const dataStart = sizePos + 4;
    const dataEnd = dataStart + size;
    if (dataEnd > data.length) break;
    if (resourceId === 0x0404) resources.push(data.subarray(dataStart, dataEnd));
    pos = dataEnd + (size % 2);
  }
  return resources;
}

/**
 * PNG：按 chunk 长度推进。长度越界（含截断）即判定结构性损坏；超大块只跳过、不读元数据。
 * CRC 不校验：本模块只读元数据，损坏的 CRC 不影响标识文本本身。
 */
function parsePng(buffer: Buffer, evidence: Evidence): void {
  let pos = 8;
  let guard = 0;
  let reachedEnd = false;
  while (pos + 8 <= buffer.length && guard < MAX_CHUNKS) {
    guard += 1;
    const length = buffer.readUInt32BE(pos);
    const type = buffer.toString('latin1', pos + 4, pos + 8);
    const dataStart = pos + 8;
    const dataEnd = dataStart + length;
    // 需要额外 4 字节 CRC；越界说明 chunk 被截断。
    if (dataEnd + 4 > buffer.length) {
      evidence.damaged = true;
      break;
    }
    if (type === 'IEND') {
      reachedEnd = true;
      break;
    }
    // 超大块（通常是 IDAT）不读元数据，直接跳过，不视为损坏。
    if (length <= MAX_CHUNK_BYTES) {
      const data = buffer.subarray(dataStart, dataEnd);
      if (type === 'eXIf') {
        evidence.exifBlobs.push(data);
      } else if (type === 'caBX') {
        // C2PA 在 PNG 里的私有 chunk。
        evidence.c2paBlobs.push(data);
      } else if (type === 'iTXt' || type === 'tEXt') {
        parsePngTextChunk(type, data, evidence);
      }
    }
    pos = dataEnd + 4;
  }
  // 正常的 PNG 一定以 IEND 结束。
  if (!reachedEnd) evidence.damaged = true;
}

/** 解析 PNG 的文本块：只认识 XMP / Software / AIGC 三类关键字，其余保守忽略。 */
function parsePngTextChunk(type: string, data: Buffer, evidence: Evidence): void {
  const terminator = data.indexOf(0);
  if (terminator <= 0 || terminator > 79) return;
  const keyword = data.toString('latin1', 0, terminator).trim();
  let text = '';
  if (type === 'tEXt') {
    text = decodeText(data.subarray(terminator + 1));
  } else {
    // iTXt：keyword\0 压缩标志(1) 压缩方法(1) 语言标签\0 翻译关键字\0 文本
    if (terminator + 3 > data.length) return;
    const compressionFlag = byteAt(data, terminator + 1);
    const compressionMethod = byteAt(data, terminator + 2);
    // 压缩的 iTXt 极罕见，且需要额外解压逻辑；保守跳过（宁漏报）。
    if (compressionFlag !== 0 || compressionMethod !== 0) return;
    const languageEnd = data.indexOf(0, terminator + 3);
    if (languageEnd < 0) return;
    const translatedEnd = data.indexOf(0, languageEnd + 1);
    if (translatedEnd < 0) return;
    text = decodeText(data.subarray(translatedEnd + 1));
  }
  if (!text) return;
  const lower = keyword.toLowerCase();
  if (lower === 'xml:com.adobe.xmp') {
    evidence.xmpTexts.push(text);
  } else if (lower === 'software') {
    evidence.softwareTexts.push(text);
  } else if (lower === 'aigc') {
    evidence.aigcTexts.push(text);
  }
}

/** WebP：RIFF 容器里的 EXIF / XMP / C2PA chunk。 */
function parseWebp(buffer: Buffer, evidence: Evidence): void {
  let pos = 12;
  let guard = 0;
  while (pos + 8 <= buffer.length && guard < MAX_CHUNKS) {
    guard += 1;
    const fourcc = buffer.toString('latin1', pos, pos + 4);
    const size = buffer.readUInt32LE(pos + 4);
    const dataStart = pos + 8;
    const dataEnd = dataStart + size;
    if (dataEnd > buffer.length) {
      evidence.damaged = true;
      break;
    }
    if (size <= MAX_CHUNK_BYTES) {
      const data = buffer.subarray(dataStart, dataEnd);
      if (fourcc === 'EXIF') {
        evidence.exifBlobs.push(data);
      } else if (fourcc === 'XMP ' || fourcc === 'XMP') {
        evidence.xmpTexts.push(decodeText(data));
      } else if (fourcc === 'C2PA') {
        evidence.c2paBlobs.push(data);
      }
    }
    // RIFF chunk 按偶数字节对齐。
    pos = dataEnd + (size % 2);
  }
  // chunk 应恰好铺满 RIFF 载荷；有剩余或溢出说明文件被截断/损坏。
  if (pos !== buffer.length) evidence.damaged = true;
}

/** GIF 数据子块序列的读取结果。 */
interface GifSubBlocks {
  data: Buffer;
  next: number;
  damaged: boolean;
}

/** GIF：扫描扩展块，只取 XMP DataXMP 应用扩展；结束符 0x3B 即停。 */
function parseGif(buffer: Buffer, evidence: Evidence): void {
  if (buffer.length < 13) {
    evidence.damaged = true;
    return;
  }
  const packed = byteAt(buffer, 10);
  let pos = 13;
  if (packed & 0x80) pos += 3 * (1 << ((packed & 0x07) + 1));
  let guard = 0;
  let reachedTrailer = false;
  while (pos < buffer.length && guard < MAX_BLOCKS) {
    guard += 1;
    const block = byteAt(buffer, pos);
    if (block === 0x3b) {
      reachedTrailer = true;
      break;
    }
    if (block === 0x00) {
      // 少数编码器会在块之间留 0x00 填充，跳过即可。
      pos += 1;
      continue;
    }
    if (block === 0x21) {
      const label = byteAt(buffer, pos + 1);
      pos += 2;
      if (label < 0) {
        evidence.damaged = true;
        break;
      }
      if (label === 0xff) {
        // 应用扩展：11 字节标识 + 数据。
        if (pos + 11 > buffer.length) {
          evidence.damaged = true;
          break;
        }
        const identifier = buffer.toString('latin1', pos, pos + 11);
        pos += 11;
        if (identifier === GIF_XMP_APPLICATION_ID) {
          pos = readGifXmpExtension(buffer, pos, evidence);
          if (pos < 0) {
            evidence.damaged = true;
            break;
          }
          continue;
        }
        const sub = readGifSubBlocks(buffer, pos);
        if (sub.damaged) {
          evidence.damaged = true;
          break;
        }
        pos = sub.next;
      } else if (label === 0x01) {
        // 纯文本扩展：12 字节固定头 + 数据子块。
        if (pos + 12 > buffer.length) {
          evidence.damaged = true;
          break;
        }
        pos += 12;
        const sub = readGifSubBlocks(buffer, pos);
        if (sub.damaged) {
          evidence.damaged = true;
          break;
        }
        pos = sub.next;
      } else {
        const sub = readGifSubBlocks(buffer, pos);
        if (sub.damaged) {
          evidence.damaged = true;
          break;
        }
        pos = sub.next;
      }
      continue;
    }
    if (block === 0x2c) {
      // 图像描述符：10 字节（含局部色表标志）+ 可选局部色表 + LZW 码长 + 数据子块。
      if (pos + 10 > buffer.length) {
        evidence.damaged = true;
        break;
      }
      const imagePacked = byteAt(buffer, pos + 9);
      pos += 10;
      if (imagePacked & 0x80) pos += 3 * (1 << ((imagePacked & 0x07) + 1));
      if (pos + 1 > buffer.length) {
        evidence.damaged = true;
        break;
      }
      pos += 1;
      const sub = readGifSubBlocks(buffer, pos);
      if (sub.damaged) {
        evidence.damaged = true;
        break;
      }
      pos = sub.next;
      continue;
    }
    // 未知块类型：结构无法继续信任。
    evidence.damaged = true;
    break;
  }
  // 正常的 GIF 一定以 0x3B 结束。
  if (!reachedTrailer) evidence.damaged = true;
}

/**
 * 读 GIF 的 XMP 应用扩展（参数为 XMP DataXMP 标识之后的位置）。
 *
 * 真实布局：XMP 包原样存储，后跟 258 字节「魔数尾」01 FF FE FD ... 01 00 00；
 * 这段尾部恰好能被普通的 GIF 数据子块解析消耗掉（以 0x00 结束），所以这里先定位
 * 尾部起点取出 XMP 包，再按子块跳过尾部。返回下一个块的位置；失败返回 -1。
 */
function readGifXmpExtension(buffer: Buffer, start: number, evidence: Evidence): number {
  const marker = buffer.indexOf(GIF_XMP_TRAILER_MARKER, start);
  if (marker > start) {
    evidence.xmpTexts.push(decodeText(buffer.subarray(start, marker)));
    const sub = readGifSubBlocks(buffer, start);
    return sub.damaged ? -1 : sub.next;
  }
  // 兜底：少数写入器把 XMP 也当成普通数据子块编码。
  const sub = readGifSubBlocks(buffer, start);
  if (sub.damaged) return -1;
  if (startsWithXml(sub.data)) evidence.xmpTexts.push(decodeText(sub.data));
  return sub.next;
}

function startsWithXml(buffer: Buffer): boolean {
  return startsWith(buffer, XMP_XPACKET_PREFIX) || startsWith(buffer, XMP_X_PREFIX);
}

/** 读取 GIF 数据子块序列（长度字节 + 数据，0 结束）。 */
function readGifSubBlocks(buffer: Buffer, start: number): GifSubBlocks {
  const parts: Buffer[] = [];
  let pos = start;
  let guard = 0;
  while (pos < buffer.length && guard < MAX_SUB_BLOCKS) {
    guard += 1;
    const size = byteAt(buffer, pos);
    pos += 1;
    if (size <= 0) return { data: Buffer.concat(parts), next: pos, damaged: false };
    if (pos + size > buffer.length) {
      return { data: Buffer.concat(parts), next: buffer.length, damaged: true };
    }
    parts.push(buffer.subarray(pos, pos + size));
    pos += size;
  }
  return { data: Buffer.concat(parts), next: pos, damaged: true };
}

/** 从收集到的证据里做 AI 判定。 */
function detectEvidence(evidence: Evidence): Findings {
  const tags = new Set<SourceTag>();
  let c2paProducer = '';
  let aigcProducer = '';
  let software = '';

  for (const xmp of evidence.xmpTexts) {
    if (TRAINED_MEDIA_PATTERN.test(xmp)) tags.add('XMP');
    const aigc = detectAigcMark(xmp);
    if (aigc.hit) {
      tags.add('AIGC');
      if (!aigcProducer && aigc.producer) aigcProducer = aigc.producer;
    }
  }

  for (const blob of evidence.iptcBlobs) {
    if (TRAINED_MEDIA_PATTERN.test(blob.toString('latin1'))) tags.add('IPTC');
  }

  for (const blob of evidence.c2paBlobs) {
    const text = decodeText(blob);
    if (TRAINED_MEDIA_PATTERN.test(text)) tags.add('C2PA');
    if (!c2paProducer) {
      const producer = readClaimGenerator(blob, text);
      if (producer) c2paProducer = producer;
    }
  }

  for (const text of evidence.aigcTexts) {
    const aigc = detectAigcMark(text);
    if (aigc.hit) {
      tags.add('AIGC');
      if (!aigcProducer && aigc.producer) aigcProducer = aigc.producer;
    }
  }

  for (const blob of evidence.exifBlobs) {
    const value = readExifSoftware(blob);
    if (!software && value) software = value;
  }
  if (!software) {
    for (const text of evidence.softwareTexts) {
      const value = cleanProducer(text);
      if (value) {
        software = value;
        break;
      }
    }
  }
  // PNG 文本 Software 与 EXIF Software 采用同一规则；接口只约定了五种来源标签，
  // 因此这里仍记作 EXIF（它代表「Software 字段」这一来源）。
  if (software && isGenerativeTool(software)) tags.add('EXIF');

  return { tags, c2paProducer, aigcProducer, software };
}

/** 汇总成对外结果：sources 固定顺序去重，producer 按优先级取第一个非空值。 */
function toProvenance(findings: Findings): ImageProvenance {
  const sources = SOURCE_ORDER.filter((tag) => findings.tags.has(tag));
  const producer = truncateProducer(findings.c2paProducer || findings.aigcProducer || findings.software);
  return { aiGenerated: sources.length > 0, sources, producer };
}

/**
 * 容器内 AIGC 元数据判定。两种受支持形式：
 * 1) 同一 JSON 对象里同时有 Label 与 ContentProducer（Label=0 明确不算）；
 * 2) XMP 声明 AIGC 命名空间且 AIGC:Label=1。
 */
function detectAigcMark(text: string): AigcMark {
  if (!text) return { hit: false, producer: '' };
  const fromJson = findAigcJson(text);
  if (fromJson) return { hit: true, producer: fromJson.producer };
  if (!AIGC_NAMESPACE_PATTERN.test(text)) return { hit: false, producer: '' };
  const labelHit =
    /aigc:label\s*=\s*["']1["']/i.test(text) ||
    /<aigc:label[^>]*>\s*1\s*<\/aigc:label>/i.test(text);
  if (!labelHit) return { hit: false, producer: '' };
  return { hit: true, producer: readAigcProducer(text) };
}

/** 在文本里找「同处一个 JSON 对象」的 Label 与 ContentProducer。 */
function findAigcJson(text: string): { producer: string } | null {
  // 快速排除：标准键名必须同时出现。
  if (!text.includes('"ContentProducer"') || !text.includes('"Label"')) return null;
  let anchor = text.indexOf('"Label"');
  let attempts = 0;
  while (anchor >= 0 && attempts < 24) {
    attempts += 1;
    const start = text.lastIndexOf('{', anchor);
    if (start < 0) break;
    const candidate = readBalancedObject(text, start, MAX_JSON_OBJECT_CHARS);
    if (candidate) {
      const fields = findAigcFields(safeJsonParse(candidate), 0);
      if (fields) return fields;
    }
    anchor = start > 0 ? text.lastIndexOf('"Label"', start - 1) : -1;
  }
  return null;
}

/** 从 start 处的左花括号开始截取一个括号配平的 JSON 对象（字符串内的括号不计数）。 */
function readBalancedObject(text: string, start: number, maxLength: number): string {
  let depth = 0;
  let inString = false;
  let escaped = false;
  const limit = Math.min(text.length, start + maxLength);
  for (let index = start; index < limit; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === '\\') {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }
    if (char === '"') {
      inString = true;
    } else if (char === '{') {
      depth += 1;
    } else if (char === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(start, index + 1);
    }
  }
  return '';
}

function safeJsonParse(candidate: string): unknown {
  try {
    return JSON.parse(candidate) as unknown;
  } catch {
    return null;
  }
}

/** 在 JSON 值里递归找同时带 Label 与 ContentProducer 的对象。 */
function findAigcFields(node: unknown, depth: number): { producer: string } | null {
  if (depth > 8 || node === null || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findAigcFields(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  const record = node as Record<string, unknown>;
  const hasLabel = Object.prototype.hasOwnProperty.call(record, 'Label');
  const hasProducer = Object.prototype.hasOwnProperty.call(record, 'ContentProducer');
  if (hasLabel && hasProducer) {
    const label = record['Label'];
    // Label=1 视为命中的 AIGC 标识；显式 0（或 false）表示不是 AI 生成。
    if (label === 0 || label === '0' || label === false) return null;
    const producer = typeof record['ContentProducer'] === 'string' ? cleanProducer(record['ContentProducer'] as string) : '';
    return { producer };
  }
  for (const value of Object.values(record)) {
    const found = findAigcFields(value, depth + 1);
    if (found) return found;
  }
  return null;
}

/** 读 XMP 里 AIGC:ContentProducer 的属性或元素值。 */
function readAigcProducer(text: string): string {
  const attribute = /aigc:contentproducer\s*=\s*["']([^"']{1,400})["']/i.exec(text);
  if (attribute && attribute[1]) return cleanProducer(attribute[1]);
  const element = /<aigc:contentproducer[^>]*>([^<]{1,400})<\/aigc:contentproducer>/i.exec(text);
  if (element && element[1]) return cleanProducer(element[1]);
  return '';
}

/**
 * 读 C2PA 的 claim_generator：兼容 JSON 清单与 CBOR 清单。
 * CBOR 形式里键是文本串，值紧跟其后也是文本串，直接按 CBOR 文本头读取。
 */
function readClaimGenerator(blob: Buffer, text: string): string {
  const jsonMatch = /["']claim_generator["']\s*:\s*["']([^"']{1,400})["']/i.exec(text);
  if (jsonMatch && jsonMatch[1]) return cleanProducer(jsonMatch[1]);
  const key = Buffer.from('claim_generator', 'latin1');
  let from = 0;
  let guard = 0;
  while (guard < 64) {
    guard += 1;
    const at = blob.indexOf(key, from);
    if (at < 0) break;
    from = at + key.length;
    const value = readCborText(blob, from);
    if (value) return value;
  }
  return '';
}

/** 读 offset 处的一个 CBOR 文本串（major type 3）；不是文本串返回空串。 */
function readCborText(buffer: Buffer, offset: number): string {
  const head = byteAt(buffer, offset);
  if (head < 0 || head >> 5 !== 3) return '';
  const info = head & 0x1f;
  let length = -1;
  let pos = offset + 1;
  if (info < 24) {
    length = info;
  } else if (info === 24) {
    length = byteAt(buffer, pos);
    pos += 1;
  } else if (info === 25) {
    length = readUInt16(buffer, pos, false);
    pos += 2;
  } else if (info === 26) {
    length = readUInt32(buffer, pos, false);
    pos += 4;
  } else {
    return '';
  }
  if (length <= 0 || length > 1000 || pos + length > buffer.length) return '';
  return cleanProducer(decodeText(buffer.subarray(pos, pos + length)).replace(/\u0000+$/g, ''));
}

/** 读 EXIF/TIFF 的 IFD0 Software（标签 0x0131）；解析不出返回空串。 */
function readExifSoftware(blob: Buffer): string {
  const tiff = startsWith(blob, EXIF_PREFIX) ? blob.subarray(EXIF_PREFIX.length) : blob;
  if (tiff.length < 8) return '';
  const order = tiff.toString('latin1', 0, 2);
  const littleEndian = order === 'II';
  if (!littleEndian && order !== 'MM') return '';
  if (readUInt16(tiff, 2, littleEndian) !== 42) return '';
  const ifdOffset = readUInt32(tiff, 4, littleEndian);
  if (ifdOffset < 8 || ifdOffset + 2 > tiff.length) return '';
  const count = readUInt16(tiff, ifdOffset, littleEndian);
  if (count <= 0) return '';
  let pos = ifdOffset + 2;
  const limit = Math.min(count, 512);
  for (let index = 0; index < limit; index += 1) {
    if (pos + 12 > tiff.length) break;
    const tag = readUInt16(tiff, pos, littleEndian);
    if (tag === 0x0131) {
      const type = readUInt16(tiff, pos + 2, littleEndian);
      const valueCount = readUInt32(tiff, pos + 4, littleEndian);
      if (type !== 2 || valueCount <= 0 || valueCount > 512) return '';
      const valueOffset = valueCount <= 4 ? pos + 8 : readUInt32(tiff, pos + 8, littleEndian);
      if (valueOffset < 0 || valueOffset + valueCount > tiff.length) return '';
      const value = decodeText(tiff.subarray(valueOffset, valueOffset + valueCount));
      return cleanProducer(value.replace(/\u0000[\s\S]*$/, ''));
    }
    pos += 12;
  }
  return '';
}

/** 已知生成式工具名（大小写不敏感）。Photoshop/相机厂商等编辑工具刻意不在列表内。 */
const GENERATIVE_TOOL_PATTERNS: readonly RegExp[] = [
  /midjourney/i,
  /dall[\s._·•\-]?e/i,
  /stable\s*diffusion/i,
  /comfyui/i,
  /automatic\s*1111/i,
  /fooocus/i,
  /firefly/i,
  /dreamina/i,
  /即梦/,
  /豆包/,
  /doubao/i,
  /文心一格/,
  /可灵/,
  /kling/i
];

function isGenerativeTool(software: string): boolean {
  return GENERATIVE_TOOL_PATTERNS.some((pattern) => pattern.test(software));
}

/** 统一清洗文本：去掉控制字符、压缩空白。 */
function cleanProducer(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/** 按 Unicode 码点截断 producer。 */
function truncateProducer(value: string): string {
  const cleaned = cleanProducer(value);
  if (!cleaned) return '';
  const characters = Array.from(cleaned);
  return characters.length > MAX_PRODUCER_LENGTH
    ? characters.slice(0, MAX_PRODUCER_LENGTH).join('')
    : cleaned;
}

/** 元数据文本按 UTF-8 解码（XMP/JSON 规范是 UTF-8；ASCII 标识符不受影响）。 */
function decodeText(buffer: Buffer): string {
  const limited =
    buffer.length > MAX_METADATA_TEXT_BYTES ? buffer.subarray(0, MAX_METADATA_TEXT_BYTES) : buffer;
  return limited.toString('utf8');
}

function startsWith(buffer: Buffer, prefix: Buffer): boolean {
  return buffer.length >= prefix.length && buffer.subarray(0, prefix.length).equals(prefix);
}

function byteAt(buffer: Buffer, index: number): number {
  if (index < 0 || index >= buffer.length) return -1;
  return buffer[index] ?? -1;
}

function readUInt16(buffer: Buffer, offset: number, littleEndian: boolean): number {
  if (offset < 0 || offset + 2 > buffer.length) return -1;
  return littleEndian ? buffer.readUInt16LE(offset) : buffer.readUInt16BE(offset);
}

function readUInt32(buffer: Buffer, offset: number, littleEndian: boolean): number {
  if (offset < 0 || offset + 4 > buffer.length) return -1;
  return littleEndian ? buffer.readUInt32LE(offset) : buffer.readUInt32BE(offset);
}
