import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type {
  AiLedgerFile,
  AiStatementBinding,
  AiUseEvent,
  AiUseStage,
  AiUseModel,
  AppendAiUseEventInput,
  GeneratedAiStatement,
  InlineNode,
  ManuscriptFile,
  WritingAiLedgerResponse,
  WritingAiLedgerState,
  WritingAiStatementPreview
} from '@studianda/shared';
import { writingDirectory } from '../store/manuscripts.js';

/**
 * 本稿 AI 使用账本：只记「被作者采纳」的事件，不存完整聊天。
 * 声明由账本 active 事件确定性地生成，不用全库统计。
 */

export function ledgerFile(dataDir: string, writingId: string): string {
  return path.join(writingDirectory(dataDir, writingId), 'ai-ledger.json');
}

function writeAtomic(file: string, text: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp-${process.pid}-${randomUUID()}`;
  try {
    writeFileSync(temporary, text);
    renameSync(temporary, file);
  } catch (error) {
    try {
      rmSync(temporary, { force: true });
    } catch {
      // ignore cleanup failure
    }
    throw error;
  }
}

export function readAiLedger(dataDir: string, writingId: string): AiLedgerFile {
  const file = ledgerFile(dataDir, writingId);
  if (!existsSync(file)) return { schemaVersion: 1, manuscriptId: writingId, nextSeq: 1, events: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    throw new Error('AI 使用账本文件损坏，无法读取；未改动该文件');
  }
  const ledger = parsed as Partial<AiLedgerFile>;
  if (ledger.schemaVersion !== 1 || ledger.manuscriptId !== writingId || !Array.isArray(ledger.events)) {
    throw new Error('AI 使用账本格式不兼容');
  }
  return ledger as AiLedgerFile;
}

/**
 * 复制稿件时 fork AI 使用账本：原样保留已采纳/已撤回事件与序号，只把归属改成新稿件 id。
 *
 * - manuscriptId 不参与 activeLedgerDigest，所以副本的 AI 声明绑定仍校验为未过期；
 * - 事件 id/seq/at/status/withdrawnAt/targets/facts 全部保留，不能借复制抹掉 AI 使用事实；
 * - 源稿本就没有账本文件时返回 false，不为副本伪造空账本。
 */
export function forkAiLedger(dataDir: string, sourceId: string, targetId: string): boolean {
  const sourceFile = ledgerFile(dataDir, sourceId);
  if (!existsSync(sourceFile)) return false;
  const source = readAiLedger(dataDir, sourceId);
  const fork: AiLedgerFile = {
    ...source,
    manuscriptId: targetId,
    events: source.events.map((event) => ({ ...event, manuscriptId: targetId }))
  };
  writeAtomic(ledgerFile(dataDir, targetId), JSON.stringify(fork, null, 2));
  return true;
}

function saveLedger(dataDir: string, ledger: AiLedgerFile): void {
  writeAtomic(ledgerFile(dataDir, ledger.manuscriptId), JSON.stringify(ledger, null, 2));
}

const STAGES = new Set<AiUseStage>(['outline', 'wording', 'citation', 'translation', 'check', 'argumentAdvice']);

function cleanModel(model: unknown): AiUseModel | undefined {
  if (!model || typeof model !== 'object') return undefined;
  const raw = model as Record<string, unknown>;
  const out: AiUseModel = {};
  if (typeof raw.provider === 'string' && raw.provider.trim()) out.provider = raw.provider.trim().slice(0, 120);
  if (typeof raw.modelId === 'string' && raw.modelId.trim()) out.modelId = raw.modelId.trim().slice(0, 200);
  if (typeof raw.modelVersion === 'string' && raw.modelVersion.trim()) out.modelVersion = raw.modelVersion.trim().slice(0, 120);
  return Object.keys(out).length > 0 ? out : undefined;
}

export function appendAiUseEvent(
  dataDir: string,
  writingId: string,
  input: AppendAiUseEventInput,
  options: { appVersion?: string } = {}
): AiUseEvent {
  if (!STAGES.has(input.stage)) throw new Error('不支持的 AI 使用环节');
  if (!input.sessionId?.trim()) throw new Error('缺少助手会话 id');
  const ledger = readAiLedger(dataDir, writingId);
  const now = new Date().toISOString();
  const event: AiUseEvent = {
    schemaVersion: 1,
    id: randomUUID(),
    seq: ledger.nextSeq,
    manuscriptId: writingId,
    at: now,
    acceptedAt: now,
    sessionId: input.sessionId,
    ...(input.messageId ? { messageId: input.messageId } : {}),
    ...(input.proposalId ? { proposalId: input.proposalId } : {}),
    stage: input.stage,
    ...(cleanModel(input.model) ? { model: cleanModel(input.model) } : {}),
    ...(input.appVersion || options.appVersion ? { appVersion: input.appVersion ?? options.appVersion } : {}),
    status: 'active',
    targets: {
      ...(input.targets.blockIds ? { blockIds: [...input.targets.blockIds] } : {}),
      ...(input.targets.citationClusterIds ? { citationClusterIds: [...input.targets.citationClusterIds] } : {})
    },
    facts: { ...input.facts },
    ...(input.baseline ? { baseline: { ...input.baseline } } : {})
  };
  ledger.events.push(event);
  ledger.nextSeq += 1;
  saveLedger(dataDir, ledger);
  return event;
}

export function withdrawAiUseEvent(dataDir: string, writingId: string, eventId: string): AiLedgerFile {
  const ledger = readAiLedger(dataDir, writingId);
  const event = ledger.events.find((item) => item.id === eventId);
  if (!event) throw new Error('找不到该 AI 使用记录');
  if (event.status === 'active') {
    event.status = 'withdrawn';
    event.withdrawnAt = new Date().toISOString();
    saveLedger(dataDir, ledger);
  }
  return ledger;
}

export function activeLedgerDigest(ledger: AiLedgerFile): string {
  const active = ledger.events
    .filter((event) => event.status === 'active')
    .map((event) => ({
      id: event.id,
      seq: event.seq,
      stage: event.stage,
      at: event.at,
      model: event.model ?? null,
      facts: event.facts,
      targets: event.targets
    }));
  return createHash('sha256').update(JSON.stringify(active)).digest('hex');
}

function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export function statementContentHash(title: string, paragraphs: readonly string[]): string {
  return fnv1a(JSON.stringify([title, ...paragraphs]));
}

export function inlineText(nodes: readonly InlineNode[]): string {
  return nodes
    .map((node) => {
      if (node.type === 'text') return node.text;
      if (node.type === 'link') return node.text;
      if (node.type === 'citationCluster') return '[引文]';
      if (node.type === 'noteRef') return '[注]';
      if (node.type === 'inlineMath') return node.latex ?? '公式';
      if (node.type === 'crossRef') return node.label ?? `[${node.kind}]`;
      return '';
    })
    .join('');
}

function modelLabel(model: AiUseModel | undefined): string | null {
  if (!model) return null;
  const name = model.modelId || model.provider;
  if (!name) return null;
  const version = model.modelVersion && !name.includes(model.modelVersion) ? `（${model.modelVersion}）` : '';
  return `${name}${version}`;
}

function modelsClause(events: AiUseEvent[]): string {
  const labels = [...new Set(events.map((event) => modelLabel(event.model)).filter((value): value is string => Boolean(value)))];
  return labels.length > 0 ? `使用模型：${labels.join('；')}。` : '模型标识未由调用端记录。';
}

function numberFact(event: AiUseEvent, key: string): number {
  const value = event.facts[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function stringArrayFact(event: AiUseEvent, key: string): string[] {
  const value = event.facts[key];
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

/** 确定性地把本稿 active 事件写成声明。只陈述账本中记录的事实。 */
export function buildAiStatement(ledger: AiLedgerFile, appVersion?: string): GeneratedAiStatement {
  const active = ledger.events.filter((event) => event.status === 'active').sort((left, right) => left.seq - right.seq);
  const paragraphs: string[] = [];
  const version = appVersion ? `（v${appVersion}）` : '';
  if (active.length === 0) {
    paragraphs.push(
      '本稿件目前没有记录到已采纳的 AI 辅助（含在写作助手中实际展示并记录的论证建议）。本说明由本稿的使用账本生成；如在其他工具中使用过 AI，或参考过未点采纳的建议，请作者自行补充。'
    );
  } else {
    paragraphs.push(`本文写作过程中使用了勘读 Studianda${version} 的 AI 辅助。以下汇总本稿件中已采纳或实际使用的 AI 辅助记录：`);
    const outline = active.filter((event) => event.stage === 'outline');
    if (outline.length > 0) {
      const headingCount = outline.reduce((total, event) => total + numberFact(event, 'headingCount'), 0);
      const sourceLabels = [...new Set(outline.flatMap((event) => stringArrayFact(event, 'sourceModelLabels')))];
      const source = sourceLabels.length > 0 ? `主要参考结构库模型：${sourceLabels.join('、')}。` : '';
      paragraphs.push(
        `提纲构思：AI 根据作者提供的思路形成提纲建议，作者审阅、修改后采用（累计插入 ${headingCount} 个标题）。${source}${modelsClause(outline)}`
      );
    }
    const wording = active.filter((event) => event.stage === 'wording');
    if (wording.length > 0) {
      const blocks = wording.reduce((total, event) => total + numberFact(event, 'appliedBlockCount'), 0);
      paragraphs.push(
        `文字修改：AI 对稿件文字提出修改建议，作者审阅、修改后采纳（涉及 ${blocks} 个段落）。${modelsClause(wording)}`
      );
    }
    const citation = active.filter((event) => event.stage === 'citation');
    if (citation.length > 0) {
      const inserted = citation.reduce((total, event) => total + numberFact(event, 'insertedCount'), 0);
      paragraphs.push(`文献检索：AI 协助检索并推荐文献，作者核对题录信息后实际引用了 ${inserted} 篇。${modelsClause(citation)}`);
    }
    const translation = active.filter((event) => event.stage === 'translation');
    if (translation.length > 0) paragraphs.push(`翻译辅助：作者审阅并采纳了 AI 的翻译建议。${modelsClause(translation)}`);
    const checks = active.filter((event) => event.stage === 'check');
    if (checks.length > 0) paragraphs.push(`写作检查：作者参考了 AI 对规范的检查意见，并自行判断、修改。${modelsClause(checks)}`);
    const advice = active.filter((event) => event.stage === 'argumentAdvice');
    if (advice.length > 0) {
      const matchedCount = advice.reduce((total, event) => total + numberFact(event, 'matchedCount'), 0);
      const unmatchedCount = advice.reduce((total, event) => total + numberFact(event, 'unmatchedCount'), 0);
      if (matchedCount > 0 || unmatchedCount > 0) {
        const routeRefs = [...new Set(advice.flatMap((event) => stringArrayFact(event, 'routeRefs')))];
        const layers = new Set(advice.flatMap((event) => stringArrayFact(event, 'sourceLayers')));
        const layerTexts: string[] = [];
        if (layers.has('instance_examples')) layerTexts.push('原文示例来自库内实例');
        if (layers.has('library_induction')) layerTexts.push('路线与簇为库内归纳');
        if (layers.has('agent_transfer_inference')) layerTexts.push('套用到本稿话题属于 agent 迁移推断');
        const layerClause = layerTexts.length > 0 ? `；分层口径：${layerTexts.join('、')}，不是已证成结论` : '';
        const pieces: string[] = [];
        if (matchedCount > 0) {
          pieces.push(
            `通过论证建议卡展示 ${matchedCount} 条库内路线建议${routeRefs.length > 0 ? `（${routeRefs.join('、')}）` : ''}${layerClause}`
          );
        }
        if (unmatchedCount > 0) {
          pieces.push(
            `${matchedCount > 0 ? '另有 ' : ''}${unmatchedCount} 次查询未找到符合门槛的库内路线，助手明确按“非库内模型”的一般论证常识处理，未引用或编造库内路线`
          );
        }
        paragraphs.push(`论证建议：AI 助手在本稿写作助手对话中${pieces.join('；')}。${modelsClause(advice)}`);
      }
    }
    paragraphs.push('以上 AI 输出仅作为辅助建议，正文由作者审阅、修改并定稿；作者对全文内容、观点与引文负责。');
    paragraphs.push('本声明依据本稿件中已采纳或实际使用的 AI 使用记录生成。未记录的辅助（包括在其他工具中的使用）请作者自行补充。');
  }
  const title = 'AI 使用声明';
  return {
    title,
    paragraphs,
    ledgerDigest: activeLedgerDigest(ledger),
    usedEventIds: active.map((event) => event.id),
    generatedThroughSeq: Math.max(0, ledger.nextSeq - 1),
    generatedContentHash: statementContentHash(title, paragraphs)
  };
}

export function previewAiStatement(dataDir: string, writingId: string, appVersion?: string): WritingAiStatementPreview {
  return buildAiStatement(readAiLedger(dataDir, writingId), appVersion);
}

function declarationTexts(manuscript: ManuscriptFile, binding: AiStatementBinding): { title: string; paragraphs: string[] } | null {
  const blocks = binding.blockIds.map((blockId) => manuscript.body.find((block) => block.id === blockId));
  if (blocks.some((block) => !block)) return null;
  const texts = blocks.map((block) => {
    if (!block) return '';
    if (block.type === 'heading' || block.type === 'paragraph') return inlineText(block.content);
    return '';
  });
  if (texts.length === 0) return null;
  return { title: texts[0] ?? '', paragraphs: texts.slice(1) };
}

export function statementState(manuscript: ManuscriptFile, ledger: AiLedgerFile): WritingAiLedgerState | null {
  const binding = manuscript.aiStatement;
  if (!binding) return null;
  const digest = activeLedgerDigest(ledger);
  const texts = declarationTexts(manuscript, binding);
  const missingBlocks = texts === null;
  const editedByAuthor = texts !== null && statementContentHash(texts.title, texts.paragraphs) !== binding.generatedContentHash;
  const through = binding.generatedThroughSeq ?? 0;
  const newActiveEvents = ledger.events.filter((event) => event.status === 'active' && event.seq > through).length;
  return {
    stale: digest !== binding.generatedLedgerDigest,
    editedByAuthor,
    missingBlocks,
    newActiveEvents
  };
}

export function ledgerResponse(manuscript: ManuscriptFile, dataDir: string, appVersion?: string): WritingAiLedgerResponse {
  void appVersion;
  const ledger = readAiLedger(dataDir, manuscript.id);
  return { ledger, statement: statementState(manuscript, ledger) };
}
