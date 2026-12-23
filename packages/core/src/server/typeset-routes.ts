import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, isAbsolute, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { unzipSync } from 'fflate';
import type { FastifyInstance } from 'fastify';
import type { TypesetPreset, WordAddinTypesetSettings } from '@studianda/shared';
import { API_PREFIX } from '@studianda/shared';
import type { Store } from '../store.js';
import { badRequest, notFound } from './http.js';
import { parseTypesetSettings } from './word-addin-routes.js';

/**
 * 排版设置面板的服务端支持：
 * - `/typeset/presets`：保存/列出/删除排版预设（存在数据目录的 typeset-presets.json）。
 * - `/typeset/inspect`：读取一份「格式说明」(.docx/.txt) 并做半自动键值预填，
 *   返回识别到的参数与命中提示，面板只预填识别出的字段，其余由用户补。
 *
 * 说明文档的解析是「尽力而为」：不追求覆盖所有写法，解析不到的字段不返回。
 */

const PRESETS_FILE = 'typeset-presets.json';
const MAX_PRESETS = 50;
const INSTRUCTIONS_MAX_TEXT = 200_000;

interface PresetsFile {
  presets: TypesetPreset[];
}

function presetsPath(dataDir: string): string {
  return resolve(dataDir, PRESETS_FILE);
}

function readPresets(dataDir: string): TypesetPreset[] {
  try {
    const raw = JSON.parse(readFileSync(presetsPath(dataDir), 'utf8')) as Partial<PresetsFile>;
    if (!Array.isArray(raw.presets)) return [];
    return raw.presets.filter(
      (entry): entry is TypesetPreset =>
        !!entry &&
        typeof entry.id === 'string' &&
        typeof entry.name === 'string' &&
        typeof entry.updatedAt === 'string' &&
        !!entry.settings
    );
  } catch {
    return [];
  }
}

function writePresets(dataDir: string, presets: TypesetPreset[]): void {
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(presetsPath(dataDir), JSON.stringify({ presets }, null, 2) + '\n', 'utf8');
}

const FONT_SIZE_ALIASES: Record<string, number> = {
  一号: 26,
  小一: 24,
  二号: 22,
  小二: 18,
  三号: 16,
  小三: 15,
  四号: 14,
  小四: 12,
  五号: 10.5,
  小五: 9,
  六号: 7.5,
  小六: 6.5,
  七号: 5.5,
  小七: 5
};

const CM_TO_TWIPS = 567;

function parseSizePt(raw: string): number | undefined {
  const alias = FONT_SIZE_ALIASES[raw.trim()];
  if (alias) return alias;
  const number = Number(raw.replace(/(pt|磅)/gi, '').trim());
  return Number.isFinite(number) && number > 0 ? number : undefined;
}

function parseMarginValue(raw: string, unit: string): number | undefined {
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return undefined;
  const cm = /mm|毫米/i.test(unit) ? value / 10 : value;
  if (cm < 0.5 || cm > 20) return undefined;
  return Math.round(cm * CM_TO_TWIPS);
}

export interface ParsedInstructions {
  settings: Partial<WordAddinTypesetSettings>;
  hints: string[];
}

/** 从说明文字里识别常见排版键值（纯函数，便于单测）。 */
export function parseTypesetInstructions(text: string): ParsedInstructions {
  const settings: Partial<WordAddinTypesetSettings> = {};
  const hints: string[] = [];
  const normalized = text.replace(/\s+/g, ' ');

  const pushHint = (raw: string): void => {
    const trimmed = raw.trim().replace(/\s+/g, ' ').slice(0, 80);
    if (trimmed && !hints.includes(trimmed)) hints.push(trimmed);
  };

  // 页边距：上/下/左/右/上下/左右 + 边距 + 数值 + 单位（默认 cm）。
  const marginRe = /(上下|左右|上|下|左|右)\s*(?:边距)?[^\d]{0,10}?([0-9]+(?:\.[0-9]+)?)\s*(cm|厘米|mm|毫米)?/g;
  for (const match of normalized.matchAll(marginRe)) {
    const side = match[1];
    const twips = parseMarginValue(match[2] ?? '', match[3] ?? 'cm');
    if (!twips) continue;
    if (side === '上' || side === '上下') settings.topMarginTw = twips;
    if (side === '下' || side === '上下') settings.bottomMarginTw = twips;
    if (side === '左' || side === '左右') settings.leftMarginTw = twips;
    if (side === '右' || side === '左右') settings.rightMarginTw = twips;
    pushHint(match[0]);
  }

  const sizePattern = '(小[一二三四五六七]号?|[一二三四五六七]号|[0-9]+(?:\\.[0-9]+)?\\s*(?:pt|磅))';
  const bodyRe = new RegExp(`正文[^。；;\\n]{0,24}?${sizePattern}`, 'i');
  const bodyMatch = normalized.match(bodyRe);
  if (bodyMatch) {
    const pt = parseSizePt(bodyMatch[1] ?? '');
    if (pt) {
      settings.bodySizeHalfPts = Math.round(pt * 2);
      pushHint(bodyMatch[0]);
    }
  }

  const headingMatches: Array<[RegExp, 'heading1HalfPts' | 'heading2HalfPts' | 'heading3HalfPts']> = [
    [new RegExp(`(一级标题|标题\\s*1|1\\s*级标题)[^。；;\\n]{0,24}?${sizePattern}`, 'i'), 'heading1HalfPts'],
    [new RegExp(`(二级标题|标题\\s*2|2\\s*级标题)[^。；;\\n]{0,24}?${sizePattern}`, 'i'), 'heading2HalfPts'],
    [new RegExp(`(三级标题|标题\\s*3|3\\s*级标题)[^。；;\\n]{0,24}?${sizePattern}`, 'i'), 'heading3HalfPts']
  ];
  for (const [re, key] of headingMatches) {
    const match = normalized.match(re);
    if (!match) continue;
    const pt = parseSizePt(match[2] ?? '');
    if (!pt) continue;
    settings[key] = Math.round(pt * 2);
    pushHint(match[0]);
  }

  const bibRe = new RegExp(`参考文献[^。；;\\n]{0,24}?${sizePattern}`, 'i');
  const bibMatch = normalized.match(bibRe);
  if (bibMatch) {
    const pt = parseSizePt(bibMatch[1] ?? '');
    if (pt) {
      settings.bibliographyHalfPts = Math.round(pt * 2);
      pushHint(bibMatch[0]);
    }
  }

  const spacingMatch = normalized.match(/(单|双|两|三|[0-9]+(?:\.[0-9]+)?)\s*倍行距/);
  if (spacingMatch) {
    const raw = spacingMatch[1];
    const multiple =
      raw === '单' ? 1 : raw === '双' || raw === '两' ? 2 : raw === '三' ? 3 : Number(raw);
    if (Number.isFinite(multiple)) {
      settings.bodyLineRule = multiple <= 1.25 ? 0 : multiple <= 1.75 ? 1 : 2;
      pushHint(spacingMatch[0]);
    }
  }

  const indentMatch = normalized.match(/首行缩进\s*([0-9]+)\s*字符/);
  if (indentMatch) {
    const chars = Number(indentMatch[1]);
    if (Number.isInteger(chars) && chars >= 0 && chars <= 4) {
      settings.bodyIndentChars = chars;
      pushHint(indentMatch[0]);
    }
  }

  return { settings, hints };
}

