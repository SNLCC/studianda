import { readFileSync } from 'node:fs';
import path from 'node:path';
import { unzipSync } from 'fflate';

/**
 * 从排版模板原件（.docx / .dotx）里读出页眉页脚文字与奇偶页 / 首页设置。
 *
 * 导出 DOCX 时，TypesetProfile 只保留标量排版参数（页面设置 / 样式 / 首节页眉文字），
 * 模板原件里真正生效的页眉页脚部件（尤其是多节模板正文节的页眉、偶数页 / 首页变体）
 * 不会被带过去。这里直接解析模板 zip：
 * - 读取 `word/document.xml` 与 `word/_rels/document.xml.rels`（`word/settings.xml` 只用于判断 evenAndOddHeaders）；
 * - 取**最后一个 sectPr**（正文节）的 `headerReference` / `footerReference`（default | even | first）
 *   与 `<w:titlePg/>`；
 * - 解析对应 `word/header*.xml` / `word/footer*.xml` 的文字：
 *   `<w:t>` 拼接、`<w:tab/>` → 空格、单个段落一行、`PAGE` 域写成 `X`（与导出层的页码占位一致）；
 * - 忽略图片 / 形状等非文字内容，只取文字。
 *
 * 多节说明：只复制正文节（最后一节）的页眉页脚文字，`sectionCount` 用来在预检里告诉用户
 * 「模板原件有 N 节、只复制了页眉页脚文字」。节的数量与逐节位置仍按稿件重建。
 *
 * 容错：zip 读不出、缺 `word/document.xml`、没有 sectPr 等一律返回 `null`，
 * 调用方按「模板没有页眉页脚」处理；任何异常都不抛给用户。
 */
export interface TemplateHeaderFooterInfo {
  /** 默认页眉 / 页脚纯文本（多个段落用换行连接；TAB 用空格；PAGE 域写成 X）。 */
  header?: string;
  footer?: string;
  evenHeader?: string;
  evenFooter?: string;
  firstHeader?: string;
  firstFooter?: string;
  differentOddEven: boolean;
  differentFirst: boolean;
  /** 模板 document.xml 里的 sectPr 数量，用于提示「模板有 N 节、只复制了页眉页脚」。 */
  sectionCount: number;
}

type HeaderFooterKind = 'header' | 'footer';
type HeaderFooterVariant = 'default' | 'even' | 'first';

/** 页眉页脚文字的安全上限：模板异常（超长垃圾）时不把整篇文档塞进页眉。 */
const MAX_HEADER_FOOTER_TEXT = 2000;

/**
 * 单个段落里要识别的 OOXML 片段（按出现顺序）：
 * - `w:fldSimple`（含 PAGE 等简单域）；
 * - `w:fldChar` 的 begin / separate / end（复合域）；
 * - `w:instrText`（域指令，PAGE 转成 X）；
 * - `w:t`（正文文字）、`w:tab` / `w:br` / `w:cr`（空白）。
 * 其余标签（图片、形状、表格属性等）直接忽略。
 */
const INLINE_TOKEN_RE = new RegExp(
  [
    '<w:fldSimple\\b[^>]*\\/>',
    '<w:fldSimple\\b[^>]*>[\\s\\S]*?<\\/w:fldSimple>',
    '<w:fldChar\\b[^>]*?\\/?>',
    '<w:instrText\\b[^>]*>([\\s\\S]*?)<\\/w:instrText>',
    '<w:t\\b[^>]*>([\\s\\S]*?)<\\/w:t>',
    '<w:t\\b[^>]*\\/>',
    '<w:tab\\b[^>]*?\\/>',
    '<w:br\\b[^>]*?\\/>',
    '<w:cr\\b[^>]*?\\/>'
  ].join('|'),
  'gi'
);

function codePointText(value: number): string {
  try {
    if (!Number.isFinite(value) || value < 0 || value > 0x10ffff) return '';
    return String.fromCodePoint(value);
  } catch {
    return '';
  }
}

function decodeXml(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) => codePointText(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_match, decimal: string) => codePointText(Number(decimal)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    // &amp; 最后解，避免「&amp;lt;」被二次解码成「<」。
    .replace(/&amp;/g, '&');
}

function attr(tag: string, name: string): string | undefined {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = tag.match(new RegExp(`(?:^|\\s)${escaped}="([^"]*)"`));
  return match ? decodeXml(match[1] ?? '') : undefined;
}

/**
 * 关系 Target → zip 内路径。
 *
 * Word 的 `document.xml.rels` 里 Target 通常是相对 `word/` 的 `header1.xml`，
 * 但也见过 `word/header1.xml` 或 `/word/header1.xml`；外部链接（http…）直接忽略。
 */
