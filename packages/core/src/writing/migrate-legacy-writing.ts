import { randomUUID } from 'node:crypto';
import {
  MANUSCRIPT_SCHEMA_VERSION,
  type InlineNode,
  type ManuscriptBlock,
  type ManuscriptFile,
  type ManuscriptMigrationIssue,
  type ParagraphBlock,
  type QuoteBlock
} from '@studianda/shared';
import { validateManuscript } from './manuscript-validate.js';

/**
 * 旧写作稿（writings.body 的 Markdown 子集）→ 语义稿件 v1。
 *
 * 这是迁移器，不是通用 Markdown 解析器。所有无法可靠结构化的内容都保留为普通文字，
 * 并在报告里带行号说明；原文另有逐字节备份。幂等性由调用方（文件已存在不再迁移）保证。
 */

export interface LegacyWritingRow {
  id: string;
  title: string;
  styleId: string;
  body: string;
  created: string;
  updated: string;
}

export interface LegacyMigrationOutput {
  manuscript: ManuscriptFile;
  issues: ManuscriptMigrationIssue[];
}

const LIST_ITEM = /^(\s*)([-*+]|\d+\.)\s+(.*)$/;

function nid(): string {
  return randomUUID();
}

function warn(
  issues: ManuscriptMigrationIssue[],
  code: string,
  line: number | undefined,
  snippet: string | undefined,
  message: string
): void {
  issues.push({
    code,
    message,
    ...(line !== undefined ? { line } : {}),
    ...(snippet !== undefined ? { snippet: snippet.slice(0, 160) } : {})
  });
}

function pushText(target: InlineNode[], text: string, marks?: string[]): void {
  if (!text) return;
  const normalizedMarks = marks
    ? [...new Set(marks)].sort((left, right) => {
        const order = ['strong', 'em', 'sup', 'sub', 'underline', 'strike'];
        return order.indexOf(left) - order.indexOf(right);
      })
    : [];
  const last = target[target.length - 1];
  if (last && last.type === 'text') {
    const lastMarks = last.marks ?? [];
    if (lastMarks.length === normalizedMarks.length && lastMarks.every((mark, index) => mark === normalizedMarks[index])) {
      last.text += text;
      return;
    }
  }
  target.push({
    type: 'text',
    text,
    ...(normalizedMarks.length > 0 ? { marks: normalizedMarks as never[] } : {})
  });
}

function pushCitation(target: InlineNode[], documentId: string): void {
  const last = target[target.length - 1];
  if (last && last.type === 'citationCluster') {
    last.items.push({ documentId });
    return;
  }
  target.push({ type: 'citationCluster', id: nid(), items: [{ documentId }] });
}

function findClosing(text: string, needle: string, from: number): number {
  return text.indexOf(needle, from);
}

/**
 * 解析有限的行内 Markdown：引用标记（转成语义引文簇）、粗体、斜体、行内代码、链接。
 * 不可识别 / 不闭合的标记按普通文字保留，不抛错。
 */
function parseInline(raw: string, marks: string[] = []): InlineNode[] {
  const out: InlineNode[] = [];
  let index = 0;
  let text = '';
  const flush = (): void => {
    if (text) {
      pushText(out, text, marks);
      text = '';
    }
  };
  while (index < raw.length) {
    const rest = raw.slice(index);
    const citation = /^\[\[(?:cite|doc):([A-Za-z0-9][A-Za-z0-9_-]*)\]\]/.exec(rest);
    if (citation) {
      flush();
      pushCitation(out, citation[1]!);
      index += citation[0].length;
      continue;
    }
    // 链接 / 图片先整体处理；链接里不再递归解析引文（脚注 / 引文在链接文字里不常见）。
    if (raw[index] === '[') {
      const close = raw.indexOf('](', index + 1);
      const end = close >= 0 ? raw.indexOf(')', close + 2) : -1;
      if (close > index + 1 && end > close + 2) {
        flush();
        const label = raw.slice(index + 1, close);
        const href = raw.slice(close + 2, end).trim();
        if (href) out.push({ type: 'link', href, text: label });
        else pushText(out, raw.slice(index, end + 1), marks);
        index = end + 1;
        continue;
      }
    }
    if (rest.startsWith('**') || rest.startsWith('__')) {
      const marker = rest.slice(0, 2);
      const close = findClosing(raw, marker, index + 2);
      if (close > index + 2) {
        flush();
        out.push(...parseInline(raw.slice(index + 2, close), [...marks, 'strong']));
        index = close + 2;
        continue;
      }
    }
    if (raw[index] === '*' || raw[index] === '_') {
      const marker = raw[index]!;
      const close = findClosing(raw, marker, index + 1);
      if (close > index + 1) {
        flush();
        out.push(...parseInline(raw.slice(index + 1, close), [...marks, 'em']));
        index = close + 1;
        continue;
      }
    }
    if (raw[index] === '`') {
      const close = raw.indexOf('`', index + 1);
      if (close > index + 1) {
        flush();
        pushText(out, raw.slice(index + 1, close), marks);
        index = close + 1;
        continue;
      }
    }
    text += raw[index]!;
    index += 1;
  }
  flush();
  return out;
}

