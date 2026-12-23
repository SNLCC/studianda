import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type {
  ArgumentAdviceLookup,
  AiUseModel,
  ManuscriptFile,
  OutlineProposal,
  OutlineProvenance,
  StructureModelSummary,
  WritingAssistantMessage,
  WritingAssistantSession
} from '@studianda/shared';
import { guardArgumentAdviceReply } from '@studianda/shared';
import type { InferFn } from '../structure-model/infer.js';
import type { Store } from '../store.js';
import { writingDirectory } from '../store/manuscripts.js';
import { lookupArgumentAdvice } from '../argument-model/advice.js';

export interface OutlineModelResult {
  reply: string;
  proposal?: OutlineProposal;
}

const MAX_CONTEXT_MODELS = 7;
const MAX_MODEL_EXCERPT = 2600;
const MAX_NODES = 60;
const MAX_MESSAGES_IN_PROMPT = 6;

function sessionFile(dataDir: string, id: string): string {
  return path.join(writingDirectory(dataDir, id), 'assistant-session.json');
}

export function readAssistantSession(dataDir: string, writingId: string): WritingAssistantSession {
  const file = sessionFile(dataDir, writingId);
  if (!existsSync(file)) return { schemaVersion: 1, sessionId: randomUUID(), writingId, messages: [] };
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<WritingAssistantSession>;
    if (parsed.schemaVersion !== 1 || !Array.isArray(parsed.messages)) throw new Error('格式不兼容');
    return {
      schemaVersion: 1,
      sessionId: typeof parsed.sessionId === 'string' && parsed.sessionId ? parsed.sessionId : randomUUID(),
      writingId,
      messages: parsed.messages
    };
  } catch {
    // 会话损坏不应阻塞正文；让助手从空会话重新开始，下一次写入会替换坏文件。
    return { schemaVersion: 1, sessionId: randomUUID(), writingId, messages: [] };
  }
}