function partKeyOf(target: string | undefined): string | undefined {
  const raw = target?.trim().replace(/\\/g, '/');
  if (!raw) return undefined;
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return undefined;
  const withoutLeading = raw.replace(/^\/+/, '');
  if (!withoutLeading) return undefined;
  const joined = withoutLeading.startsWith('word/') ? withoutLeading : `word/${withoutLeading}`;
  const normalized = path.posix.normalize(joined);
  return normalized.startsWith('..') ? undefined : normalized;
}

function readRelationships(zip: Record<string, Uint8Array>): Map<string, string> {
  const map = new Map<string, string>();
  const data = zip['word/_rels/document.xml.rels'];
  if (!data) return map;
  const xml = new TextDecoder('utf-8').decode(data);
  for (const tag of xml.match(/<Relationship\b[^>]*>/g) ?? []) {
    const mode = attr(tag, 'TargetMode');
    if (mode && mode.toLowerCase() === 'external') continue;
    const id = attr(tag, 'Id');
    const target = partKeyOf(attr(tag, 'Target'));
    if (id && target) map.set(id, target);
  }
  return map;
}

interface OpenField {
  instruction: string;
  separated: boolean;
  page: boolean;
  emitted: boolean;
}

function isPageField(instruction: string): boolean {
  // \bPAGE\b 不会误中 NUMPAGES（P 前面是 N，词边界不成立）。
  return /\bPAGE\b/i.test(instruction);
}

/**
 * 一个段落的纯文字：
 * - 普通文字按顺序拼接；
 * - `<w:tab/>` / `<w:br/>` / `<w:cr/>` 当作空格；
 * - `PAGE` 域输出一个 `X`（导出层再把 X 换成真正的 PAGE 域），域结果里的缓存页码（如 1）不重复输出；
 * - 非 PAGE 复合域输出 separate 之后的域结果文字。
 */
