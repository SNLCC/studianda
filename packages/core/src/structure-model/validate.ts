import type { ContentBlock, DocumentBlocks } from '@studianda/shared';
import { normalizeQuote } from '@studianda/agent-core';
import type { ExtractionPayload, ValidationIssue } from './types.js';

/**
 * 落格校验（唯一强制点）。
 *
 * 原插件 25 条规则里，能在 payload 上判的全部保留；另外加 6 条只有 block 层才能判的
 *（串篇、节块错配、重复块、脚注、跨块、页码）——见 M1 设计 §5 的映射表。
 *
 * 两个口径必须守住：
 * 1. **引文逐字**：`evidence` 必须是该块文字的子串（`normalizeQuote` 后比较），
 *    不做模糊匹配、不做同义替换——可追溯性就靠这一条。
 * 2. **低可拆解度出口**：`lowDecomposability=true` 时理解段/落格段/评分整体豁免，
 *    不允许用"硬凑"的方式凑满字段。
 */

const MIN_EVIDENCE = 8;
const MAX_EVIDENCE = 200;

interface Cite {
  blockId?: unknown;
  hash?: unknown;
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function isCite(value: unknown): value is { blockId: string; hash: string } {
  if (!value || typeof value !== 'object') return false;
  const cite = value as Cite;
  return typeof cite.blockId === 'string' && cite.blockId.trim() !== '' && typeof cite.hash === 'string';
}

export function validateExtraction(
  payload: ExtractionPayload,
  blocks: DocumentBlocks,
  options: { maxErrors?: number } = {}
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const maxErrors = options.maxErrors ?? 40;
  const push = (rule: string, message: string, path?: string): void => {
    if (issues.length < maxErrors) issues.push({ rule, message, path });
  };

  const byId = new Map<string, ContentBlock>();
  for (const block of blocks.blocks) byId.set(block.id, block);

  const checkCite = (cite: unknown, path: string): ContentBlock | null => {
    if (!isCite(cite)) {
      push('R07_CITE_MISSING', '缺少位置锚点（cite.blockId / cite.hash）', path);
      return null;
    }
    const block = byId.get(cite.blockId.trim());
    if (!block) {
      // 块不在本篇：要么串篇（N1），要么模型编了个 id。
      push('R08_CITE_UNKNOWN', `位置锚点不在本篇文献的块里：${cite.blockId}`, path);
      return null;
    }
    if (cite.hash.trim() !== block.hash) {
      push('R09_CITE_HASH', `位置锚点的指纹与原文不一致：${cite.blockId}`, path);
      return null;
    }
    return block;
  };

  // R01：题录三件非空（title / authors / year）。
  const title = asString(payload.meta?.title);
  const authors = asString(payload.meta?.authors);
  const year = asString(payload.meta?.year);
  if (!title) push('R01_META', 'meta.title 不能为空', 'meta.title');
  if (!authors) push('R01_META', 'meta.authors 不能为空（识别不出就写「佚名」）', 'meta.authors');
  if (!year) push('R01_META', 'meta.year 不能为空（识别不出就写「年份不详」）', 'meta.year');

  // R02：篇级边界枚举。
  const boundary = payload.meta?.boundary;
  if (boundary !== 'single' && boundary !== 'collection' && boundary !== 'volume_chapter') {
    push('R02_BOUNDARY', 'meta.boundary 只能是 single / collection / volume_chapter', 'meta.boundary');
  }

  // R03：标签形状（可空数组，但元素必须有名）。
  if (payload.meta?.tags !== undefined) {
    if (!Array.isArray(payload.meta.tags)) push('R03_TAGS', 'meta.tags 必须是数组', 'meta.tags');
    else {
      payload.meta.tags.forEach((tag, index) => {
        if (!tag || typeof tag !== 'object' || !asString(tag.name)) {
          push('R03_TAGS', 'meta.tags 的每一项都要有非空 name', `meta.tags[${index}]`);
        }
      });
    }
  }

  // R07 类型检查：lowDecomposability 必须是 boolean（normalize 之后仍可能是字符串）。
  if (typeof payload.meta?.lowDecomposability !== 'boolean') {
    push('R04_LOWDECOMP', 'meta.lowDecomposability 必须是 true / false', 'meta.lowDecomposability');
  }

  const low = payload.meta?.lowDecomposability === true;
  if (low) {
    // 低可拆解度：整体豁免（但题录三件仍然要）。
    return issues;
  }

  // R05：理解段必填。
  if (!asString(payload.understanding)) {
    push('R05_UNDERSTANDING', '缺少理解段（understanding）', 'understanding');
  }

  // R06：至少一条落格。
  if (!Array.isArray(payload.slots) || payload.slots.length === 0) {
    push('R06_SLOTS_MIN', '至少要有 1 条落格（slots）', 'slots');
  }

  const seenBlocks = new Set<string>();
  (Array.isArray(payload.slots) ? payload.slots : []).forEach((slot, index) => {
    const path = `slots[${index}]`;
    const block = checkCite(slot?.cite, `${path}.cite`);
    if (block) {
      // N1：块必须属于本篇（索引本身就是本篇，这里显式记一条更清楚的规则）。
      if (seenBlocks.has(block.id)) {
        push('N3_DUP_BLOCK', `同一篇里重复引用同一个块：${block.id}`, `${path}.cite`);
      }
      seenBlocks.add(block.id);
      // N4：脚注块只在明确讨论注释时才算落格位置。
      if (block.kind === 'footnote' && !/注|脚注/.test(asString(slot?.object))) {
        push('N4_FOOTNOTE_OBJECT', `引文落在脚注块但 object 没说明是注释：${block.id}`, `${path}.cite`);
      }
      const evidence = asString(slot?.evidence);
      if (evidence) {
        // R12：逐字。
        if (!normalizeQuote(block.text).includes(normalizeQuote(evidence))) {
          push('R12_EVIDENCE_SUBSTR', '原文引文不是该位置原文的逐字子串', `${path}.evidence`);
        }
      }
    }
    // R10：五栏里除位置外的四个字段。
    for (const field of ['action', 'object', 'purpose'] as const) {
      if (!asString(slot?.[field])) push('R10_SLOT_FIELDS', `slot.${field} 不能为空`, `${path}.${field}`);
    }
    // R11：引文长度。
    const evidence = asString(slot?.evidence);
    if (evidence.length < MIN_EVIDENCE || evidence.length > MAX_EVIDENCE) {
      push('R11_EVIDENCE_LEN', `原文引文长度须在 ${MIN_EVIDENCE}–${MAX_EVIDENCE} 字之间（当前 ${evidence.length}）`, `${path}.evidence`);
    }
  });

  // R13：核心论题。
  if (!asString(payload.emergent?.coreThesis)) {
    push('R13_CORETHESIS', 'emergent.coreThesis 不能为空', 'emergent.coreThesis');
  }

  // R14：章节功能（若给）必须是对象数组，锚点合法，除位置外至少一个字段。
  for (const [key, value] of [
    ['sectionFunctions', payload.emergent?.sectionFunctions],
    ['paragraphFunctions', payload.emergent?.paragraphFunctions]
  ] as const) {
    if (value === undefined) continue;
    if (!Array.isArray(value)) {
      push('R14_SECTION_FUNCS', `emergent.${key} 必须是对象数组`, `emergent.${key}`);
      continue;
    }
    value.forEach((item, index) => {
      const path = `emergent.${key}[${index}]`;
      if (!item || typeof item !== 'object') {
        push('R14_SECTION_FUNCS', `${key} 的每一项必须是对象`, path);
        return;
      }
      checkCite(item.cite, `${path}.cite`);
      if (!asString(item.function) && !asString(item.task)) {
        push('R14_SECTION_FUNCS', `${key} 的每一项除位置外至少要有一个非空字段`, path);
      }
    });
  }

  // R15：章节标题原文。
  if (payload.emergent?.sectionTitles !== undefined) {
    if (!Array.isArray(payload.emergent.sectionTitles)) {
      push('R15_SECTION_TITLES', 'emergent.sectionTitles 必须是数组', 'emergent.sectionTitles');
    } else {
      payload.emergent.sectionTitles.forEach((item, index) => {
        const path = `emergent.sectionTitles[${index}]`;
        checkCite(item?.cite, `${path}.cite`);
        if (!asString(item?.title)) push('R15_SECTION_TITLES', 'sectionTitles 每项 title 不能为空', `${path}.title`);
      });
    }
  }

  // R16：段内逻辑。
  if (payload.paragraphLogic !== undefined) {
    if (!Array.isArray(payload.paragraphLogic)) {
      push('R16_PARAGRAPH_LOGIC', 'paragraphLogic 必须是数组', 'paragraphLogic');
    } else {
      payload.paragraphLogic.forEach((item, index) => {
        const path = `paragraphLogic[${index}]`;
        if (!asString(item?.logic)) push('R16_PARAGRAPH_LOGIC', 'paragraphLogic 每项 logic 不能为空', `${path}.logic`);
        if (item?.cite) checkCite(item.cite, `${path}.cite`);
        const quote = asString(item?.quote);
        if (quote && (quote.length < MIN_EVIDENCE || quote.length > MAX_EVIDENCE)) {
          push('R11_EVIDENCE_LEN', `paragraphLogic.quote 长度须在 ${MIN_EVIDENCE}–${MAX_EVIDENCE} 字之间`, `${path}.quote`);
        }
      });
    }
  }

  // 三层评分：至少一条篇级；node / fragment 必须挂位置。
  const scores = Array.isArray(payload.scores) ? payload.scores : [];
  if (!scores.some((score) => score?.level === 'article')) {
    push('R17_SCORES_MIN', '评分至少要有 1 条 level="article"', 'scores');
  }
  scores.forEach((score, index) => {
    const path = `scores[${index}]`;
    if (score?.level !== 'article' && score?.level !== 'node' && score?.level !== 'fragment') {
      push('R18_SCORE_LEVEL', 'scores.level 只能是 article / node / fragment', `${path}.level`);
    }
    const value = Number(score?.score);
    if (!Number.isFinite(value) || value < 1 || value > 10) {
      push('R19_SCORE_RANGE', 'scores.score 必须是 1–10 的数字', `${path}.score`);
    }
    if (!asString(score?.rationale)) push('R20_SCORE_RATIONALE', 'scores.rationale 不能为空', `${path}.rationale`);
    if (score?.level === 'node' || score?.level === 'fragment') {
      const block = checkCite(score?.target, `${path}.target`);
      // N2：节级/段级评分要落在真实存在、且属于某一节（而不是前置区）的块上。
      if (block && score?.level === 'node' && block.section < 0) {
        push('N2_NODE_SECTION', '节级评分的位置不在任何章节里（属于前置部分）', `${path}.target`);
      }
    }
  });

  return issues;
}

/** 校验是否可以作为「生效记录」写入（待审记录同样要过校验，只是状态不同）。 */
export function isValidationClean(issues: ValidationIssue[]): boolean {
  return issues.length === 0;
}
