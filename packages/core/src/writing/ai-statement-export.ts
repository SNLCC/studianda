import { randomUUID } from 'node:crypto';
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { WritingAiStatementExportResult } from '@studianda/shared';
import { buildDocx } from '../server/docx-writer.js';
import { previewAiStatement } from './ai-ledger.js';

function safeTitle(value: string): string {
  return value.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').trim().replace(/\s+/g, ' ').slice(0, 70) || '未命名稿件';
}

/**
 * AI 使用声明是随稿附送的独立文档，不插入论文正文。
 * 无模板时只写 Word 默认样式，不预设字体 / 字号。
 */
export function exportAiStatementDocx(
  dataDir: string,
  writingId: string,
  title: string,
  appVersion?: string
): WritingAiStatementExportResult {
  const generated = previewAiStatement(dataDir, writingId, appVersion);
  const bytes = buildDocx({
    styles: [{ styleId: 'Normal', name: 'Normal', defaultParagraph: true }],
    paragraphs: [
      { styleId: 'Normal', runs: [{ text: generated.title, bold: true }] },
      ...generated.paragraphs.map((paragraph) => ({ styleId: 'Normal' as const, runs: [{ text: paragraph }] }))
    ],
    title: generated.title,
    omitDefaultRunFormatting: true
  });
  const exportDir = path.join(dataDir, 'exports');
  mkdirSync(exportDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const outputPath = path.join(exportDir, `${safeTitle(title)}-AI使用声明-${stamp}.docx`);
  const temporary = `${outputPath}.tmp-${process.pid}-${randomUUID()}`;
  try {
    writeFileSync(temporary, bytes);
    renameSync(temporary, outputPath);
  } catch (error) {
    try {
      rmSync(temporary, { force: true });
    } catch {
      // ignore cleanup failure
    }
    throw new Error(`写入 AI 使用声明失败：${error instanceof Error ? error.message : '未知错误'}`);
  }
  return { outputPath, byteLength: bytes.byteLength, generated };
}