function saveAssistantSession(dataDir: string, session: WritingAssistantSession): void {
  const file = sessionFile(dataDir, session.writingId);
  mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp-${process.pid}-${randomUUID()}`;
  try {
    writeFileSync(temporary, JSON.stringify(session, null, 2));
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

function headingSummary(manuscript: ManuscriptFile): string {
  const lines: string[] = [];
  for (const block of manuscript.body) {
    if (block.type !== 'heading') continue;
    const text = block.content
      .map((node) => (node.type === 'text' ? node.text : node.type === 'link' ? node.text : ''))
      .join('')
      .trim();
    if (text) lines.push(`${'  '.repeat(Math.max(0, block.level - 1))}${text}`);
  }
  return lines.slice(0, 40).join('\n') || '（稿件暂无标题）';
}

function candidateModels(store: Store, query: string): Array<{ summary: StructureModelSummary; content: string }> {
  const all = store.listStructureModels();
  const byId = new Map(all.map((model) => [model.id, model]));
  const chosen: StructureModelSummary[] = [];
  const add = (model: StructureModelSummary | undefined): void => {
    if (model && !chosen.some((item) => item.id === model.id) && chosen.length < MAX_CONTEXT_MODELS) chosen.push(model);
  };
  try {
    for (const hit of store.searchStructure(query, { kind: 'model', limit: 5 }).hits) {
      if (hit.kind === 'model') add(byId.get(hit.id));
    }
  } catch {
    // 全文检索不可用时仍可使用按修改时间排列的模型清单。
  }
  for (const model of [...all].sort((left, right) => right.generatedOn.localeCompare(left.generatedOn))) add(model);
  return chosen.map((summary) => {
    const content = store.getStructureModel(summary.id)?.content ?? '';
    return { summary, content: content.slice(0, MAX_MODEL_EXCERPT) };
  });
}

const ASSISTANT_SYSTEM = [
  '你是「勘读 Studianda」写作功能里的学术写作助手。你的任务是帮助作者根据其真实思路形成提纲建议，而不是替作者编造研究结论。',
  '你只能引用本轮用户消息中给出的结构库模型 id。没有列出的模型、拆解或文献绝对不能引用；结构库没有合适模型时，应明确说明，并用 provenance 的 agentInferred / userIdea 标注你自己的推断。',
  '本轮还会附上服务端经只读 structure.advice 守卫取得的 argumentAdvice 契约（ArgumentAdviceLookup，可能是 matched:true 的路线包或 matched:false 的 fallback）。它只是归纳性建议，不是已证成结论；不得改写其中的 routeId / version / clusterId、示例引文或材料。',
  '只有 argumentAdvice.matched 为 true 时，才可在提纲节点的 provenance 中写 {"kind":"argumentRoute","routeId":"命中包的路线 id"} 或 {"kind":"argumentCluster","routeId":"命中包的路线 id","clusterId":"命中包的簇 id"}；不得引用未给出的路线、簇或原文示例。argumentAdvice.matched 为 false 时禁止使用 argumentRoute / argumentCluster，只能标 agentInferred / userIdea，并在回复中明确本机论证库未匹配、退回一般论证常识（非库内模型），不得声称库内有现成路线。',
  '如使用命中路线，reply 必须分层说明：原文示例/材料来自库内实例（原样引用，不编造）、路线与簇属于库内归纳建议、套用到作者话题属于 agent 推断且不是已证成结论；同时提醒作者自行准备材料并回应批评性问题。',
  '每一级提纲都应服务于作者的研究问题、材料与论证；不要机械复制某个模型的目录。',
  '只输出一个 JSON 对象，不要 Markdown 代码围栏，不要额外解释。结构：',
  '{"reply":"给作者的简短中文说明（不超过 220 字）","outline":{"title":"提纲建议标题","nodes":[{"title":"章节标题","level":1,"purpose":"这一节要完成什么（可选）","provenance":[{"kind":"structureModel","id":"必须是给出的模型 id"} ...]}]}}',
  'nodes 的 level 只能为 1、2、3；若本轮只需回答问题或澄清问题，可以省略 outline 或给 empty nodes。',
  '引用结构库模型时，provenance 只写 {"kind":"structureModel","id":"模型 id"}；不要编造 label 或版本。引用本轮 argumentAdvice 时只写 {"kind":"argumentRoute","routeId":"给定的路线 id"} 或 {"kind":"argumentCluster","routeId":"给定路线 id","clusterId":"给定簇 id"}。你自己推断的内容写 {"kind":"agentInferred"}；完全来自作者本轮表述的写 {"kind":"userIdea"}。每个节点至少一项。',
  '不得编造文献条目、页码或引文；如建议引用，请让作者从文献库核实。'
].join('\n');

function buildUserPrompt(input: {
  manuscript: ManuscriptFile;
  userText: string;
  history: WritingAssistantMessage[];
  candidates: Array<{ summary: StructureModelSummary; content: string }>;
  argumentAdvice?: ArgumentAdviceLookup;
}): string {
  const history = input.history
    .slice(-MAX_MESSAGES_IN_PROMPT)
    .map((message) => `${message.role === 'user' ? '作者' : '助手'}：${message.content.slice(0, 1200)}`)
    .join('\n');
  const catalog = input.candidates.length
    ? input.candidates
        .map(
          (candidate) =>
            `模型 id：${candidate.summary.id}\n类型：${candidate.summary.typeName}（${candidate.summary.kind === 'type' ? '写作模型' : '战术模型'}，v${candidate.summary.version}，样本 ${candidate.summary.sampleSize} 篇）\n内容节选：\n${candidate.content}`
        )
        .join('\n\n---\n\n')
    : '（结构库目前没有任何可用的写作模型。不得引用任何模型，只能按作者思路提出 agentInferred / userIdea 的提纲。）';
  return [
    `当前稿件标题：${input.manuscript.meta.title}`,
    `当前稿件已有标题结构：\n${headingSummary(input.manuscript)}`,
    `结构库候选模型（只能引用这些 id）：\n${catalog}`,
    advicePrompt(input.argumentAdvice),
    history ? `最近对话：\n${history}` : '',
    `作者本轮的想法 / 请求：\n${input.userText}`,
    '请用中文回复，并按要求输出 JSON。'
  ]
    .filter(Boolean)
      .join('\n\n');
}

/** 把服务端 lookupArgumentAdvice 的权威结果纳入旧助手提示词（仅只读建议，不是已证成结论）。 */
function advicePrompt(advice: ArgumentAdviceLookup | undefined): string {
  if (!advice) return '';
  if (advice.matched) {
    return [
      '本轮 argumentAdvice（matched:true；只读契约，非已证成结论）：',
      JSON.stringify(advice),
      '若回答涉及论证路线建议，只能引用上述 routeId / version / clusterId、材料与批评性问题；务必分层说明原文示例（实例）、库内归纳（路线/簇）、套用到作者话题属 agent 推断，不得编造出处或材料。'
    ].join('\n');
  }
  return [
    '本轮 argumentAdvice（matched:false；显式 fallback）：',
    JSON.stringify(advice),
    '本机论证库当前没有合格路线：不得声称库内有路线/簇/示例或引用库内出处；如涉及论证建议，退回一般论证常识并标明“非库内模型”，你自行提出的内容只能标 agentInferred / userIdea。'
  ].join('\n');
}

function extractJsonObject(text: string): unknown {
  const trimmed = text.trim();
  const candidates = [trimmed];
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fenced?.[1]) candidates.push(fenced[1].trim());
  const first = trimmed.indexOf('{');
  const last = trimmed.lastIndexOf('}');
  if (first >= 0 && last > first) candidates.push(trimmed.slice(first, last + 1));
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      // try next candidate
    }
  }
  throw new Error('模型回复不是可解析的 JSON');
}

export function normalizeOutlineProposal(
  raw: unknown,
  candidates: readonly { summary: StructureModelSummary }[],
  now = new Date().toISOString(),
  argumentAdvice?: ArgumentAdviceLookup
): OutlineProposal | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const outline = raw as Record<string, unknown>;
  if (!Array.isArray(outline.nodes)) return undefined;
  const modelById = new Map(candidates.map((candidate) => [candidate.summary.id, candidate.summary]));
  const nodes: OutlineProposal['nodes'] = [];
  for (const rawNode of outline.nodes.slice(0, MAX_NODES)) {
    if (!rawNode || typeof rawNode !== 'object') continue;
    const node = rawNode as Record<string, unknown>;
    const title = typeof node.title === 'string' ? node.title.trim().slice(0, 300) : '';
    if (!title) continue;
    const level = node.level === 1 || node.level === 2 || node.level === 3 ? node.level : 1;
    const purpose = typeof node.purpose === 'string' && node.purpose.trim() ? node.purpose.trim().slice(0, 500) : undefined;
    const provenance: OutlineProvenance[] = [];
    if (Array.isArray(node.provenance)) {
      for (const rawSource of node.provenance) {
        if (!rawSource || typeof rawSource !== 'object') continue;
        const source = rawSource as Record<string, unknown>;
        if (source.kind === 'userIdea') provenance.push({ kind: 'userIdea' });
        else if (source.kind === 'structureModel' && typeof source.id === 'string') {
          const model = modelById.get(source.id);
          if (model) {
            provenance.push({ kind: 'structureModel', id: model.id, label: `${model.typeName} · v${model.version}`, version: model.version });
          } else {
            provenance.push({ kind: 'agentInferred' });
          }
        } else if (source.kind === 'argumentRoute') {
          const routeId = typeof source.routeId === 'string'
            ? source.routeId.trim()
            : typeof source.id === 'string'
              ? source.id.trim()
              : '';
          if (argumentAdvice?.matched && routeId === argumentAdvice.route.routeId) {
            provenance.push({
              kind: 'argumentRoute',
              routeId: argumentAdvice.route.routeId,
              version: argumentAdvice.route.version,
              label: argumentAdvice.route.name,
              sourceLayers: ['library_induction', 'agent_transfer_inference'],
              transferNotice: argumentAdvice.transferNotice
            });
          } else {
            provenance.push({ kind: 'agentInferred' });
          }
        } else if (source.kind === 'argumentCluster') {
          const routeId = typeof source.routeId === 'string' ? source.routeId.trim() : '';
          const clusterId = typeof source.clusterId === 'string'
            ? source.clusterId.trim()
            : typeof source.id === 'string'
              ? source.id.trim()
              : '';
          const cluster = argumentAdvice?.matched
            && (!routeId || routeId === argumentAdvice.route.routeId)
            ? argumentAdvice.route.clusters.find((item) => item.clusterId === clusterId)
            : undefined;
          if (argumentAdvice?.matched && cluster) {
            const examples = cluster.examples.map((example) => ({ ...example }));
            provenance.push({
              kind: 'argumentCluster',
              routeId: argumentAdvice.route.routeId,
              routeVersion: argumentAdvice.route.version,
              clusterId: cluster.clusterId,
              label: cluster.name,
              definition: cluster.definition,
              criticalQuestions: [...cluster.criticalQuestions],
              examples,
              sourceLayers: [...(examples.length > 0 ? ['instance_examples'] : []), 'library_induction']
            });
          } else {
            provenance.push({ kind: 'agentInferred' });
          }
        } else {
          provenance.push({ kind: 'agentInferred' });
        }
      }
    }
    if (provenance.length === 0) provenance.push({ kind: 'agentInferred' });
    nodes.push({
      id: randomUUID(),
      title,
      level,
      ...(purpose ? { purpose } : {}),
      provenance: provenance.filter(
        (item, index, all) => index === all.findIndex((candidate) => JSON.stringify(candidate) === JSON.stringify(item))
      )
    });
  }
  if (nodes.length === 0) return undefined;
  return {
    id: randomUUID(),
    title: typeof outline.title === 'string' && outline.title.trim() ? outline.title.trim().slice(0, 200) : '提纲建议',
    nodes,
    createdAt: now
  };
}

/** 纯生成步骤：给定推断函数和候选模型，返回可直接展示的助手内容。 */
export async function generateOutlineReply(input: {
  infer: InferFn;
  manuscript: ManuscriptFile;
  userText: string;
  history: WritingAssistantMessage[];
  candidates: Array<{ summary: StructureModelSummary; content: string }>;
  argumentAdvice?: ArgumentAdviceLookup;
}): Promise<{ reply: string; proposal?: OutlineProposal; argumentAdviceGuard?: string[] }> {
  const prompt = buildUserPrompt({
    manuscript: input.manuscript,
    userText: input.userText,
    history: input.history,
    candidates: input.candidates,
    argumentAdvice: input.argumentAdvice
  });
  const raw = await input.infer(ASSISTANT_SYSTEM, prompt, { jsonObject: true, maxTokens: 3500 });
  const parsed = extractJsonObject(raw) as { reply?: unknown; outline?: unknown };
  const rawReply = typeof parsed.reply === 'string' && parsed.reply.trim() ? parsed.reply.trim() : '已生成提纲建议，请查看下方卡片。';
  // 与 G6 终答守卫共用同一实现：命中时要求出处/迁移边界；作者明确询问论证建议且未匹配时要求明说 fallback；
  // 即使普通提纲回答，未匹配但声称“库内有路线”也会被拦截。
  const guarded = guardLegacyAdviceReply(rawReply, input.userText, input.argumentAdvice);
  return {
    reply: guarded.text,
    ...(guarded.codes.length > 0 ? { argumentAdviceGuard: guarded.codes } : {}),
    ...(parsed.outline
      ? { proposal: normalizeOutlineProposal(parsed.outline, input.candidates, new Date().toISOString(), input.argumentAdvice) }
      : {})
  };
}

function guardLegacyAdviceReply(
  rawReply: string,
  userText: string,
  advice: ArgumentAdviceLookup | undefined
): { text: string; codes: string[] } {
  if (!advice) return { text: rawReply, codes: [] };
  if (advice.matched) return guardArgumentAdviceReply(rawReply, [advice]);
  // 普通提纲请求不必然需要论证未匹配旁白；作者明确问到论证/路线/出处时，必须走同一未匹配提示口径。
  const focusesOnAdvice = /论证|路线|structure\.advice|出处|批评性问题|自备材料/i.test(userText);
  return guardArgumentAdviceReply(rawReply, focusesOnAdvice ? [advice] : []);
}

export async function sendWritingAssistantMessage(input: {
  store: Store;
  infer: InferFn;
  writingId: string;
  manuscript: ManuscriptFile;
  text: string;
  model?: AiUseModel;
  routeId?: string;
  targetType?: string;
}): Promise<{ session: WritingAssistantSession; message: WritingAssistantMessage }> {
  const dataDir = input.store.dataDir;
  const session = readAssistantSession(dataDir, input.writingId);
  const now = new Date().toISOString();
  session.messages.push({ id: randomUUID(), role: 'user', content: input.text.trim(), at: now });
  let assistant: WritingAssistantMessage;
  try {
    const candidates = candidateModels(input.store, input.text);
    // G6：与 structure.advice 使用同一 lookupArgumentAdvice 守卫，不维护另一套路线/来源推断。
    const argumentAdvice = lookupArgumentAdvice(input.store, {
      ...(input.routeId?.trim() ? { routeId: input.routeId.trim() } : {}),
      ...(input.targetType?.trim() ? { targetType: input.targetType.trim() } : {})
    });
    const generated = await generateOutlineReply({
      infer: input.infer,
      manuscript: input.manuscript,
      userText: input.text,
      history: session.messages,
      candidates,
      argumentAdvice
    });
    assistant = {
      id: randomUUID(),
      role: 'assistant',
      content: generated.reply,
      at: new Date().toISOString(),
      ...(generated.proposal ? { proposal: generated.proposal } : {}),
      argumentAdvice,
      ...(generated.argumentAdviceGuard ? { argumentAdviceGuard: generated.argumentAdviceGuard } : {}),
      ...(input.model ? { model: input.model } : {})
    };
  } catch (error) {
    assistant = {
      id: randomUUID(),
      role: 'assistant',
      content: '',
      at: new Date().toISOString(),
      error: error instanceof Error ? error.message : 'AI 助手调用失败'
    };
  }
  session.messages.push(assistant);
  // 只保留合理长度，避免会话文件无限增长。
  if (session.messages.length > 200) session.messages = session.messages.slice(-200);
  saveAssistantSession(dataDir, session);
  return { session, message: assistant };
}