function hasInlineSyntax(raw: string): boolean {
  return /\[\^[^\]]+\]/.test(raw) || /(^|[^$])\$\$?[^$]+\$\$?/.test(raw) || /<\/?[a-zA-Z][^>]*>/.test(raw);
}

function isHorizontalRule(line: string): boolean {
  return /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line);
}

function parseTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);
  return trimmed.split('|').map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  const cells = parseTableRow(line);
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell.trim()));
}

function isTableStart(lines: string[], index: number): boolean {
  const line = lines[index] ?? '';
  const next = lines[index + 1] ?? '';
  return line.includes('|') && isTableSeparator(next);
}

function isBlockStart(lines: string[], index: number): boolean {
  const line = lines[index] ?? '';
  return (
    /^\s{0,3}(#{1,6})\s+/.test(line) ||
    /^\s{0,3}```/.test(line) ||
    /^\s{0,3}>/.test(line) ||
    LIST_ITEM.test(line) ||
    isHorizontalRule(line) ||
    isTableStart(lines, index)
  );
}

function parseBlocks(
  lines: string[],
  lineOffset: number,
  issues: ManuscriptMigrationIssue[],
  allowHeading = true
): ManuscriptBlock[] {
  const blocks: ManuscriptBlock[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index]!;
    const lineNo = lineOffset + index;
    if (!line.trim()) {
      index += 1;
      continue;
    }
    if (/^\s{0,3}```/.test(line)) {
      const start = index;
      index += 1;
      while (index < lines.length && !/^\s{0,3}```/.test(lines[index]!)) index += 1;
      if (index < lines.length) index += 1;
      const raw = lines.slice(start, index).join('\n');
      warn(issues, 'code-block-preserved', lineNo + 1, line, '代码块未结构化，按原文保留为段落');
      blocks.push({ id: nid(), type: 'paragraph', content: [{ type: 'text', text: raw }] });
      continue;
    }
    const heading = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      const level = Math.min(6, Math.max(1, heading[1]!.length));
      if (!allowHeading) {
        blocks.push({ id: nid(), type: 'paragraph', content: parseInline(heading[2]!) });
      } else {
        blocks.push({ id: nid(), type: 'heading', level: level as 1 | 2 | 3 | 4 | 5 | 6, content: parseInline(heading[2]!) });
      }
      index += 1;
      continue;
    }
    if (isHorizontalRule(line)) {
      warn(issues, 'horizontal-rule-preserved', lineNo + 1, line, '分隔线未结构化，按原文保留为段落');
      blocks.push({ id: nid(), type: 'paragraph', content: [{ type: 'text', text: line }] });
      index += 1;
      continue;
    }
    if (/^\s{0,3}>/.test(line)) {
      const quoted: string[] = [];
      while (index < lines.length && /^\s{0,3}>/.test(lines[index]!)) {
        quoted.push(lines[index]!.replace(/^\s{0,3}>\s?/, ''));
        index += 1;
      }
      const nested = parseBlocks(quoted, lineNo, issues, false);
      const allowed = nested.filter(
        (block): block is ParagraphBlock | ManuscriptBlock & { type: 'list' } =>
          block.type === 'paragraph' || block.type === 'list'
      );
      const quote: QuoteBlock = { id: nid(), type: 'quote', blocks: allowed };
      blocks.push(quote);
      continue;
    }
    if (LIST_ITEM.test(line)) {
      const items: Array<{ id: string; content: InlineNode[] }> = [];
      const ordered = /^\s*\d+\.\s+/.test(line);
      let sawIndent = false;
      let firstIndent: number | null = null;
      while (index < lines.length) {
        const match = LIST_ITEM.exec(lines[index]!);
        if (!match) break;
        const itemOrdered = /^\d+\.$/.test(match[2]!);
        // 同一列表不混排有序 / 无序条目；遇到另一种标记就留给下一轮。
        if (itemOrdered !== ordered) break;
        const indent = match[1]!.replace(/\t/g, '    ').length;
        if (firstIndent === null) firstIndent = indent;
        else if (indent !== firstIndent) sawIndent = true;
        items.push({ id: nid(), content: parseInline(match[3]!) });
        index += 1;
      }
      if (sawIndent) {
        warn(issues, 'nested-list-flattened', lineNo + 1, line, '嵌套列表的缩进层级未保留，按同一级列表保存');
      }
      blocks.push({ id: nid(), type: 'list', ordered, items });
      continue;
    }
    if (isTableStart(lines, index)) {
      const header = parseTableRow(line);
      index += 2;
      const rawRows: string[][] = [header];
      while (index < lines.length && lines[index]!.includes('|') && lines[index]!.trim()) {
        rawRows.push(parseTableRow(lines[index]!));
        index += 1;
      }
      const columns = Math.max(...rawRows.map((row) => row.length));
      const rows = rawRows.map((rawRow) => ({
        id: nid(),
        cells: Array.from({ length: columns }, (_unused, cellIndex) => ({
          id: nid(),
          content: parseInline(rawRow[cellIndex] ?? '')
        }))
      }));
      blocks.push({ id: nid(), type: 'table', headerRows: 1, rows });
      continue;
    }
    if (/^\s*!\[[^\]]*\]\([^)]+\)\s*$/.test(line)) {
      warn(
        issues,
        'image-preserved-as-text',
        lineNo + 1,
        line,
        '旧稿图片尚未迁移为稿件资源，已按原文保留为段落；可在新编辑器中重新插入'
      );
      blocks.push({ id: nid(), type: 'paragraph', content: [{ type: 'text', text: line.trim() }] });
      index += 1;
      continue;
    }

    // 普通段落：直到空行或下一个块的起点。
    const paragraphLines: string[] = [];
    let paragraphStart = index;
    while (index < lines.length && lines[index]!.trim()) {
      if (index > paragraphStart && isBlockStart(lines, index)) break;
      paragraphLines.push(lines[index]!);
      index += 1;
    }
    if (paragraphLines.length === 0) {
      // 防御性推进，避免任何未识别情况导致死循环。
      paragraphLines.push(lines[index] ?? '');
      index += 1;
    }
    const raw = paragraphLines.join('\n');
    if (paragraphLines.some((entry) => /^\s*!\[[^\]]*\]\([^)]+\)\s*$/.test(entry))) {
      warn(issues, 'image-preserved-as-text', paragraphStart + lineOffset + 1, raw, '旧稿图片尚未迁移为稿件资源，已按原文保留');
    }
    if (hasInlineSyntax(raw)) {
      warn(issues, 'unsupported-syntax-preserved', paragraphStart + lineOffset + 1, raw, '脚注 / 公式 / HTML 等语法未结构化，按原文保留');
    }
    blocks.push({ id: nid(), type: 'paragraph', content: parseInline(raw) });
  }
  return blocks;
}

export function migrateLegacyWriting(row: LegacyWritingRow): LegacyMigrationOutput {
  const issues: ManuscriptMigrationIssue[] = [];
  const source = (row.body ?? '').replace(/\r\n?/g, '\n');
  const blocks = parseBlocks(source.split('\n'), 0, issues);
  const createdAt = row.created || new Date().toISOString();
  const updatedAt = row.updated || createdAt;
  const manuscript: ManuscriptFile = {
    schemaVersion: MANUSCRIPT_SCHEMA_VERSION,
    id: row.id,
    revision: 1,
    createdAt,
    updatedAt,
    meta: {
      title: (row.title ?? '').trim() || '未命名稿件',
      language: 'zh-CN',
      authors: [],
      affiliations: [],
      abstracts: [],
      keywords: []
    },
    settings: {
      citation: {
        styleId: row.styleId || '',
        locale: 'auto',
        useJournalAbbreviations: false
      },
      typeset: { templateId: null }
    },
    body:
      blocks.length > 0
        ? blocks
        : [{ id: nid(), type: 'paragraph', content: [] }],
    notes: {},
    assets: [],
    aiStatement: null,
    migratedFrom: {
      legacy: 'writings.body/v0',
      legacyUpdatedAt: updatedAt,
      backupFile: 'legacy-backup.md',
      warnings: issues
    }
  };
  validateManuscript(manuscript);
  return { manuscript, issues };
}