/** 把 .docx 解压成纯文本（尽力而为：段落换行，表格/文本都覆盖）。 */
export function docxToText(filePath: string): string {
  const zip = unzipSync(new Uint8Array(readFileSync(filePath)));
  const entry = zip['word/document.xml'];
  if (!entry) throw new Error('不是有效的 .docx（缺少 word/document.xml）');
  const xml = new TextDecoder('utf-8').decode(entry);
  return xml
    .replace(/<w:tab\/>/g, ' ')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<w:br\/>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function readInstructionsText(filePath: string): string {
  const ext = extname(filePath).toLowerCase();
  if (ext === '.docx') return docxToText(filePath);
  if (ext === '.txt' || ext === '.md') return readFileSync(filePath, 'utf8').slice(0, INSTRUCTIONS_MAX_TEXT);
  if (ext === '.doc') throw new Error('旧版 .doc 说明暂不支持，请另存为 .docx 或手动填写');
  if (ext === '.pdf') throw new Error('PDF 说明暂不支持自动识别，请手动填写或提供 Word 版说明');
  // 无扩展名或其它文本文件：按文本读一次，失败则报错。
  return readFileSync(filePath, 'utf8').slice(0, INSTRUCTIONS_MAX_TEXT);
}

export function registerTypesetRoutes(app: FastifyInstance, context: { store: Store }): void {
  const dataDir = context.store.dataDir;

  app.get(`${API_PREFIX}/typeset/presets`, async () => ({ presets: readPresets(dataDir) }));

  app.post(`${API_PREFIX}/typeset/presets`, async (request, reply) => {
    const body = (request.body ?? {}) as { name?: unknown; settings?: unknown };
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 60) : '';
    if (!name) return badRequest(reply, '预设名称不能为空');
    const settings = parseTypesetSettings(body.settings);
    if (!settings) return badRequest(reply, '预设参数不合法');
    const presets = readPresets(dataDir);
    const existing = presets.find((entry) => entry.name === name);
    const saved: TypesetPreset = {
      id: existing?.id ?? randomUUID(),
      name,
      settings,
      updatedAt: new Date().toISOString()
    };
    const next = existing ? presets.map((entry) => (entry.id === saved.id ? saved : entry)) : [...presets, saved].slice(-MAX_PRESETS);
    writePresets(dataDir, next);
    return saved;
  });

  app.delete(`${API_PREFIX}/typeset/presets/:id`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const presets = readPresets(dataDir);
    if (!presets.some((entry) => entry.id === id)) return notFound(reply, '预设不存在');
    writePresets(
      dataDir,
      presets.filter((entry) => entry.id !== id)
    );
    return { ok: true };
  });

  app.post(`${API_PREFIX}/typeset/inspect`, async (request, reply) => {
    const body = (request.body ?? {}) as { path?: unknown };
    if (typeof body.path !== 'string' || !body.path.trim()) {
      return badRequest(reply, '需要说明文档路径');
    }
    const filePath = isAbsolute(body.path.trim()) ? body.path.trim() : resolve(process.cwd(), body.path.trim());
    let text: string;
    try {
      text = readInstructionsText(filePath);
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '无法读取说明文档');
    }
    const parsed = parseTypesetInstructions(text);
    if (parsed.hints.length === 0) {
      return { settings: {}, hints: [], text: text.slice(0, 1200) };
    }
    return { ...parsed, text: text.slice(0, 1200) };
  });
}