function paragraphText(paragraphXml: string): string {
  let output = '';
  const fields: OpenField[] = [];
  const append = (text: string): void => {
    if (!text) return;
    const top = fields[fields.length - 1];
    if (top) {
      // 域指令区不输出文字；PAGE 域结果统一由 X 表示。
      if (!top.separated || top.page) return;
    }
    output += text;
  };

  for (const match of paragraphXml.matchAll(INLINE_TOKEN_RE)) {
    const whole = match[0] ?? '';
    if (/^<w:fldSimple\b/i.test(whole)) {
      const instruction = attr(whole.slice(0, whole.indexOf('>') + 1), 'w:instr') ?? '';
      if (isPageField(instruction)) {
        append('X');
      } else {
        const inner = /^<w:fldSimple\b[^>]*>([\s\S]*)<\/w:fldSimple>$/i.exec(whole);
        if (inner) append(paragraphText(inner[1] ?? ''));
      }
      continue;
    }
    if (/^<w:fldChar\b/i.test(whole)) {
      const type = (attr(whole, 'w:fldCharType') ?? '').toLowerCase();
      if (type === 'begin') {
        fields.push({ instruction: '', separated: false, page: false, emitted: false });
      } else if (type === 'separate') {
        const top = fields[fields.length - 1];
        if (top) {
          top.separated = true;
          top.page = isPageField(top.instruction);
          if (top.page) {
            top.emitted = true;
            output += 'X';
          }
        }
      } else if (type === 'end') {
        const top = fields.pop();
        // 没有 separate 的域（少见）也在结束时输出占位。
        if (top && top.page && !top.emitted) {
          top.emitted = true;
          output += 'X';
        }
      }
      continue;
    }
    if (/^<w:instrText\b/i.test(whole)) {
      const instruction = decodeXml(match[1] ?? '');
      const top = fields[fields.length - 1];
      if (top) {
        top.instruction += instruction;
        if (isPageField(top.instruction)) top.page = true;
      } else if (isPageField(instruction)) {
        // 游离的 PAGE 域指令（没有 begin/end 配对）：按域输出 X。
        output += 'X';
      }
      continue;
    }
    if (/^<w:t\b/i.test(whole)) {
      const raw = match[2];
      if (raw !== undefined) append(decodeXml(raw));
      continue;
    }
    // tab / br / cr 统一当空格；其余标签不产生文字。
    if (/^<w:(tab|br|cr)\b/i.test(whole)) append(' ');
  }
  // 异常 / 截断的 XML 里可能留下未闭合的 PAGE 域：补一个 X。
  for (let index = fields.length - 1; index >= 0; index -= 1) {
    const field = fields[index]!;
    if (field.page && !field.emitted) {
      field.emitted = true;
      output += 'X';
    }
  }
  return output.replace(/[ \t\u00a0]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/** 页眉 / 页脚部件 → 纯文本：每个 `<w:p>` 一行，空段落忽略。 */
function textOfPart(partXml: string): string | undefined {
  const paragraphs: string[] = [];
  for (const match of partXml.matchAll(/<w:p\b[^>]*>([\s\S]*?)<\/w:p>/gi)) {
    const text = paragraphText(match[1] ?? '');
    if (text) paragraphs.push(text);
  }
  if (paragraphs.length === 0) {
    // 极端的部件没有 w:p：去掉部件根标签后仍有文字时兜底取一次。
    const fallback = paragraphText(partXml.replace(/<\/?w:(?:hdr|ftr)\b[^>]*>/gi, ''));
    if (fallback) paragraphs.push(fallback);
  }
  if (paragraphs.length === 0) return undefined;
  return paragraphs.join('\n').slice(0, MAX_HEADER_FOOTER_TEXT);
}

function readSettingsEvenAndOdd(zip: Record<string, Uint8Array>): boolean {
  const data = zip['word/settings.xml'];
  if (!data) return false;
  return /<w:evenAndOddHeaders\b/i.test(new TextDecoder('utf-8').decode(data));
}

/**
 * 读取模板原件的页眉页脚信息；模板不可读 / 没有分节信息时返回 null。
 *
 * 只读一次：所有节属性都从同一份 `document.xml` 解析，页眉页脚部件按关系缓存；
 * 调用方（docx-export 的 resolveTemplate）把它挂在模板解析结果上复用。
 */
export function readTemplateHeaderFooter(filePath: string): TemplateHeaderFooterInfo | null {
  try {
    const zip = unzipSync(readFileSync(filePath)) as Record<string, Uint8Array>;
    const documentData = zip['word/document.xml'];
    if (!documentData) return null;
    const documentXml = new TextDecoder('utf-8').decode(documentData);
    if (!/<w:document\b/i.test(documentXml)) return null;

    const sectionCount = (documentXml.match(/<w:sectPr\b/gi) ?? []).length;
    if (sectionCount === 0) return null;
    const sectPrBlocks = [...documentXml.matchAll(/<w:sectPr\b[^>]*>[\s\S]*?<\/w:sectPr>/gi)].map(
      (match) => match[0]
    );
    if (sectPrBlocks.length === 0) return null;
    // 正文节是最后一个 sectPr（多节模板的封面 / 目录节在前）。
    const bodySectPr = sectPrBlocks[sectPrBlocks.length - 1]!;

    const relationships = readRelationships(zip);
    const textCache = new Map<string, string | undefined>();
    const partTextOf = (target: string | undefined): string | undefined => {
      if (!target) return undefined;
      if (textCache.has(target)) return textCache.get(target);
      const data = zip[target];
      const text = data ? textOfPart(new TextDecoder('utf-8').decode(data)) : undefined;
      textCache.set(target, text);
      return text;
    };

    const info: TemplateHeaderFooterInfo = {
      differentOddEven: false,
      differentFirst: false,
      sectionCount
    };
    for (const tag of bodySectPr.match(/<w:(?:header|footer)Reference\b[^>]*?\/?>/gi) ?? []) {
      const kindMatch = /^<w:(header|footer)Reference\b/i.exec(tag);
      if (!kindMatch) continue;
      const kind = kindMatch[1]!.toLowerCase() as HeaderFooterKind;
      const rawType = (attr(tag, 'w:type') ?? 'default').toLowerCase();
      const variant: HeaderFooterVariant =
        rawType === 'even' ? 'even' : rawType === 'first' ? 'first' : 'default';
      const relId = attr(tag, 'r:id');
      const text = partTextOf(relId ? relationships.get(relId) : undefined);
      if (!text) continue;
      if (kind === 'header') {
        if (variant === 'default' && info.header === undefined) info.header = text;
        else if (variant === 'even' && info.evenHeader === undefined) info.evenHeader = text;
        else if (variant === 'first' && info.firstHeader === undefined) info.firstHeader = text;
      } else {
        if (variant === 'default' && info.footer === undefined) info.footer = text;
        else if (variant === 'even' && info.evenFooter === undefined) info.evenFooter = text;
        else if (variant === 'first' && info.firstFooter === undefined) info.firstFooter = text;
      }
    }

    // 奇偶页不同：settings.xml 的开关或模板真的给了 even 页眉页脚文字。
    // 首页不同：正文节有 titlePg，或模板给了 first 页眉页脚文字。
    info.differentOddEven =
      readSettingsEvenAndOdd(zip) || info.evenHeader !== undefined || info.evenFooter !== undefined;
    info.differentFirst =
      /<w:titlePg\b/i.test(bodySectPr) || info.firstHeader !== undefined || info.firstFooter !== undefined;
    return info;
  } catch {
    // 模板损坏 / 不是 zip / 压缩包条目读不出：按「没有页眉页脚」处理。
    return null;
  }
}
