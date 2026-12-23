import { Fragment, useEffect, useRef, useState, type DragEvent as ReactDragEvent, type JSX } from 'react';
import type { AgentGrantInfo, AgentOcrRequestInfo, PiInstallProgress, RuntimeAdapter } from '@studianda/host';
import type {
  AgentPermissionEvaluation,
  AgentPermissionTarget,
  AgentTaskInfo,
  ArgumentAdviceLookup,
  ModelProfileRecord,
  ModelProviderRecord,
  NoteAssetAiSource
} from '@studianda/shared';
import {
  AI_LABEL_TEXT,
  AI_LABEL_TITLE,
  buildAiCopyText,
  contentGuardNotice,
  normalizeCitationMarkers,
  scanGeneratedContent,
  stripReasoningDraft,
  validateAnswerContract,
  type GeneratedContentHit,
  type SafetyReviewResult
} from '@studianda/shared';
import { copyPlainText } from './clipboard.js';
import { AI_MESSAGE_ATTRIBUTE, installAiCopyGuard } from './ai-copy-guard.js';
import { emptyCitationMap, gcCitationMap, mergeCitationCache, normalizeMessages, resolveMessages, type CitationMap } from './citation-store.js';
import { recordContentGuardEvent } from './content-guard-log.js';
import { MAX_COLLECTED_CITATIONS, MAX_SAVED_CITATIONS, citationByAnchorId, citationNumberMap, citedAnchorIdsInText, citedDocumentPageRefs, citationsFromPiHistory, citationsFromToolEvent, isWebCitation, mergeVerification, selectSavedCitations, stripFetchedText, verificationSummaryFromContract, type AgentCitation, type AnswerVerificationSummary } from './agent-citations.js';
import type { ApiClient } from '@studianda/api-client';
import { buildWebSearchInstruction, WEB_SEARCH_OPTIONS, webSearchModeLabel, type WebSearchMode } from './web-search-prompt.js';
import { buildReadingContextLine, type ReadingContext } from './reading-context-prefix.js';
import { buildReadingScopePolicy, classifyContextScope, isContextScope, type ContextScope } from './reading-range.js';
import { collectReadsFromMessages, mergePageReads, normalizePageReads, readPagesFromToolEvent, type PageRead } from './reading-ledger.js';
import { WEB_SEARCH_CONFIG_CHANGED_EVENT } from './web-search-events.js';
import { publishActiveChatModelProfileId } from './chat-model-selection.js';
import { installProgressLabel, installProgressPercent } from './pi-install-progress.js';
import { appDialogs } from './dialogs.js';
import { AgentAccessOnboarding } from './AgentAccessOnboarding.js';
import {
  AGENT_RUNTIME_NAME,
  hasSavedRuntimeChoice,
  dismissAgentSetup,
  isAgentSetupDismissed,
  saveRuntimePreference
} from './agent-access/labels.js';
import {
  ANSWER_MODE_OPTIONS,
  answerModeLabel,
  buildAnswerModeInstruction,
  decideAnswerModeByRules,
  extractAnswerModeMarker,
  inferAnswerModeSignals,
  isAnswerMode,
  type AnswerMode,
  type AnswerModeSignals,
  type ResolvedAnswerMode,
  stripAnswerModeMarker
} from './answer-mode.js';
import { CitationList } from './agent-chat-ui.js';
import { MarkdownContent, onHostKeyDown } from '@studianda/ui';
import { dedupeAdviceLookups, extractArgumentAdviceLookups, guardArgumentAdviceReply, normalizeArgumentAdviceLookups } from './argument-advice-ui.js';
import { ArgumentAdviceCards } from './ArgumentAdviceCards.js';
import { recordArgumentAdviceAiUse, type ArgumentAdviceLedgerTarget } from './argument-advice-ledger.js';
import {
  AGENT_REFERENCE_KIND_LABELS,
  buildAgentReferencePrompt,
  referenceHoverText,
  type AgentReference
} from './agent-references.js';
import {
  AgentReferenceDialog,
  AgentReferenceQuickMenu,
  agentReferenceCategories,
  type AgentReferenceDialogKind,
  type AgentReferenceTab,
  type AgentReferenceVariant
} from './AgentReferencePicker.js';
import {
  AGENT_PERMISSION_OPTIONS,
  agentPermissionModeLabel,
  markAgentTurnActive,
  markAgentTurnInactive,
  permissionModeRiskNotice,
  permissionTargetForPiConfirm,
  permissionTargetForScopeGrant,
  recordScopeGrantApproved,
  recentUserMessages,
  setAgentPermissionMode,
  setAgentPermissionReviewNote,
  subscribeScopeGrantContinuations,
  takeScopeGrantContinuations,
  useAgentPermissionMode,
  useAgentPermissionReviewNotes,
  type AgentPermissionMode
} from './agent-permissions.js';

/** 原创手绘图标（基础图元，不引用第三方图标库）。 */
function ChatIcon({ name }: { name: 'plus' | 'attach' | 'rename' | 'remove' | 'refresh' | 'send' | 'stop' | 'settings' | 'more' }): JSX.Element {
  const common = {
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.4,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const
  };
  switch (name) {
    case 'plus':
      return (
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          <path d="M8 3.2v9.6M3.2 8h9.6" {...common} />
        </svg>
      );
    case 'attach':
      // 附件：回形针，基础图元自绘。
      return (
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          <path d="M10.8 5.2 6.3 9.7a1.6 1.6 0 0 0 2.3 2.3l4.3-4.3a3 3 0 0 0-4.2-4.2L4 8.1a4.4 4.4 0 0 0 6.2 6.2l3.2-3.2" {...common} />
        </svg>
      );
    case 'rename':
      return (
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          <path d="M3.4 12.5 4 9.8l6.2-6.2a1.1 1.1 0 0 1 1.6 0l.6.6a1.1 1.1 0 0 1 0 1.6L6.2 12l-2.8.5Z" {...common} />
        </svg>
      );
    case 'remove':
      return (
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          <path d="m4.2 4.2 7.6 7.6M11.8 4.2l-7.6 7.6" {...common} />
        </svg>
      );
    case 'refresh':
      return (
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          <path d="M12.4 8a4.4 4.4 0 1 1-1.3-3.1" {...common} />
          <path d="M12.6 3.4v2.9h-2.9" {...common} />
        </svg>
      );
    case 'more':
      // 会话操作：三个圆点，基础图元自绘。
      return (
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          <circle cx="3.6" cy="8" r="1.15" fill="currentColor" />
          <circle cx="8" cy="8" r="1.15" fill="currentColor" />
          <circle cx="12.4" cy="8" r="1.15" fill="currentColor" />
        </svg>
      );
    case 'settings':
      // 接入配置：两根滑杆 + 两个旋钮，和“齿轮”区分，保持基础图元自绘。
      return (
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          <path d="M3 4.6h10M3 11.4h10" {...common} />
          <circle cx="6" cy="4.6" r="1.5" {...common} fill="var(--kr-paper)" />
          <circle cx="10.4" cy="11.4" r="1.5" {...common} fill="var(--kr-paper)" />
        </svg>
      );
    case 'send':
      return (
        <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
          <path d="M2.6 7.6 13 3.2 9.7 13l-2.1-3.4-4.1-.7 3.4-1.3" {...common} />
        </svg>
      );
    case 'stop':
      return (
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          <rect x="4.6" y="4.6" width="6.8" height="6.8" rx="1.2" fill="currentColor" />
        </svg>
      );
  }
}

type Message = {
  /** 稳定消息 id：异步核验结果按 id 回填，不误改相邻消息（旧历史消息可能没有）。 */
  id?: string;
  /** 消息时间（ISO），用于跨会话记忆的排序与展示。 */
  created?: string;
  role: 'user' | 'assistant';
  text: string;
  citations?: AgentCitation[];
  /** 归一化存储：消息只存引用 id，引用实体在会话级 Map（见 citation-store.ts）。 */
  citationIds?: string[];
  /** 该条回答实际使用的模式（auto 时为判定结果）。 */
  answerMode?: ResolvedAnswerMode;
  /** auto 判定理由（显式模式为空）。 */
  answerModeReason?: string;
  /** 是否由 auto 判定得出。 */
  answerModeAuto?: boolean;
  /** 回答契约核验摘要（Phase 5.2）；无违规时不写。只存代码与计数，不存引文/页原文。 */
  verification?: AnswerVerificationSummary;
  /** G6：本轮 structure.advice 返回的论证建议契约对象（权威结构化卡片来源；无调用时不写）。 */
  argumentAdvice?: ArgumentAdviceLookup[];
  /** G6：确定性守卫对最终回答追加过哪些核验提示（只存代码）。 */
  argumentAdviceGuard?: string[];
  /** 本条用户消息附带的图片（附件 id；重载后用 Core 接口回取缩略图；AIGC 来源快照可随消息恢复）。 */
  images?: Array<{ id: string; fileName: string; aiSource?: NoteAssetAiSource }>;
  /** 本条用户消息随提示词一并发送的「引用原文」选文（只有选文卡可见时发送才记录）。 */
  quote?: string;
  /** 窄阅读账本：本轮实际读过的页（只有 documentId+page 元数据，不含正文）。 */
  reads?: PageRead[];
  /** 本消息生成时阅读账本是否启用（即使本轮未读页也标记，用于页码 provenance 核对；旧消息无此字段）。 */
  readLedger?: boolean;
};

/**
 * 自动批准模式的一次权限预判。调用不可用、没有用户消息或请求失败时一律返回 review，
 * 让界面把具体请求和建议理由交给用户裁决，绝不退回“按标题含 read 就放行”的旧规则。
 */
async function evaluateAgentPermissionDecision(
  client: ApiClient | undefined,
  messages: ReadonlyArray<Message>,
  permission: AgentPermissionTarget
): Promise<AgentPermissionEvaluation> {
  const userMessages = recentUserMessages(messages);
  if (userMessages.length === 0) {
    return { ok: false, decision: 'review', reason: '未找到你已发送的要求，无法自动判断；请人工审批。' };
  }
  if (!client?.evaluateAgentPermission) {
    return { ok: false, decision: 'review', reason: '当前宿主不支持自动判定，请人工审批。' };
  }
  try {
    return await client.evaluateAgentPermission({ userMessages, permission });
  } catch {
    return { ok: false, decision: 'review', reason: '自动判定调用失败，请人工审批。' };
  }
}

/** 渲染层消息 → Core 会话历史行（meta 里保留引用、模式、图片等展示所需字段）。 */
export function messageToCoreRow(message: Message): { id: string; role: 'user' | 'assistant'; text: string; created?: string; meta?: unknown } {
  return {
    id: message.id ?? newMessageId(),
    role: message.role,
    text: message.text,
    created: message.created,
    meta: {
      citations: message.citations,
      citationIds: message.citationIds,
      answerMode: message.answerMode,
      answerModeReason: message.answerModeReason,
      answerModeAuto: message.answerModeAuto,
      verification: message.verification,
      argumentAdvice: message.argumentAdvice,
      argumentAdviceGuard: message.argumentAdviceGuard,
      images: message.images,
      quote: message.quote,
      reads: message.reads,
      readLedger: message.readLedger
    }
  };
}

export function messageFromCoreRow(row: { id: string; role: string; text: string; created: string; meta: unknown }): Message {
  const meta = (row.meta && typeof row.meta === 'object' ? row.meta : {}) as Record<string, unknown>;
  const restoredAdvice = normalizeArgumentAdviceLookups(meta.argumentAdvice);
  const restoredReads = normalizePageReads(meta.reads);
  return {
    id: row.id,
    created: row.created,
    role: row.role === 'assistant' ? 'assistant' : 'user',
    text: row.text,
    citations: Array.isArray(meta.citations) ? meta.citations as Message['citations'] : undefined,
    citationIds: Array.isArray(meta.citationIds) ? meta.citationIds as string[] : undefined,
    answerMode: typeof meta.answerMode === 'string' ? meta.answerMode as ResolvedAnswerMode : undefined,
    answerModeReason: typeof meta.answerModeReason === 'string' ? meta.answerModeReason : undefined,
    answerModeAuto: typeof meta.answerModeAuto === 'boolean' ? meta.answerModeAuto : undefined,
    verification: meta.verification && typeof meta.verification === 'object' ? meta.verification as Message['verification'] : undefined,
    argumentAdvice: restoredAdvice.length > 0 ? restoredAdvice : undefined,
    argumentAdviceGuard: Array.isArray(meta.argumentAdviceGuard) ? meta.argumentAdviceGuard.filter((item): item is string => typeof item === 'string') : undefined,
    images: Array.isArray(meta.images) ? meta.images as Message['images'] : undefined,
    quote: typeof meta.quote === 'string' && meta.quote ? meta.quote : undefined,
    ...(restoredReads.length > 0 ? { reads: restoredReads } : {}),
    ...(meta.readLedger === true ? { readLedger: true } : {})
  };
}

/** 消息稳定 id（消息可能被异步核验回填多次，用 id 定位而不是正文比对）。 */
function newMessageId(): string {
  return 'm-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
}

/** 缩略图用的 ApiClient：由面板每次渲染注入，避免把 api 层层传给消息组件。 */
let chatAttachmentApi: ApiClient | undefined;
const chatAttachmentUrlCache = new Map<string, string>();
/** 会话附件 id → Core 只读检测到的 AI 来源；用于旧消息缩略图在列表刷新后补显示。 */
const chatAttachmentAiCache = new Map<string, NoteAssetAiSource | null>();

function chatAttachmentUrl(attachmentId: string): Promise<string> | undefined {
  const cached = chatAttachmentUrlCache.get(attachmentId);
  if (cached) return Promise.resolve(cached);
  const api = chatAttachmentApi;
  if (!api) return undefined;
  return api.getChatAttachmentFile(attachmentId).then((blob) => {
    const url = URL.createObjectURL(blob);
    chatAttachmentUrlCache.set(attachmentId, url);
    return url;
  });
}

type SessionFileItem = {
  source: 'workspace' | 'attachment';
  key: string;
  name: string;
  meta: string;
  size: number;
  path?: string;
  attachmentId?: string;
};

function formatBytesLabel(size: number): string {
  if (size >= 1024 * 1024) return (size / (1024 * 1024)).toFixed(1) + ' MB';
  if (size >= 1024) return Math.round(size / 1024) + ' KB';
  return size + ' B';
}

function agentTaskStatusLabel(status: string): string {
  return ({
    queued: '排队中',
    running: '运行中',
    cancelling: '停止中',
    cancelled: '已停止',
    interrupted: '已中断',
    done: '完成',
    failed: '失败'
  } as Record<string, string>)[status] ?? status;
}

/** 消息里的图片缩略图：重载会话后仍按附件 id 回取，不把 base64 写进历史。 */
function QaAttachmentThumb({
  attachmentId,
  fileName,
  aiSource: aiSourceProp,
  onOpen
}: {
  attachmentId: string;
  fileName: string;
  aiSource?: NoteAssetAiSource;
  onOpen?(attachmentId: string): void;
}): JSX.Element {
  const [url, setUrl] = useState('');
  const [missing, setMissing] = useState(false);
  const aiSource = aiSourceProp ?? chatAttachmentAiCache.get(attachmentId) ?? undefined;
  useEffect(() => {
    let disposed = false;
    setMissing(false);
    const pending = chatAttachmentUrl(attachmentId);
    if (pending) {
      void pending.then((value) => {
        if (!disposed) setUrl(value);
      }).catch(() => {
        if (!disposed) setMissing(true);
      });
    }
    return () => { disposed = true; };
  }, [attachmentId]);
  return url
    ? (
      <button
        type="button"
        className={'kr-qa__msg-image' + (aiSource ? ' has-ai-source' : '')}
        title={
          aiSource
            ? `${fileName} · 图片容器元数据含 AI 生成/合成标识（${aiSource.sources.join('、')}${
                aiSource.producer ? ` · ${aiSource.producer}` : ''
              }）`
            : fileName
        }
        onClick={() => onOpen?.(attachmentId)}
      >
        <img src={url} alt={fileName} />
        {aiSource ? (
          <span className="kr-ai-image-badge" aria-label="该图片容器元数据含 AI 生成或合成标识">
            含 AI 图片
          </span>
        ) : null}
      </button>
    )
    : missing
      ? <span className="kr-qa__msg-image is-missing">图片已删除</span>
    : <span className="kr-qa__msg-image is-loading">{fileName}</span>;
}

type SessionItem = { id: string; title: string; updatedAt?: string };
type ToolEventItem = { id: string; title: string; status: string };
type StorageScope = 'reader' | 'workspace';

/** 本机存储沿用既有 `pi` 命名空间，升级后历史会话与偏好仍可读回。 */
const PI_STORAGE_NAMESPACE = 'pi';

function storageNames(scope: StorageScope, domain?: string) {
  // 同一 scope 下不同入口（研究助手 / 写作助手）使用不同 domain：会话列表、历史、
  // 模型偏好完全隔离，避免写作助手恢复到研究助手的最近会话。
  const base = scope === 'workspace' ? 'studianda.workspaceAgent' : 'studianda.qa';
  const namespaced = domain ? base + '.' + domain : base;
  return {
    binding: base + '.docSessions.',
    history: base + '.history.',
    citations: base + '.citations.',
    titles: base + '.titles.',
    /**
     * 只有「会话列表」按 domain 隔离：阅读伙伴每个文献一个 domain，列表里
     * 不会再混入其他文献的会话。历史/标题仍按 sessionId 存（全局），
     * 否则切到新 domain 后旧会话的历史会读不出来。
     */
    sessions: namespaced + '.sessionList.'
  };
}

function readTitles(names: ReturnType<typeof storageNames>): Record<string, string> {
  return readMap(names.titles + PI_STORAGE_NAMESPACE);
}
function writeTitle(names: ReturnType<typeof storageNames>, sessionId: string, title: string): void {
  const map = readTitles(names); map[sessionId] = title; writeMap(names.titles + PI_STORAGE_NAMESPACE, map);
}

function readMap(key: string): Record<string, string> {
  try { const raw = localStorage.getItem(key); const parsed = raw ? JSON.parse(raw) as unknown : null; return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, string> : {}; } catch { return {}; }
}
function writeMap(key: string, map: Record<string, string>): void { try { localStorage.setItem(key, JSON.stringify(map)); } catch { /* ignore */ } }
function citationMapKey(names: ReturnType<typeof storageNames>, sessionId: string): string {
  return names.citations + PI_STORAGE_NAMESPACE + '.' + sessionId;
}
/**
 * 工具来源缓存与消息引用表分开保存：
 * 消息引用表会按正文 citationIds 做 GC，但模型仍可能跨轮引用「已经在工具里返回、
 * 尚未写进某条回答」的旧锚点（尤其是上一轮在工具调用后失败/被内容审核拦截时）。
 */
function citationCacheKey(names: ReturnType<typeof storageNames>, sessionId: string): string {
  return names.citations + PI_STORAGE_NAMESPACE + '.cache.' + sessionId;
}
function parseCitationMap(raw: string | null): CitationMap {
  try {
    const parsed = raw ? JSON.parse(raw) as Partial<CitationMap> | null : null;
    if (!parsed || parsed.version !== 1 || !parsed.byId || typeof parsed.byId !== 'object') return emptyCitationMap();
    return { version: 1, byId: parsed.byId as CitationMap['byId'] };
  } catch { return emptyCitationMap(); }
}
function readCitationMap(names: ReturnType<typeof storageNames>, sessionId: string): CitationMap {
  try { return parseCitationMap(localStorage.getItem(citationMapKey(names, sessionId))); } catch { return emptyCitationMap(); }
}
function writeCitationMap(names: ReturnType<typeof storageNames>, sessionId: string, map: CitationMap): void {
  try { localStorage.setItem(citationMapKey(names, sessionId), JSON.stringify(map)); } catch { /* ignore */ }
}
function readCitationCache(names: ReturnType<typeof storageNames>, sessionId: string): CitationMap {
  try { return parseCitationMap(localStorage.getItem(citationCacheKey(names, sessionId))); } catch { return emptyCitationMap(); }
}
function writeCitationCache(names: ReturnType<typeof storageNames>, sessionId: string, map: CitationMap): void {
  try { localStorage.setItem(citationCacheKey(names, sessionId), JSON.stringify(map)); } catch { /* ignore */ }
}
function readHistory(names: ReturnType<typeof storageNames>, sessionId: string): Message[] {
  if (!sessionId) return [];
  try {
    const key = names.history + PI_STORAGE_NAMESPACE + '.' + sessionId;
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) as unknown : null;
    if (!Array.isArray(parsed)) return [];
    const stored = parsed
      .filter((item): item is Message => Boolean(item) && typeof item === 'object' && typeof (item as Message).text === 'string')
      .slice(-50)
      // 旧版本把抓取正文写进了历史；读回时一并剥离。
      .map((item) => {
        const base = item.citations ? { ...item, citations: stripFetchedText(item.citations) } : item;
        // 老消息可能没有 id：补一个稳定 id，跨会话记忆按 id 幂等写入。
        return base.id ? base : { ...base, id: newMessageId() };
      });
    const map = readCitationMap(names, sessionId);
    const cache = readCitationCache(names, sessionId);
    const resolved = resolveMessages(stored, map);
    // 旧消息的 citationIds 可能只保留了当时「已写进回答」的锚点；模型后续仍可能引用
    // 同一会话里工具返回、但被消息级 GC 清掉的来源。用会话级来源缓存补回正文里
    // 出现却不在消息引用表里的锚点，避免旧消息在更新后仍显示「找不到」。
    const messages = resolved.map((message) => {
      if (message.role !== 'assistant') return message;
      const existing = Array.isArray(message.citations) ? message.citations : [];
      const have = new Set(existing.map((citation) => citation.anchorId).filter((id): id is string => Boolean(id)));
      const recovered = citedAnchorIdsInText(message.text)
        .filter((anchorId) => !have.has(anchorId) && cache.byId[anchorId])
        .map((anchorId) => cache.byId[anchorId]!);
      if (recovered.length === 0) return message;
      return { ...message, citations: [...existing, ...recovered] };
    });
    // 懒迁移：旧消息内嵌 citations，或旧数据里仍有抓取正文时，重写一次历史。
    const hadLegacyCitations = stored.some((item) => Array.isArray(item.citations) && item.citations.length > 0);
    const hadBodyText = stored.some((item) =>
      Array.isArray(item.citations) && item.citations.some((citation) => isWebCitation(citation) && Boolean(citation.fetchedText))
    );
    if (hadLegacyCitations || hadBodyText) writeHistory(names, sessionId, messages);
    return messages;
  } catch { return []; }
}
function writeHistory(names: ReturnType<typeof storageNames>, sessionId: string, messages: Message[]): void {
  if (!sessionId) return;
  try {
    const stored = messages.slice(-50);
    const existing = readCitationMap(names, sessionId);
    const normalized = normalizeMessages(stored, existing);
    const map = gcCitationMap(normalized.messages, normalized.map);
    writeCitationMap(names, sessionId, map);
    localStorage.setItem(names.history + PI_STORAGE_NAMESPACE + '.' + sessionId, JSON.stringify(normalized.messages));
  } catch { /* ignore */ }
}

/* ---- 会话列表 / 工具调用 / 进行中标记：切走页面再回来时恢复现场，避免“像中断了” ---- */
function readSessionList(names: ReturnType<typeof storageNames>): SessionItem[] {
  try {
    const raw = localStorage.getItem(names.sessions + PI_STORAGE_NAMESPACE);
    const parsed = raw ? JSON.parse(raw) as unknown : null;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is SessionItem => Boolean(item) && typeof item === 'object' && typeof (item as SessionItem).id === 'string' && Boolean((item as SessionItem).id))
      .map((item) => ({ id: item.id, title: typeof item.title === 'string' && item.title ? item.title : '未命名会话', ...(item.updatedAt ? { updatedAt: item.updatedAt } : {}) }))
      .slice(0, 50);
  } catch { return []; }
}
function writeSessionList(names: ReturnType<typeof storageNames>, items: SessionItem[]): void {
  try { localStorage.setItem(names.sessions + PI_STORAGE_NAMESPACE, JSON.stringify(items.slice(0, 50))); } catch { /* ignore */ }
}
/** 合并会话列表：保留本机历史 + 新产生的会话，按更新时间倒序、按 id 去重。 */
function mergeSessionItems(...groups: SessionItem[][]): SessionItem[] {
  const byId = new Map<string, SessionItem>();
  for (const group of groups) {
    for (const item of group) {
      if (!item?.id) continue;
      const previous = byId.get(item.id);
      const genericTitle = /^(新会话|未命名会话|当前会话)$/.test(item.title);
      byId.set(item.id, {
        id: item.id,
        title: genericTitle && previous?.title ? previous.title : (item.title || previous?.title || '未命名会话'),
        ...(item.updatedAt ?? previous?.updatedAt ? { updatedAt: item.updatedAt ?? previous?.updatedAt } : {})
      });
    }
  }
  return [...byId.values()]
    .sort((left, right) => (Date.parse(right.updatedAt ?? '') || 0) - (Date.parse(left.updatedAt ?? '') || 0))
    .slice(0, 50);
}
/** 连接/重连时优先恢复的旧会话：绑定文献 / 当前会话之后，取最近有更新的已存会话，而不是每次新建。 */
export function mostRecentSessionId(items: readonly { id: string; updatedAt?: string }[]): string {
  return [...items]
    .filter((item) => typeof item.id === 'string' && item.id)
    .sort((left, right) => (Date.parse(right.updatedAt ?? '') || 0) - (Date.parse(left.updatedAt ?? '') || 0))[0]?.id ?? '';
}
function activityKey(sessionId: string, kind: 'inflight' | 'tools'): string {
  return 'studianda.qa.activity.' + kind + '.' + PI_STORAGE_NAMESPACE + '.' + sessionId;
}
interface InflightMarker { id: string; startedAt: number; question: string }
function readInflight(sessionId: string): InflightMarker | null {
  if (!sessionId) return null;
  try {
    const raw = localStorage.getItem(activityKey(sessionId, 'inflight'));
    const parsed = raw ? JSON.parse(raw) as unknown : null;
    if (!parsed || typeof parsed !== 'object') return null;
    const marker = parsed as Partial<InflightMarker>;
    if (typeof marker.startedAt !== 'number' || !Number.isFinite(marker.startedAt)) return null;
    return { id: typeof marker.id === 'string' ? marker.id : '', startedAt: marker.startedAt, question: typeof marker.question === 'string' ? marker.question : '' };
  } catch { return null; }
}
function writeInflight(sessionId: string, marker: InflightMarker): void {
  if (!sessionId) return;
  try { localStorage.setItem(activityKey(sessionId, 'inflight'), JSON.stringify(marker)); } catch { /* ignore */ }
}
function clearInflight(sessionId: string, id?: string): void {
  if (!sessionId) return;
  try {
    if (id) {
      const current = readInflight(sessionId);
      if (current && current.id && current.id !== id) return;
    }
    localStorage.removeItem(activityKey(sessionId, 'inflight'));
  } catch { /* ignore */ }
}
function readToolEvents(sessionId: string): ToolEventItem[] {
  if (!sessionId) return [];
  try {
    const raw = localStorage.getItem(activityKey(sessionId, 'tools'));
    const parsed = raw ? JSON.parse(raw) as unknown : null;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is ToolEventItem => Boolean(item) && typeof item === 'object' && typeof (item as ToolEventItem).id === 'string')
      .map((item) => ({ id: item.id, title: typeof item.title === 'string' ? item.title : '工具', status: typeof item.status === 'string' ? item.status : 'done' }))
      .slice(-30);
  } catch { return []; }
}
function writeToolEvents(sessionId: string, events: ToolEventItem[]): void {
  if (!sessionId) return;
  try { localStorage.setItem(activityKey(sessionId, 'tools'), JSON.stringify(events.slice(-30))); } catch { /* ignore */ }
}
/* ---- 会话级模型绑定：同一个内置助手会话在阅读伙伴和 Agent 页共用 ---- */
const SESSION_MODEL_PREFIX = 'studianda.chat.sessionModels.';
const DRAFT_MODEL_PREFIX = 'studianda.chat.draftModel.';

function readSessionModels(): Record<string, string> {
  try {
    const raw = localStorage.getItem(SESSION_MODEL_PREFIX + PI_STORAGE_NAMESPACE);
    const parsed = raw ? JSON.parse(raw) as unknown : null;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? Object.fromEntries(Object.entries(parsed as Record<string, unknown>).filter(([, value]) => typeof value === 'string')) as Record<string, string>
      : {};
  } catch { return {}; }
}

function readSessionModel(sessionId: string): string {
  if (!sessionId) return '';
  return readSessionModels()[sessionId] ?? '';
}

function writeSessionModel(sessionId: string, profileId: string): void {
  if (!sessionId || !profileId) return;
  try {
    const map = readSessionModels();
    map[sessionId] = profileId;
    localStorage.setItem(SESSION_MODEL_PREFIX + PI_STORAGE_NAMESPACE, JSON.stringify(map));
  } catch { /* ignore */ }
}

function removeSessionModel(sessionId: string): void {
  if (!sessionId) return;
  try {
    const map = readSessionModels();
    delete map[sessionId];
    localStorage.setItem(SESSION_MODEL_PREFIX + PI_STORAGE_NAMESPACE, JSON.stringify(map));
  } catch { /* ignore */ }
}

function readDraftModel(): string {
  try { return localStorage.getItem(DRAFT_MODEL_PREFIX + PI_STORAGE_NAMESPACE) ?? ''; } catch { return ''; }
}

function writeDraftModel(profileId: string): void {
  try {
    if (profileId) localStorage.setItem(DRAFT_MODEL_PREFIX + PI_STORAGE_NAMESPACE, profileId);
    else localStorage.removeItem(DRAFT_MODEL_PREFIX + PI_STORAGE_NAMESPACE);
  } catch { /* ignore */ }
}

const SESSION_THINKING_PREFIX = 'studianda.chat.sessionThinking.';
const DRAFT_THINKING_PREFIX = 'studianda.chat.draftThinking.';

function readSessionThinkings(): Record<string, string> {
  try {
    const raw = localStorage.getItem(SESSION_THINKING_PREFIX + PI_STORAGE_NAMESPACE);
    const parsed = raw ? JSON.parse(raw) as unknown : null;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? Object.fromEntries(Object.entries(parsed as Record<string, unknown>).filter(([, value]) => typeof value === 'string')) as Record<string, string>
      : {};
  } catch { return {}; }
}

function readSessionThinking(sessionId: string): string {
  if (!sessionId) return '';
  return readSessionThinkings()[sessionId] ?? '';
}

function writeSessionThinking(sessionId: string, value: string): void {
  if (!sessionId) return;
  try {
    const map = readSessionThinkings();
    if (value) map[sessionId] = value;
    else delete map[sessionId];
    localStorage.setItem(SESSION_THINKING_PREFIX + PI_STORAGE_NAMESPACE, JSON.stringify(map));
  } catch { /* ignore */ }
}

function readDraftThinking(): string {
  try { return localStorage.getItem(DRAFT_THINKING_PREFIX + PI_STORAGE_NAMESPACE) ?? ''; } catch { return ''; }
}

function writeDraftThinking(value: string): void {
  try {
    if (value) localStorage.setItem(DRAFT_THINKING_PREFIX + PI_STORAGE_NAMESPACE, value);
    else localStorage.removeItem(DRAFT_THINKING_PREFIX + PI_STORAGE_NAMESPACE);
  } catch { /* ignore */ }
}

type TurnSearchPlan = {
  need: 'yes' | 'no' | 'optional';
  reason: string;
  queries: string[];
  freshness: 'any' | 'week' | 'month' | 'year';
};

const SESSION_ANSWER_MODE_PREFIX = 'studianda.chat.answerMode.';
const DRAFT_ANSWER_MODE_PREFIX = 'studianda.chat.answerModeDraft.';

function readAnswerModeMap(): Record<string, string> {
  try {
    const raw = localStorage.getItem(SESSION_ANSWER_MODE_PREFIX + PI_STORAGE_NAMESPACE);
    const parsed = raw ? JSON.parse(raw) as unknown : null;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? Object.fromEntries(Object.entries(parsed as Record<string, unknown>).filter(([, value]) => typeof value === 'string')) as Record<string, string>
      : {};
  } catch { return {}; }
}

function readAnswerMode(sessionId: string): AnswerMode {
  const value = sessionId ? readAnswerModeMap()[sessionId] : '';
  return isAnswerMode(value) ? value : 'auto';
}

function writeAnswerMode(sessionId: string, mode: AnswerMode): void {
  try {
    if (sessionId) {
      const map = readAnswerModeMap();
      map[sessionId] = mode;
      localStorage.setItem(SESSION_ANSWER_MODE_PREFIX + PI_STORAGE_NAMESPACE, JSON.stringify(map));
    } else {
      localStorage.setItem(DRAFT_ANSWER_MODE_PREFIX + PI_STORAGE_NAMESPACE, mode);
    }
  } catch { /* ignore */ }
}

function readDraftAnswerMode(): AnswerMode {
  try {
    const value = localStorage.getItem(DRAFT_ANSWER_MODE_PREFIX + PI_STORAGE_NAMESPACE);
    return isAnswerMode(value) ? value : 'auto';
  } catch { return 'auto'; }
}

function writeDraftAnswerMode(mode: AnswerMode): void {
  try { localStorage.setItem(DRAFT_ANSWER_MODE_PREFIX + PI_STORAGE_NAMESPACE, mode); } catch { /* ignore */ }
}

const SESSION_WEB_SEARCH_PREFIX = 'studianda.chat.webSearch.';
const DRAFT_WEB_SEARCH_PREFIX = 'studianda.chat.webSearchDraft.';

function isWebSearchMode(value: unknown): value is WebSearchMode {
  return value === 'auto' || value === 'off' || value === 'on';
}

function readWebSearchMap(): Record<string, string> {
  try {
    const raw = localStorage.getItem(SESSION_WEB_SEARCH_PREFIX + PI_STORAGE_NAMESPACE);
    const parsed = raw ? JSON.parse(raw) as unknown : null;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? Object.fromEntries(Object.entries(parsed as Record<string, unknown>).filter(([, value]) => typeof value === 'string')) as Record<string, string>
      : {};
  } catch { return {}; }
}

function readWebSearchMode(sessionId: string): WebSearchMode {
  const value = sessionId ? readWebSearchMap()[sessionId] : '';
  return isWebSearchMode(value) ? value : 'auto';
}

function writeWebSearchMode(sessionId: string, mode: WebSearchMode): void {
  try {
    if (sessionId) {
      const map = readWebSearchMap();
      map[sessionId] = mode;
      localStorage.setItem(SESSION_WEB_SEARCH_PREFIX + PI_STORAGE_NAMESPACE, JSON.stringify(map));
    } else {
      localStorage.setItem(DRAFT_WEB_SEARCH_PREFIX + PI_STORAGE_NAMESPACE, mode);
    }
  } catch { /* ignore */ }
}

function readDraftWebSearchMode(): WebSearchMode {
  try {
    const value = localStorage.getItem(DRAFT_WEB_SEARCH_PREFIX + PI_STORAGE_NAMESPACE);
    return isWebSearchMode(value) ? value : 'auto';
  } catch { return 'auto'; }
}

function removeSessionAnswerMode(sessionId: string): void {
  if (!sessionId) return;
  try {
    const map = readAnswerModeMap();
    delete map[sessionId];
    localStorage.setItem(SESSION_ANSWER_MODE_PREFIX + PI_STORAGE_NAMESPACE, JSON.stringify(map));
  } catch { /* ignore */ }
}

const SESSION_ALLOW_PREFIX = 'studianda.chat.sessionAllowed.';

function readSessionAllowed(sessionId: string): string[] {
  if (!sessionId) return [];
  try {
    const raw = localStorage.getItem(SESSION_ALLOW_PREFIX + PI_STORAGE_NAMESPACE);
    const parsed = raw ? JSON.parse(raw) as unknown : null;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
    const list = (parsed as Record<string, unknown>)[sessionId];
    return Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string') : [];
  } catch { return []; }
}

function writeSessionAllowed(sessionId: string, list: string[]): void {
  if (!sessionId) return;
  try {
    const raw = localStorage.getItem(SESSION_ALLOW_PREFIX + PI_STORAGE_NAMESPACE);
    const parsed = raw ? JSON.parse(raw) as unknown : null;
    const map = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? { ...(parsed as Record<string, unknown>) }
      : {};
    map[sessionId] = list;
    localStorage.setItem(SESSION_ALLOW_PREFIX + PI_STORAGE_NAMESPACE, JSON.stringify(map));
  } catch { /* ignore */ }
}

function removeSessionPermissionState(sessionId: string): void {
  if (!sessionId) return;
  try {
    const raw = localStorage.getItem(SESSION_ALLOW_PREFIX + PI_STORAGE_NAMESPACE);
    const parsed = raw ? JSON.parse(raw) as unknown : null;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const map = { ...(parsed as Record<string, unknown>) };
      delete map[sessionId];
      localStorage.setItem(SESSION_ALLOW_PREFIX + PI_STORAGE_NAMESPACE, JSON.stringify(map));
    }
  } catch { /* ignore */ }
}

export function QaChatPanel({
  adapter,
  api,
  context,
  documentNames,
  onOpenPage,
  onOpenCitation,
  onOpenWebCitation,
  storageScope = 'reader',
  sessionSidebar = false,
  inlineScopeApproval = true,
  projectContext = null,
  onConversationChange,
  onClearContext,
  onQuoteConsumed,
  getExtraContext,
  writingSuggestions,
  writingEmptyHint,
  onInsertOutline,
  onActiveSessionChange,
  sessionDomain,
  getAiUseTarget,
  onAiUseEventRecorded,
  referenceVariant: referenceVariantProp,
  seedReferences,
  onReferenceSeedConsumed
}: {
  adapter: RuntimeAdapter;
  /** 联网搜索设置/轮次上下文；未提供时不写 turn-context（宿主不支持时）。 */
  api?: ApiClient;
  context: ReadingContext | null;
  /** 文献 id → 标题：引用预览/来源列表用可读标题，避免直接显示 id。 */
  documentNames?: Record<string, string>;
  onOpenPage?(page: number): void;
  onOpenCitation?(page: number, quote: string, lineStart?: number, lineEnd?: number, hint?: string, wholePage?: boolean): void;
  onOpenWebCitation?(url: string): void;
  storageScope?: StorageScope;
  /** 新建/切换/删除会话时触发；Agent 页据此清空当前会话的旧授权。 */
  onConversationChange?(): void;
  /** 研究助手页显示左侧会话历史栏。 */
  sessionSidebar?: boolean;
  /** 阅读伙伴在聊天区显示 scope 审批浮层（研究助手已有侧栏，传 false）。 */
  inlineScopeApproval?: boolean;
  /** 研究助手当前带入的项目上下文。 */
  projectContext?: { id: string; name: string } | null;
  /** 清除当前文献/选区上下文。 */
  onClearContext?(): void;
  /**
   * 当前选文上下文已被消费或关闭（方案 B）：选文随消息发出后收起选文卡，
   * 点 × 关闭卡片也视为放弃本次选文。上层据此清掉 context.quote；之后同一段
   * 文字再次被选中并「提问」时，quote 从空变为文本，选文卡会重新出现。
   */
  onQuoteConsumed?(): void;
  /** 写作助手：每轮发送时追加的当前稿件上下文（由写作视图读取最新草稿生成）。 */
  getExtraContext?(): string | null;
  /** 写作助手：空会话时的预设提问（例如「参考知识库拟定提纲」）。 */
  writingSuggestions?: string[];
  writingEmptyHint?: string;
  /** 写作助手：把一条 Markdown 提纲回答插入当前稿纸。 */
  onInsertOutline?(text: string): void;
  /** 学习计时：仅顶级研究助手透传；有实际消息的会话才算，空会话/新建报 null。 */
  onActiveSessionChange?(sessionId: string | null): void;
  /** 会话存储域名：同一 scope 下不同入口各自隔离（研究助手 / 写作助手不共享会话）。 */
  sessionDomain?: string;
  /** 写作助手：发送时绑定当前稿件；仅在该稿件上下文中展示论证建议卡时写入本稿 AI 使用账本。 */
  getAiUseTarget?(): ArgumentAdviceLedgerTarget | null;
  /** 本稿 AI 使用账本新增事件后的通知（用于上层刷新缓存）。 */
  onAiUseEventRecorded?(writingId: string): void;
  /** 输入框 @ 引用选择器的场景（阅读伙伴 / 研究助手 / 写作助手）。 */
  referenceVariant?: AgentReferenceVariant;
  /** 外部（如批注/笔记卡片上的「提问」）预置到输入框的引用条目。 */
  seedReferences?: AgentReference[];
  onReferenceSeedConsumed?(): void;
}): JSX.Element {
  const names = storageNames(storageScope, sessionDomain);
  const referenceVariant: AgentReferenceVariant =
    referenceVariantProp ?? (sessionDomain === 'writing' ? 'writing' : context ? 'reader' : 'research');
  // 消息里的图片缩略图需要按附件 id 回取字节（不把 base64 写进历史）。
  chatAttachmentApi = api;
  // 首次进入且没有任何历史选择时弹出接入向导；跳过或完成后再不打扰。
  const [setupOpen, setSetupOpen] = useState<boolean>(() => !hasSavedRuntimeChoice() && !isAgentSetupDismissed());
  const [sessionMenuOpen, setSessionMenuOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  /** 本轮通过 @ / 快捷入口选中的参考资料（输入框上方的独立名称块）。 */
  const [selectedReferences, setSelectedReferences] = useState<AgentReference[]>([]);
  const [referencePickerOpen, setReferencePickerOpen] = useState(false);
  const [referenceDialog, setReferenceDialog] = useState<{
    kind: AgentReferenceDialogKind;
    initialTab?: AgentReferenceTab;
  } | null>(null);
  /** 当前点开了详情弹窗的引用块 key；空串 = 没有展开。 */
  const [referenceDetailKey, setReferenceDetailKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [stream, setStream] = useState('');
  const [notice, setNotice] = useState('');
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [sessions, setSessions] = useState<SessionItem[]>(() => {
    const list = readSessionList(names);
    // 阅读伙伴：会话列表按文献隔离（sessionDomain=doc:<id>）。旧版本只有
    // 「文献 → 最近会话」绑定，这里把绑定过的会话补进列表，历史才看得到。
    if (storageScope === 'reader' && context?.documentId) {
      const bound = readMap(names.binding + PI_STORAGE_NAMESPACE)[context.documentId];
      if (bound && !list.some((item) => item.id === bound)) {
        return [
          { id: bound, title: readTitles(names)[bound] || '当前会话' },
          ...list
        ];
      }
    }
    return list;
  });
  const [activeSessionId, setActiveSessionId] = useState('');
  const activeSessionLearningRef = useRef(onActiveSessionChange);
  activeSessionLearningRef.current = onActiveSessionChange;
  const activeLearningSessionId =
    onActiveSessionChange && activeSessionId && (messages.length > 0 || busy)
      ? activeSessionId
      : null;
  useEffect(() => {
    activeSessionLearningRef.current?.(activeLearningSessionId);
    return () => activeSessionLearningRef.current?.(null);
  }, [activeLearningSessionId]);
  /** 上一轮在切走页面时仍在生成：回来先恢复现场并显示“仍在生成”，完成后自动刷新。 */
  const [resumedInflight, setResumedInflight] = useState(false);
  const [modelLabel, setModelLabel] = useState('');
  const [modelProfiles, setModelProfiles] = useState<ModelProfileRecord[]>([]);
  const [modelProviders, setModelProviders] = useState<ModelProviderRecord[]>([]);
  const [activeModelId, setActiveModelId] = useState('');
  const [defaultModelId, setDefaultModelId] = useState('');
  const [thinking, setThinking] = useState('medium');
  const [answerMode, setAnswerMode] = useState<AnswerMode>('auto');
  const [webSearchMode, setWebSearchMode] = useState<WebSearchMode>('auto');
  const [webSearchReady, setWebSearchReady] = useState(false);
  /** 本次连接是否已启用模型服务商服务端联网工具（由主进程按当前模型/协议决定）。 */
  const [webSearchNative, setWebSearchNative] = useState(false);
  const webSearchNativeRef = useRef(false);
  /** 已配置高级模式、但当前连接没有启用时的可见说明（避免用户不知道联网被关闭，也避免静默切换计费路径）。 */
  const [webSearchNativeIssue, setWebSearchNativeIssue] = useState('');
  const [dismissedWebSearchIssue, setDismissedWebSearchIssue] = useState('');
  const [tuningOpen, setTuningOpen] = useState(false);
  const [pendingSwitch, setPendingSwitch] = useState<{ kind: 'model' | 'thinking'; value: string } | null>(null);
  const [modelReady, setModelReady] = useState(false);
  const [renamingId, setRenamingId] = useState('');
  const [renameDraft, setRenameDraft] = useState('');
  const [toolEvents, setToolEvents] = useState<ToolEventItem[]>([]);
  const [scopeGrants, setScopeGrants] = useState<AgentGrantInfo[]>([]);
  const [scopeBusyId, setScopeBusyId] = useState('');
  const [ocrRequests, setOcrRequests] = useState<AgentOcrRequestInfo[]>([]);
  const [ocrBusyId, setOcrBusyId] = useState('');
  const [ocrNotices, setOcrNotices] = useState<AgentOcrRequestInfo[]>([]);
  const handledOcrRef = useRef<Set<string>>(new Set());
  const [projectDismissed, setProjectDismissed] = useState(false);
  const [quoteOpen, setQuoteOpen] = useState(false);
  const [composerHeight, setComposerHeight] = useState(96);
  const composerDragRef = useRef<{ startY: number; startHeight: number } | null>(null);
  /**
   * 对话附件：文件先在 Core 里做确定性入库（模板/范文 → 模板库 + 规格；.csl → 样式库；
   * 文本/PDF → 存盘），这里保留 id、类型与路径，模型按需用 files 工具读全文。
   */
  const [chatAttachments, setChatAttachments] = useState<
    Array<{
      id: string;
      fileName: string;
      kind: string;
      textPath?: string;
      /** 图片附件：保留 base64，随本条 prompt 作为图片发送（不进历史）。 */
      imageBase64?: string;
      mimeType?: string;
      aiSource?: NoteAssetAiSource;
      summary: string;
      warnings: string[];
    }>
  >([]);
  const [attachmentBusy, setAttachmentBusy] = useState(false);
  /** 拖拽文件到聊天区时的高亮状态（松开即上传）。 */
  const [dropActive, setDropActive] = useState(false);
  const dropDepthRef = useRef(0);
  /** 当前会话的文件（工作区文件 + 会话附件合并展示，可直接删除）。 */
  const [sessionFiles, setSessionFiles] = useState<SessionFileItem[]>([]);
  const [filesBusy, setFilesBusy] = useState(false);
  const filesRefreshTimer = useRef<number | null>(null);
  /** 后台长任务（jobs）：按会话列出，轮询进度。 */
  const [agentTasks, setAgentTasks] = useState<AgentTaskInfo[]>([]);
  const attachmentInputRef = useRef<HTMLInputElement | null>(null);
  const [piStatus, setPiStatus] = useState<{ version: string } | null>(null);
  const [installing, setInstalling] = useState(false);
  const [installProgress, setInstallProgress] = useState<PiInstallProgress | null>(null);
  const [activity, setActivity] = useState('');
  const [permission, setPermission] = useState<{
    id: string;
    method?: string;
    title: string;
    message?: string;
    options?: Array<{ id: string; name: string }>;
    /** 自动批准模式：checking=正在对照用户要求判断；review=未通过/无法判定，已展示理由待用户决定。 */
    autoState?: 'checking' | 'review';
    reviewReason?: string;
  } | null>(null);
  const [pendingPermissionMode, setPendingPermissionMode] = useState<AgentPermissionMode | null>(null);
  const [scopeContinuationTick, setScopeContinuationTick] = useState(0);
  const permissionMode = useAgentPermissionMode();
  const permissionModeRef = useRef(permissionMode);
  permissionModeRef.current = permissionMode;
  const permissionReviewNotes = useAgentPermissionReviewNotes();
  const apiRef = useRef(api);
  apiRef.current = api;
  /** 同步记录当前正在等待/判断的权限 id：避免快速返回的预判在 React 尚未重渲染时被丢弃。 */
  const activePermissionIdRef = useRef('');
  /** 自动批准只对每个 scope grant 尝试一次；切换模式后可重新判定。 */
  const autoHandledGrantsRef = useRef<Set<string>>(new Set());
  const [uiValue, setUiValue] = useState('');
  const streamRef = useRef('');
  const tuningRef = useRef<HTMLDetailsElement>(null);
  /** 当前 assistant 消息的文本缓冲：中间工具调用消息的文本不展示，只展示最终回答。 */
  const pendingAssistantTextRef = useRef('');
  /** 本轮生成是否已被内容安全策略拦截：拦截后不再接收/保存任何输出。 */
  const blockedRef = useRef<GeneratedContentHit | null>(null);
  /** 上次内容安全扫描时的累计长度，避免每个 token 全量扫一遍。 */
  const lastGuardScanRef = useRef(0);
  const guardedAppendRef = useRef<(delta: string) => void>(() => {});
  /** 轮次序号：二次判定异步返回时，避免把上一轮内容追加到新会话里。 */
  const turnSeqRef = useRef(0);
  /** 当前进行中轮次的标记 id；用于区分「本人正在生成」与「切页回来后恢复上一轮」。 */
  const activeTurnRef = useRef('');
  /** 已做过页文本/行号核验的消息 id：同一消息只核验一次，切换会话/刷新不重复。 */
  const verifiedMessageIdsRef = useRef<Set<string>>(new Set());
  /** G6：已经写入 AI 使用账本的「稿件:消息」；防止同一轮重复记账。 */
  const adviceLedgerRecordedRef = useRef<Set<string>>(new Set());
  const citationsRef = useRef<AgentCitation[]>([]);
  const pendingWebReconnectRef = useRef(false);
  const sessionRef = useRef('');
  /** 作者刚点了「新建会话」：下一次连接必须真正新建，不能回退到最近旧会话。 */
  const forceNewSessionRef = useRef(false);
  const autoConnectKeyRef = useRef('');
  const messagesRef = useRef<Message[]>([]);
  messagesRef.current = messages;
  const messageListRef = useRef<HTMLDivElement | null>(null);
  const stickToBottomRef = useRef(true);
  /** 所有会话列表变更都写回本机：切换页面/重挂载后列表不丢。 */
  const updateSessions = (updater: (current: SessionItem[]) => SessionItem[]): void => {
    setSessions((current) => {
      const next = updater(current);
      writeSessionList(names, next);
      return next;
    });
  };
  /** 本面板只连接内置助手（PI）；scope 授权/OCR 请求都按它的 agentName 归类。 */
  const scopeAgentName = storageScope === 'workspace' ? 'pi-workspace' : 'pi';
  const sessionAllowedRef = useRef<string[]>([]);
  const titleRequestRef = useRef<Set<string>>(new Set());

  const upsertToolEvent = (id: string, title: string, status: string): void => {
    if (!id) return;
    setToolEvents((current) => {
      const index = current.findIndex((item) => item.id === id);
      const next = index < 0
        ? [...current.slice(-29), { id, title, status }]
        : (() => {
            const copy = [...current];
            copy[index] = { id, title: title || copy[index]?.title || '工具', status };
            return copy;
          })();
      // 同步落盘：切走页面期间的调用记录，回来时仍能看到（新事件由重挂载后的监听继续补）。
      if (next !== current) writeToolEvents(sessionRef.current, next);
      return next;
    });
  };

  /**
   * 把核验摘要写回指定会话的消息（按 id 定位）。
   * 用户已切到别的会话时只更新该会话的历史，切回来仍然能看到结果；不重复展示、不串会话。
   */
  const applyVerification = (
    messageId: string,
    sessionId: string,
    summary: AnswerVerificationSummary
  ): void => {
    const mergeInto = (list: Message[]): Message[] => {
      const index = list.findIndex((message) => message.id === messageId);
      if (index < 0) return list;
      const target = list[index]!;
      const next = [...list];
      next[index] = { ...target, verification: mergeVerification(target.verification, summary) };
      return next;
    };
    if (sessionId) {
      const stored = readHistory(names, sessionId);
      const updated = mergeInto(stored);
      if (updated !== stored) writeHistory(names, sessionId, updated);
    }
    if (sessionRef.current === sessionId) {
      setMessages((current) => mergeInto(current));
    }
  };

  /**
   * 回答落定后的异步逐字核验：按本轮实际引用的 documentId+page 去重取页文本与行数组，
   * 再用完整 citation 集合跑 validateAnswerContract，把 source_changed / line_mismatch
   * 合并进该消息的 verification。页数据取不到时静默降级为已展示的结构核验。
   */
  const verifyMessagePages = (
    messageId: string,
    sessionId: string,
    answer: string,
    citations: AgentCitation[],
    mode?: ResolvedAnswerMode,
    ledger?: { readPages: PageRead[]; checkProvenance: boolean; pageDocumentId?: string }
  ): void => {
    const client = api;
    if (!client || verifiedMessageIdsRef.current.has(messageId)) return;
    const pages = citedDocumentPageRefs(answer, citations);
    if (pages.length === 0) return;
    verifiedMessageIdsRef.current.add(messageId);
    const webPages = Object.fromEntries(
      citations
        .filter(isWebCitation)
        .filter((citation) => Boolean(citation.fetchedText))
        .map((citation) => [citation.url, citation.fetchedText!])
    );
    void (async () => {
      const pageTexts: Record<string, string> = {};
      const pageLines: Record<string, string[]> = {};
      await Promise.all(pages.map(async ({ documentId, page, checkLines }) => {
        const key = documentId + ':' + page;
        // 页文本用于 source_changed；只有带行号元数据的引文才需要页行数组。
        const reads: Array<Promise<void>> = [
          client.getPageText(documentId, page)
            .then((textRecord) => {
              if (textRecord && typeof textRecord.text === 'string' && textRecord.text.trim()) {
                pageTexts[key] = textRecord.text;
              }
            })
            .catch(() => undefined)
        ];
        if (checkLines) {
          reads.push(
            client.getPageData(documentId, page)
              .then((pageData) => {
                if (pageData && Array.isArray(pageData.lines) && pageData.lines.length > 0) {
                  pageLines[key] = pageData.lines.map((line) => (line && typeof line.text === 'string' ? line.text : ''));
                }
              })
              .catch(() => undefined)
          );
        }
        await Promise.all(reads);
      }));
      if (Object.keys(pageTexts).length === 0 && Object.keys(pageLines).length === 0) return;
      let summary: AnswerVerificationSummary | undefined;
      try {
        const contract = validateAnswerContract({
          text: answer,
          citations,
          pageTexts,
          pageLines,
          semanticSupport: 'rules',
          weakPageRefs: 'on',
          ...(mode ? { answerMode: mode } : {}),
          ...(ledger?.checkProvenance ? { readPages: ledger.readPages } : {}),
          ...(ledger?.pageDocumentId ? { pageDocumentId: ledger.pageDocumentId } : {}),
          ...(Object.keys(webPages).length > 0 ? { webPages } : {})
        });
        summary = verificationSummaryFromContract(contract);
      } catch {
        return;
      }
      if (!summary) return;
      applyVerification(messageId, sessionId, summary);
    })();
  };

  /** 二次判定通过后，把已生成内容按普通回答补回消息列表（不触发标题生成）。 */
  const appendRecoveredAnswer = (text: string, turnId: string): void => {
    const answer = stripAnswerModeMarker(text);
    if (!answer.trim()) return;
    const messageId = newMessageId();
    const sessionId = sessionRef.current;
    const citations = activeCitationsForTurn(turnId);
    const turnReads = activeReadsForTurn(turnId);
    const priorReads = collectReadsFromMessages(messagesRef.current);
    const sessionReads = mergePageReads(priorReads, turnReads);
    const checkProvenance = turnReads.length > 0 || priorReads.length > 0 || Boolean(context);
    const pageDocumentId = pageDocumentIdForValidation(context?.documentId, sessionReads);
    const savedCitations = stripFetchedText(selectSavedCitations(answer, citations));
    const recoveredWebPages = Object.fromEntries(
      citations
        .filter(isWebCitation)
        .filter((citation) => Boolean(citation.fetchedText))
        .map((citation) => [citation.url, citation.fetchedText!])
    );
    // 恢复的片段也按当前契约口径做一次结构核验（弱引用/未读页只提示，不改写原文）。
    const recoveredVerification = verificationSummaryFromContract(validateAnswerContract({
      text: answer,
      citations,
      semanticSupport: 'rules',
      weakPageRefs: 'on',
      ...(checkProvenance ? { readPages: sessionReads } : {}),
      ...(pageDocumentId ? { pageDocumentId } : {}),
      ...(Object.keys(recoveredWebPages).length > 0 ? { webPages: recoveredWebPages } : {})
    }));
    setMessages((current) => {
      const next: Message[] = [
        ...current,
        {
          id: messageId,
          role: 'assistant',
          text: answer,
          citations: savedCitations,
          ...(recoveredVerification ? { verification: recoveredVerification } : {}),
          ...(turnReads.length > 0 ? { reads: turnReads } : {}),
          ...(checkProvenance ? { readLedger: true } : {})
        }
      ];
      if (sessionId) writeHistory(names, sessionId, next);
      return next;
    });
    // 恢复的片段同样补做页文本/行号核验；失败不影响已恢复内容的展示。
    verifyMessagePages(messageId, sessionId, answer, citations, undefined, {
      readPages: sessionReads,
      checkProvenance,
      ...(pageDocumentId ? { pageDocumentId } : {})
    });
  };

  /**
   * 本机规则命中后的第二段：向模型服务商的 moderation 接口复核（始终开启）。
   * 复核判 safe 才恢复已生成内容；判违规或复核不可用时保持拦截。
   */
  const reviewAndMaybeRecover = async (
    hit: GeneratedContentHit,
    text: string,
    turn: number,
    turnId: string
  ): Promise<void> => {
    const reviewer = api?.reviewGeneratedContent;
    if (!reviewer) {
      setNotice(contentGuardNotice(hit) + '（未配置对话模型，无法二次判定）');
      return;
    }
    let result: SafetyReviewResult | null = null;
    try {
      result = await reviewer({ text });
    } catch {
      result = null;
    }
    if (turnSeqRef.current !== turn) return;
    if (result?.verdict === 'safe') {
      // 保持 blockedRef：避免 send() 结束分支再把同一段内容追加一次；下一轮 send 会重置。
      setNotice('模型服务商 moderation 复核未判定违规，已恢复本轮已生成内容；如需完整回答请重新提问。');
      appendRecoveredAnswer(text, turnId);
      return;
    }
    const suffix =
      result?.verdict === 'unsafe'
        ? '（moderation 判定违规）'
        : '（二次判定不可用，按保守策略拦截）';
    setNotice(contentGuardNotice(hit) + suffix);
  };

  /**
   * 接收流式增量：累计后扫描内容安全规则，命中即停止生成并触发二次判定。
   *
   * 本地规则只拦「教人怎么做」的明确违法内容，不是完整内容审核，
   * 不能替代模型服务提供者的审核、处置与报告义务。
   */
  const guardedAppend = (delta: string): void => {
    if (blockedRef.current) return;
    streamRef.current += delta;
    const length = streamRef.current.length;
    // 短回答逐段扫描；长回答每累计 64 字再扫，避免每个 token 全量匹配。
    if (length < 2048 || length - lastGuardScanRef.current >= 64) {
      lastGuardScanRef.current = length;
      const hit = scanGeneratedContent(streamRef.current);
      if (hit) {
        blockedRef.current = hit;
        const buffered = streamRef.current;
        streamRef.current = '';
        setStream('');
        setNotice('检测到敏感内容，已停止生成，正在调用模型服务商 moderation 复核…');
        recordContentGuardEvent(hit, 'stream');
        void adapter.cancelPi?.();
        void reviewAndMaybeRecover(hit, buffered, turnSeqRef.current, activeTurnRef.current);
        return;
      }
    }
    setStream(streamRef.current);
  };
  guardedAppendRef.current = guardedAppend;
  const activeModelProfile = modelProfiles.find((profile) => profile.id === activeModelId);
  const storedThinkingLevels = activeModelProfile?.thinking_levels ?? [];
  const supportsReasoning = Boolean(activeModelProfile?.capabilities.includes('reasoning'))
    && (storedThinkingLevels.length === 0 || storedThinkingLevels.some((level) => level !== 'off'));
  const FALLBACK_THINKING_LEVELS = [
    { value: 'off', label: '关闭' },
    { value: 'low', label: '低' },
    { value: 'medium', label: '中' },
    { value: 'high', label: '高' }
  ];
  const thinkingLabel = (value: string): string => ({
    off: '关闭', minimal: '最低', low: '低', medium: '中', high: '高', xhigh: '很高', max: '最高'
  }[value] ?? value);
  const thinkingLevels: Array<{ value: string; label: string }> = supportsReasoning
    ? (storedThinkingLevels.length > 0
        ? storedThinkingLevels.map((value) => ({ value, label: thinkingLabel(value) }))
        : FALLBACK_THINKING_LEVELS)
    : [];
  const pendingScope = scopeGrants.filter(
    (grant) => grant.agentName === scopeAgentName && grant.status === 'pending'
  );
  const pendingOcr = ocrRequests.filter(
    (request) => request.agentName === scopeAgentName && request.status === 'pending'
  );
  const scopeGrantLabel = (grant: AgentGrantInfo): string => {
    if (grant.projectId) return '项目范围';
    if (grant.documentIds.length === 0) return '整个文献库';
    if (context && grant.documentIds.length === 1 && grant.documentIds[0] === context.documentId) {
      return '当前文献《' + context.name + '》';
    }
    const names = grant.documentIds.map((id) =>
      (context && id === context.documentId ? context.name : undefined) ??
      documentNames?.[id] ??
      id.slice(0, 8)
    );
    const label = names.join('、');
    return label.length > 80 ? label.slice(0, 80) + '…' : label;
  };
  const thinkingValue = thinkingLevels.some((level) => level.value === thinking)
    ? thinking
    : (thinkingLevels.find((level) => level.value === 'medium')?.value ?? thinkingLevels.find((level) => level.value !== 'off')?.value ?? thinkingLevels[0]?.value ?? '');

  /** 指定模型官方档位；模型没存档位时用保守集合。 */
  const levelsForModel = (profileId: string): string[] => {
    const profile = modelProfiles.find((item) => item.id === profileId);
    if (!profile?.capabilities.includes('reasoning')) return [];
    const stored = profile.thinking_levels ?? [];
    return stored.some((level) => level !== 'off') ? stored : ['off', 'low', 'medium', 'high'];
  };

  const normalizeThinking = (value: string, levels: string[]): string => {
    if (!levels.length) return '';
    if (levels.includes(value)) return value;
    return levels.includes('medium') ? 'medium' : (levels.find((level) => level !== 'off') ?? levels[0] ?? '');
  };

  const refreshConnection = async (): Promise<void> => {
    await disconnectCurrent();
    setMessages([]);
    // 保留当前会话：刷新只重连，不新建会话。
    setConnecting(true);
    try {
      const ok = await ensureConnected();
      setNotice(ok ? '已刷新并重新连接' : '刷新失败，请查看上方提示');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    } finally {
      setConnecting(false);
    }
  };

  // 联网搜索设置变更后自动重连：内置助手的 profile/env 只在启动时读取，必须重启会话进程。
  useEffect(() => {
    const handler = (): void => {
      if (!connected) { setNotice('联网设置已更新，下次连接生效'); return; }
      if (busy) {
        pendingWebReconnectRef.current = true;
        setNotice('联网设置已更新，本轮回答结束后自动重连');
        return;
      }
      void refreshConnection();
    };
    window.addEventListener(WEB_SEARCH_CONFIG_CHANGED_EVENT, handler);
    return () => window.removeEventListener(WEB_SEARCH_CONFIG_CHANGED_EVENT, handler);
  }, [connected, busy]);

  useEffect(() => {
    if (busy || !pendingWebReconnectRef.current) return;
    pendingWebReconnectRef.current = false;
    if (connected) void refreshConnection();
  }, [busy, connected]);

  const loadModelCatalog = async (): Promise<void> => {
    if (!adapter.getModelCatalog) { setModelReady(true); return; }
    try {
      const result = await adapter.getModelCatalog();
      const catalog = result.catalog;
      if (!result.ok || !catalog) { setModelReady(true); return; }
      const chatModels = catalog.profiles.filter((profile) => profile.capabilities.includes('chat'));
      setModelProfiles(chatModels);
      setModelProviders(catalog.providers);
      const bindingId = catalog.bindings.chat ?? '';
      setDefaultModelId(bindingId);
      const savedId = activeSessionId
        ? readSessionModel(activeSessionId)
        : readDraftModel();
      const activeId = savedId && chatModels.some((profile) => profile.id === savedId)
        ? savedId
        : bindingId;
      setActiveModelId(activeId);
      const active = chatModels.find((profile) => profile.id === activeId);
      setModelLabel(active ? active.name : '');
    } catch {
      // 模型目录不可用不影响聊天；下拉会只显示「默认模型」。
    } finally {
      setModelReady(true);
    }
  };

  useEffect(() => {
    const element = messageListRef.current;
    if (!element || !stickToBottomRef.current) return;
    element.scrollTop = element.scrollHeight;
  }, [messages, stream, activity, notice]);

  useEffect(() => {
    void loadModelCatalog();
    // 设置页保存服务商/用途分配后回到问答页，重新读一次目录。
    const onFocus = () => void loadModelCatalog();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [adapter]);

  // 设置页需要知道问答面板实际使用的模型：输入框下方的会话模型优先于「用途分配 → 对话」。
  useEffect(() => {
    if (activeModelId) publishActiveChatModelProfileId(activeModelId);
  }, [activeModelId]);

  // 会话切换/首次加载后：优先使用该会话自己的模型；没有记录才回退全局对话绑定。
  useEffect(() => {
    const saved = activeSessionId ? readSessionModel(activeSessionId) : readDraftModel();
    const candidate = saved && modelProfiles.some((profile) => profile.id === saved) ? saved : '';
    const fallback = defaultModelId && modelProfiles.some((profile) => profile.id === defaultModelId)
      ? defaultModelId
      : '';
    const next = candidate || fallback;
    setActiveModelId(next);
    const profile = modelProfiles.find((item) => item.id === next);
    setModelLabel(profile ? profile.name : '');
  }, [activeSessionId, modelProfiles, defaultModelId]);

  // 首次连接拿到 sessionId 后，把当前模型冻结到该会话，之后改全局默认不影响它。
  useEffect(() => {
    if (!activeSessionId || !activeModelId) return;
    if (!modelProfiles.some((profile) => profile.id === activeModelId)) return;
    if (!readSessionModel(activeSessionId)) {
      writeSessionModel(activeSessionId, activeModelId);
    }
  }, [activeSessionId, activeModelId, modelProfiles]);

  // 思考强度同样按会话保存；新会话使用当前草稿值。
  useEffect(() => {
    const saved = activeSessionId ? readSessionThinking(activeSessionId) : readDraftThinking();
    setThinking(saved || 'medium');
  }, [activeSessionId]);

  // 「本会话允许」按会话保存：写一次确认后，同类工具在本会话内不再打扰。
  useEffect(() => {
    sessionAllowedRef.current = activeSessionId ? readSessionAllowed(activeSessionId) : [];
  }, [activeSessionId]);

  // 回答模式按会话保存；新会话使用草稿值。
  useEffect(() => {
    setAnswerMode(activeSessionId ? readAnswerMode(activeSessionId) : readDraftAnswerMode());
  }, [activeSessionId]);

  // 联网三态同样按会话保存。
  useEffect(() => {
    setWebSearchMode(activeSessionId ? readWebSearchMode(activeSessionId) : readDraftWebSearchMode());
  }, [activeSessionId]);

  useEffect(() => {
    if (!activeSessionId) return;
    if (readWebSearchMode(activeSessionId) !== webSearchMode) writeWebSearchMode(activeSessionId, webSearchMode);
  }, [activeSessionId, webSearchMode]);

  // 新会话拿到 sessionId 后冻结当前回答模式。
  useEffect(() => {
    if (!activeSessionId) return;
    if (readAnswerMode(activeSessionId) !== answerMode) writeAnswerMode(activeSessionId, answerMode);
  }, [activeSessionId, answerMode]);

  useEffect(() => {
    setProjectDismissed(false);
  }, [projectContext?.id]);

  // 对话设置浮层：点击框外或按 Esc 自动收起，避免遮挡输入区。
  useEffect(() => {
    const onPointerDown = (event: PointerEvent): void => {
      const element = tuningRef.current;
      if (element?.open && !element.contains(event.target as Node)) setTuningOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      const element = tuningRef.current;
      if (!element?.open) return;
      setTuningOpen(false);
      element.querySelector('summary')?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    // 全局键盘监听必须走宿主作用域包装，避免在 DSH/Web 面板里把 Esc 语义带出应用。
    const removeKeyDown = onHostKeyDown(onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      removeKeyDown();
    };
  }, []);

  // 读取搜索服务状态：未启用/无 key 时不显示联网三态，Core 也会拒绝。
  useEffect(() => {
    let disposed = false;
    void api?.getWebSearchConfig().then((config) => {
      if (disposed) return;
      // 高级模式未生效（当前会话模型与所选服务商不一致）时，回退到同一服务商的普通搜索 API，不切换服务商。
      setWebSearchReady(Boolean(config?.enabled && (webSearchNative || config?.has_key)));
      if (!(config?.enabled && config?.native)) {
        setWebSearchNativeIssue('');
        return;
      }
      const providerKey = config.provider === 'deepseek' ? 'DeepSeek' : config.provider === 'mimo' ? 'MiMo' : String(config.provider || '所选服务商');
      const model = activeModelProfile?.name || modelLabel || '当前会话模型';
      const activeProvider = activeModelProfile ? modelProviders.find((item) => item.id === activeModelProfile.provider_id) : undefined;
      let officialProvider: 'deepseek' | 'mimo' | null = null;
      if (activeProvider) {
        try {
          const host = new URL(activeProvider.base_url).hostname.toLowerCase();
          if (host === 'api.deepseek.com') officialProvider = 'deepseek';
          else if (host === 'api.xiaomimimo.com' || host.endsWith('.xiaomimimo.com')) officialProvider = 'mimo';
        } catch { /* 非法地址按不支持处理 */ }
      }
      const modelIncompatible = Boolean(activeProvider) && (
        config.provider !== officialProvider
        || (config.provider === 'mimo' && activeProvider?.api_type !== 'openai')
      );
      if (!modelIncompatible && !(connected && !webSearchNative)) {
        setWebSearchNativeIssue('');
        return;
      }
      // 回退只允许到「联网设置所选的同一个服务商」的普通搜索 API；缺 Key 时宁可不联网，也不改用其他服务商。
      const fallbackReady = Boolean(config.has_key);
      if (providerKey === 'MiMo') {
        setWebSearchNativeIssue(
          `高级模式未生效：联网设置选择的是 MiMo 服务端联网，但当前会话模型「${model}」不符合条件（需为 MiMo 官方模型且使用 OpenAI Chat Completions 协议）。MiMo 没有独立的搜索 API，无法回退到普通搜索，本次不会联网，也不会改用其他服务商；请切换模型或到「设置 → 联网搜索」调整。`
        );
      } else if (fallbackReady) {
        setWebSearchNativeIssue(
          `高级模式未生效：联网设置选择的是 ${providerKey} 服务端联网，但当前会话模型「${model}」与它不一致或未能启用。已自动回退到 ${providerKey} 普通搜索（仍使用所选 ${providerKey} 服务商，不切换服务商），按搜索用量计费；切回 ${providerKey} 官方模型后自动恢复高级模式。`
        );
      } else {
        setWebSearchNativeIssue(
          `高级模式未生效：联网设置选择的是 ${providerKey} 服务端联网，但当前会话模型「${model}」与它不一致或未能启用；且未配置 ${providerKey} API Key，无法回退到普通搜索。本次不会联网，也不会切换到其他服务商。`
        );
      }
    }).catch(() => { if (!disposed) setWebSearchNativeIssue(''); });
    return () => { disposed = true; };
  }, [api, webSearchNative, connected, modelLabel, activeModelProfile, modelProviders]);

  // 用户关闭提示后保持隐藏；问题消失后重置，下一次真正发生变更时再提示。
  useEffect(() => { if (!webSearchNativeIssue) setDismissedWebSearchIssue(''); }, [webSearchNativeIssue]);

  // 云端识别请求：阅读伙伴在聊天区显示确认卡并处理「识别完成，继续」；
  // 研究助手也有这份轮询（确认卡在右侧栏），但同样需要「识别完成」提示来续接对话。
  useEffect(() => {
    if (!adapter.listAgentOcrRequests) return;
    let disposed = false;
    const load = async (): Promise<void> => {
      try {
        const list = await adapter.listAgentOcrRequests?.();
        if (!disposed) setOcrRequests(list ?? []);
      } catch {
        // 识别确认查询失败不阻塞提问。
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), 2000);
    return () => { disposed = true; window.clearInterval(timer); };
  }, [adapter]);

  // 远端识别在后台完成：给应用内助手一个「让助手继续」的入口（外部 MCP 客户端没有这个入口）。
  useEffect(() => {
    const agent = scopeAgentName;
    const finished = ocrRequests.filter(
      (request) => request.agentName === agent && (request.status === 'done' || request.status === 'failed')
    );
    if (finished.length === 0) return;
    const unseen = finished.filter((request) => !handledOcrRef.current.has(request.id));
    if (unseen.length === 0) return;
    for (const request of unseen) handledOcrRef.current.add(request.id);
    setOcrNotices((current) => [...current, ...unseen.filter((request) => request.status === 'done')]);
    const failed = unseen.find((request) => request.status === 'failed');
    if (failed) setNotice('远端识别失败：' + (failed.errors?.[0]?.message ?? '未知原因'));
  }, [ocrRequests]);

  // 权限批准后的自动续跑通知：只是请求重新检查队列，真正发送要等当前轮次结束。
  useEffect(() => subscribeScopeGrantContinuations(() => setScopeContinuationTick((value) => value + 1)), []);

  // 查询待审批 scope：阅读伙伴直接显示审批卡；所有聊天入口在自动批准/完全开放模式下
  // 都在这里把申请接通，使阻塞中的 Agent 工具调用在批准后立即继续。
  useEffect(() => {
    if (!adapter.listAgentGrants) return;
    let disposed = false;
    const processGrant = async (grant: AgentGrantInfo, mode: AgentPermissionMode): Promise<void> => {
      const label = scopeGrantLabel(grant);
      if (mode === 'full') {
        setAgentPermissionReviewNote(grant.id, null);
        try {
          const result = await adapter.approveAgentGrant?.(grant.id, grant.caps.length > 0 ? grant.caps : ['read']);
          if (result?.ok !== false) recordScopeGrantApproved(grant, label);
          if (!disposed) setNotice(result?.message ?? '已按完全开放模式批准范围');
          const next = await adapter.listAgentGrants?.();
          if (!disposed) setScopeGrants(next ?? []);
        } catch {
          if (!disposed) setNotice('完全开放模式批准范围失败，请人工处理。');
        }
        return;
      }
      const decision = await evaluateAgentPermissionDecision(
        apiRef.current,
        messagesRef.current,
        permissionTargetForScopeGrant(grant, label)
      );
      if (disposed) return;
      const currentMode = permissionModeRef.current;
      if (currentMode === 'manual') {
        // 判定返回前用户已切回手动审批：尊重最新选择，不自动放行，并允许之后再次判定。
        autoHandledGrantsRef.current.delete(grant.id + ':auto');
        setAgentPermissionReviewNote(grant.id, null);
        return;
      }
      if (decision.decision === 'approve' || currentMode === 'full') {
        setAgentPermissionReviewNote(grant.id, null);
        try {
          const result = await adapter.approveAgentGrant?.(grant.id, grant.caps.length > 0 ? grant.caps : ['read']);
          if (result?.ok !== false) recordScopeGrantApproved(grant, label);
          if (!disposed) {
            setNotice((currentMode === 'full' ? '已按完全开放模式批准范围' : decision.reason) + (result?.message ? '；' + result.message : ''));
          }
          const next = await adapter.listAgentGrants?.();
          if (!disposed) setScopeGrants(next ?? []);
        } catch {
          setAgentPermissionReviewNote(grant.id, '自动批准写入失败，请人工确认。');
        }
        return;
      }
      setAgentPermissionReviewNote(grant.id, decision.reason);
      if (inlineScopeApproval) setNotice('未自动批准范围申请：' + decision.reason);
    };
    const load = async (): Promise<void> => {
      try {
        const list = (await adapter.listAgentGrants?.()) ?? [];
        if (disposed) return;
        setScopeGrants(list);
        const mode = permissionModeRef.current;
        if (mode === 'manual') return;
        const agentName = scopeAgentName;
        for (const grant of list) {
          if (grant.agentName !== agentName || grant.status !== 'pending') continue;
          const handledKey = grant.id + ':' + mode;
          if (autoHandledGrantsRef.current.has(handledKey)) continue;
          autoHandledGrantsRef.current.add(handledKey);
          void processGrant(grant, mode);
        }
      } catch {
        // scope 查询失败不阻塞提问。
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), 2000);
    return () => { disposed = true; window.clearInterval(timer); };
  }, [adapter, inlineScopeApproval, context?.documentId]);


  useEffect(() => {
    setQuoteOpen(Boolean(context?.quote));
  }, [context?.documentId, context?.page, context?.quote]);

  const addReference = (reference: AgentReference): void => {
    setSelectedReferences((current) =>
      current.some((item) => item.key === reference.key) ? current : [...current, reference]
    );
  };
  const removeReference = (key: string): void => {
    setSelectedReferences((current) => current.filter((item) => item.key !== key));
    setReferenceDetailKey((current) => (current === key ? '' : current));
  };
  const toggleReference = (reference: AgentReference): void => {
    setSelectedReferences((current) =>
      current.some((item) => item.key === reference.key)
        ? current.filter((item) => item.key !== reference.key)
        : [...current, reference]
    );
  };

  // 批注/笔记卡片上的「提问」会把对应条目作为引用预置进输入框。
  useEffect(() => {
    if (!seedReferences || seedReferences.length === 0) return;
    setSelectedReferences((current) => {
      const known = new Set(current.map((item) => item.key));
      const extra = seedReferences.filter((item) => !known.has(item.key));
      return extra.length > 0 ? [...current, ...extra] : current;
    });
    onReferenceSeedConsumed?.();
    // 只在外部预置发生变化时消费一次；回调身份变化不重复消费。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seedReferences]);

  // 点输入框/面板外关闭 @ 选择面板；Esc 也关闭。
  useEffect(() => {
    if (!referencePickerOpen) return undefined;
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target as Element | null;
      if (target?.closest('.kr-qa__ref-area, .kr-qa__ref-chip-wrap, .kr-qa__at')) return;
      setReferencePickerOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    const removeKeyDown = onHostKeyDown((event) => {
      if (event.key === 'Escape') setReferencePickerOpen(false);
    });
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      removeKeyDown();
    };
  }, [referencePickerOpen]);

  // 点引用块之外的区域收起详情卡。
  useEffect(() => {
    if (!referenceDetailKey) return undefined;
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target as Element | null;
      if (target?.closest('.kr-qa__ref-chip-wrap')) return;
      setReferenceDetailKey('');
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    const removeKeyDown = onHostKeyDown((event) => {
      if (event.key === 'Escape') setReferenceDetailKey('');
    });
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      removeKeyDown();
    };
  }, [referenceDetailKey]);

  // 阅读伙伴可能在独立窗口里渲染：在自己的 document 上装一份 AI 内容复制兜底。
  useEffect(() => installAiCopyGuard(document), []);

  // 官方档位变化后，若当前档位不在支持列表内，落到「中」或第一个非关闭档位。
  useEffect(() => {
    if (!supportsReasoning || !thinkingLevels.length) return;
    if (thinkingLevels.some((level) => level.value === thinking)) return;
    const next = thinkingLevels.find((level) => level.value === 'medium')?.value
      ?? thinkingLevels.find((level) => level.value !== 'off')?.value
      ?? thinkingLevels[0]?.value ?? 'medium';
    setThinking(next);
    if (activeSessionId) writeSessionThinking(activeSessionId, next);
    else writeDraftThinking(next);
  }, [supportsReasoning, storedThinkingLevels.join(','), thinking, activeSessionId]);

  /** 读取内置助手（PI）安装状态；接入向导里装好后也要重新读，避免还停在“未安装”。 */
  const refreshPiStatus = async (): Promise<void> => {
    if (!adapter.getPiStatus) return;
    try {
      const result = await adapter.getPiStatus();
      if (result.ok && result.info) setPiStatus({ version: result.info.version });
    } catch {
      /* 读取失败不改变现有状态 */
    }
  };

  // 发送后立刻把等待占位滚到可见位置：切页回来时列表可能停在旧位置，
  // 用户看不到「正在生成」会误以为卡住。
  useEffect(() => {
    if (!busy) return undefined;
    const list = messageListRef.current;
    if (!list) return undefined;
    const frame = window.requestAnimationFrame(() => {
      list.scrollTop = list.scrollHeight;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [busy, resumedInflight, toolEvents.length]);

  // 会话操作菜单：点外部或 Esc 关闭，避免窄面板里一个浮层挡住输入区。
  useEffect(() => {
    if (!sessionMenuOpen) return undefined;
    const closeOnPointer = (event: PointerEvent): void => {
      const target = event.target;
      if (target instanceof Element && target.closest('.kr-qa__session-menu')) return;
      setSessionMenuOpen(false);
    };
    // 全局 keydown 只能走宿主的 onHostKeyDown（共享包不得直接挂 window 键盘监听）。
    const removeKeyDown = onHostKeyDown((event) => {
      if (event.key === 'Escape') setSessionMenuOpen(false);
    });
    window.addEventListener('pointerdown', closeOnPointer, true);
    return () => {
      window.removeEventListener('pointerdown', closeOnPointer, true);
      removeKeyDown();
    };
  }, [sessionMenuOpen]);

  useEffect(() => {
    void refreshPiStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adapter]);

  useEffect(() => {
    const unsubscribe = adapter.onPiUpdate?.((event) => {
      const update = event as { type?: unknown; toolName?: unknown; toolCallId?: unknown; method?: unknown; id?: unknown; title?: unknown; message?: unknown; options?: unknown; prefill?: unknown; assistantMessageEvent?: { type?: unknown; delta?: unknown } };
      if (update.type === 'tool_execution_start' && typeof update.toolName === 'string') {
        setActivity('工具：' + update.toolName);
        upsertToolEvent(typeof update.toolCallId === 'string' ? update.toolCallId : update.toolName, update.toolName, 'running');
        return;
      }
      if (update.type === 'tool_execution_end') {
        if (typeof update.toolCallId === 'string') upsertToolEvent(update.toolCallId, typeof update.toolName === 'string' ? update.toolName : '工具', 'done');
        const found = citationsFromToolEvent(event, context?.documentId ?? '');
        if (found.length) citationsRef.current = mergeCitations(citationsRef.current, found);
        return;
      }
      if (update.type === 'extension_ui_request') {
        const method = typeof update.method === 'string' ? update.method : '';
        if (method === 'notify') { setNotice(typeof update.message === 'string' ? update.message : ''); return; }
        if (method === 'confirm' || method === 'select' || method === 'input' || method === 'editor') {
          const title = typeof update.title === 'string' ? update.title : AGENT_RUNTIME_NAME.pi + '请求';
          const requestId = typeof update.id === 'string' ? update.id : '';
          const message = typeof update.message === 'string' ? update.message : undefined;
          const prompt = {
            id: requestId,
            method,
            title,
            message,
            options: Array.isArray(update.options) ? update.options.filter((item): item is string => typeof item === 'string').map((name) => ({ id: name, name })) : undefined,
          };
          if (method === 'confirm' && requestId) {
            // 用户曾在手动审批里明确点过“本会话免问”：这是用户本人的一次性授权，继续生效。
            if (sessionAllowedRef.current.includes(title)) {
              void adapter.respondPiUi?.(requestId, { confirmed: true });
              setNotice('已按本会话免问设置允许：' + title);
              return;
            }
            const mode = permissionModeRef.current;
            if (mode === 'full') {
              void adapter.respondPiUi?.(requestId, { confirmed: true });
              setNotice('已按完全开放模式允许：' + title);
              return;
            }
            if (mode === 'auto') {
              activePermissionIdRef.current = requestId;
              setPermission({ ...prompt, autoState: 'checking' });
              void (async () => {
                const decision = await evaluateAgentPermissionDecision(
                  apiRef.current,
                  messagesRef.current,
                  permissionTargetForPiConfirm(title, message)
                );
                if (activePermissionIdRef.current !== requestId) return;
                const currentMode = permissionModeRef.current;
                if (currentMode === 'manual') {
                  activePermissionIdRef.current = requestId;
                  setPermission(prompt);
                  return;
                }
                if (decision.decision === 'approve' || currentMode === 'full') {
                  activePermissionIdRef.current = '';
                  setPermission(null);
                  setNotice(currentMode === 'full' ? '已按完全开放模式允许：' + title : decision.reason);
                  void adapter.respondPiUi?.(requestId, { confirmed: true });
                  return;
                }
                setPermission({ ...prompt, autoState: 'review', reviewReason: decision.reason });
                setNotice('未自动批准：' + decision.reason);
              })();
              return;
            }
          }
          activePermissionIdRef.current = requestId;
          setPermission(prompt);
          setUiValue(typeof update.prefill === 'string' ? update.prefill : '');
        }
        return;
      }
      if (update.type === 'message_start' || update.type === 'message_end') {
        const message = update.message as { role?: unknown; stopReason?: unknown } | undefined;
        if (message?.role !== 'assistant') return;
        if (update.type === 'message_start') {
          pendingAssistantTextRef.current = '';
          return;
        }
        const text = stripReasoningDraft(pendingAssistantTextRef.current);
        pendingAssistantTextRef.current = '';
        // 工具调用轮里的英文分析只是中间文本，不进入回答；只显示最终回答。
        if (text && (message.stopReason === 'stop' || message.stopReason === 'length')) {
          guardedAppendRef.current(text);
        }
        return;
      }
      if (update.type !== 'message_update') return;
      const assistant = update.assistantMessageEvent;
      if (assistant?.type === 'text_delta' && typeof assistant.delta === 'string') {
        pendingAssistantTextRef.current += assistant.delta;
      }
    });
    return () => unsubscribe?.();
  }, [adapter, context?.documentId]);

  const ensureConnected = async (): Promise<boolean> => {
    if (connected) return true;
    if (!piStatus) { setNotice('请先安装' + AGENT_RUNTIME_NAME.pi + '。'); return false; }
    if (!adapter.connectPi) return false;
    const bound = context?.documentId ? readMap(names.binding + PI_STORAGE_NAMESPACE)[context.documentId] : '';
    // 模型切换后重连要恢复当前会话，不能新建一个会话。
    const resumeId = bound
      || (storageScope === 'reader'
        ? ''
        : forceNewSessionRef.current
          ? ''
          : activeSessionId ||
            mostRecentSessionId(mergeSessionItems(readSessionList(names))));
    const modelChoice = (resumeId ? readSessionModel(resumeId) : '') || readDraftModel() || activeModelId || undefined;
    const levels = modelChoice ? levelsForModel(modelChoice) : [];
    const desiredThinking = (resumeId ? readSessionThinking(resumeId) : '') || readDraftThinking() || thinking;
    const thinkingChoice = levels.length ? normalizeThinking(desiredThinking, levels) : undefined;
    let result = await adapter.connectPi(resumeId || undefined, modelChoice, thinkingChoice, storageScope);
    if (!result.ok && resumeId) {
      // 旧会话可能已被另一页面占用或状态不可恢复：退回新会话，至少能继续提问。
      result = await adapter.connectPi(undefined, modelChoice, thinkingChoice, storageScope);
      if (result.ok) setNotice('原会话恢复失败，已新建会话。');
    }
    setNotice(result.message);
    if (result.model) setModelLabel(result.model);
    webSearchNativeRef.current = Boolean(result.nativeWeb);
    setWebSearchNative(Boolean(result.nativeWeb));
    if (!result.ok) return false;
    forceNewSessionRef.current = false;
    const sessionId = result.sessionId ?? resumeId ?? '';
    if (sessionId && modelChoice) writeSessionModel(sessionId, modelChoice);
    if (modelChoice) setActiveModelId(modelChoice);
    if (thinkingChoice) {
      setThinking(thinkingChoice);
      if (sessionId) writeSessionThinking(sessionId, thinkingChoice);
    }
    // 应用升级/本地引用表被 GC 过之后，历史工具结果仍可能在 PI 上下文里被模型引用。
    // 连接后先从 PI 的持久会话消息恢复这些来源，再读取历史，否则旧消息里的锚点会一直
    // 显示「找不到」，下一轮模型继续引用旧锚点也解析不了。
    // （不把 PI 的整段消息写到本地，只提取工具结果里的引用并写入会话级缓存。）
    if (sessionId && adapter.getPiMessages) {
      try {
        const historyResult = await adapter.getPiMessages();
        if (historyResult?.ok && Array.isArray(historyResult.messages)) {
          const recovered = citationsFromPiHistory(historyResult.messages, context?.documentId ?? '');
          if (recovered.length > 0) {
            writeCitationCache(
              names,
              sessionId,
              mergeCitationCache(readCitationCache(names, sessionId), stripFetchedText(recovered))
            );
          }
        }
      } catch { /* 宿主未实现或不支持读取历史消息时不影响连接 */ }
    }
    sessionRef.current = sessionId;
    setMessages(readHistory(names, sessionId));
    setToolEvents(readToolEvents(sessionId));
    setConnected(true);
    setActiveSessionId(sessionId);
    if (sessionId) {
      const titles = readTitles(names);
      const item = { id: sessionId, title: titles[sessionId] ?? '新会话' };
      updateSessions((current) => mergeSessionItems(readSessionList(names), current, [item]));
    }
    if (context?.documentId && sessionId) { const map = readMap(names.binding + PI_STORAGE_NAMESPACE); map[context.documentId] = sessionId; writeMap(names.binding + PI_STORAGE_NAMESPACE, map); }
    return true;
  };

  // 打开问答页或内置助手刚安装完成时自动连接：不再需要用户点「连接」。
  // 等模型目录就绪再连，避免自动连接先用全局默认、会话模型/思考强度没生效。
  useEffect(() => {
    if (connected || connecting) return;
    if (!modelReady) return;
    if (!piStatus) return;
    const key = PI_STORAGE_NAMESPACE + ':' + (context?.documentId ?? '');
    if (autoConnectKeyRef.current === key) return;
    autoConnectKeyRef.current = key;
    void (async () => {
      setConnecting(true);
      try {
        // ensureConnected 会给出具体原因（未安装 PI 等），不要用泛化提示覆盖。
        await ensureConnected();
      } catch (error) {
        setNotice(error instanceof Error ? error.message : String(error));
      } finally {
        setConnecting(false);
      }
    })();
  }, [piStatus, connected, context?.documentId, modelReady]);

  // 切走页面再回来：若上一轮仍在生成，恢复等待态；完成后自动把历史刷出来。
  useEffect(() => {
    if (!activeSessionId) return;
    if (activeTurnRef.current) return;
    const marker = readInflight(activeSessionId);
    if (!marker) { setResumedInflight(false); return; }
    if (Date.now() - marker.startedAt > 15 * 60_000) {
      clearInflight(activeSessionId);
      setResumedInflight(false);
      setBusy(false);
      setNotice('上一轮生成已超时或被中断，请重新提问。');
      return;
    }
    setToolEvents(readToolEvents(activeSessionId));
    setResumedInflight(true);
    setBusy(true);
  }, [activeSessionId]);

  useEffect(() => {
    if (!resumedInflight || !activeSessionId) return undefined;
    const watchingSession = activeSessionId;
    let cancelled = false;
    const timer = window.setInterval(() => {
      if (cancelled) return;
      const marker = readInflight(watchingSession);
      if (!marker) {
        window.clearInterval(timer);
        setMessages(readHistory(names, watchingSession));
        setBusy(false);
        setResumedInflight(false);
        setStream('');
        streamRef.current = '';
        setNotice('上一轮回答已完成');
        return;
      }
      if (Date.now() - marker.startedAt > 15 * 60_000) {
        window.clearInterval(timer);
        clearInflight(watchingSession);
        setBusy(false);
        setResumedInflight(false);
        setNotice('上一轮生成已超时或被中断，请重新提问。');
      }
    }, 1500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [resumedInflight, activeSessionId, storageScope]);
  const install = async (): Promise<void> => {
    if (!adapter.installPi || installing) return;
    setInstalling(true);
    setInstallProgress(null);
    setNotice('正在从 npm 官方源安装最新稳定版' + AGENT_RUNTIME_NAME.pi + '…');
    const unsubscribe = adapter.onPiInstallProgress?.((progress) => setInstallProgress(progress));
    try {
      const result = await adapter.installPi();
      if (result.ok && result.info) {
        setPiStatus({ version: result.info.version });
        setNotice(
          AGENT_RUNTIME_NAME.pi + ' ' + result.info.version + ' 已安装' +
          (result.info.pinned
            ? '（官方源元数据不可用，已安装内置固定版本并校验内置 sha512）'
            : result.info.source === 'mirror'
              ? '（官方源不可用，已从镜像下载并校验官方 sha512）'
              : '')
        );
      } else {
        setNotice(result.message ?? '安装失败');
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    } finally {
      unsubscribe?.();
      setInstalling(false);
      setInstallProgress(null);
    }
  };

  /** 读取本地文件为 base64（不带 data: 前缀），交给 Core 入库。 */
  const fileToBase64 = (file: File): Promise<string> =>
    new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const text = String(reader.result ?? '');
        const comma = text.indexOf(',');
        resolve(comma >= 0 ? text.slice(comma + 1) : text);
      };
      reader.onerror = () => reject(reader.error ?? new Error('读取文件失败'));
      reader.readAsDataURL(file);
    });

  const attachFiles = async (files: FileList | null): Promise<void> => {
    if (!files || files.length === 0) return;
    if (!api) {
      setNotice('当前窗口不支持附件（缺少 API）。');
      return;
    }
    setAttachmentBusy(true);
    setNotice('');
    try {
      for (const file of Array.from(files).slice(0, 5)) {
        const base64 = await fileToBase64(file);
        const result = await api.ingestChatAttachment({
          fileName: file.name,
          base64,
          // 已有会话时直接归属；还没有会话时在发送前 bind。
          sessionId: sessionRef.current || undefined
        });
        if (result.aiSource) chatAttachmentAiCache.set(result.attachmentId, result.aiSource);
        else if (result.kind === 'image') chatAttachmentAiCache.set(result.attachmentId, null);
        setChatAttachments((current) => [
          ...current,
          {
            id: result.attachmentId,
            fileName: result.fileName,
            kind: result.kind,
            textPath: result.textPath,
            imageBase64: result.kind === 'image' ? base64 : undefined,
            mimeType: result.mimeType,
            aiSource: result.aiSource,
            summary: result.summary,
            warnings: result.warnings
          }
        ]);
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : '附件处理失败');
    } finally {
      setAttachmentBusy(false);
      if (attachmentInputRef.current) attachmentInputRef.current.value = '';
      scheduleSessionFilesRefresh();
    }
  };

  /** 点消息里的缩略图：用 blob URL 在新窗口打开原图（附件已删则静默失败）。 */
  const openAttachmentImage = (attachmentId: string): void => {
    const pending = chatAttachmentUrl(attachmentId);
    if (!pending) return;
    void pending.then((url) => window.open(url, '_blank')).catch(() => undefined);
  };

  /** 刷新当前会话的文件：工作区文件（main IPC）+ 会话附件（Core），合并成一份列表。 */
  const refreshSessionFiles = async (): Promise<void> => {
    if (!activeSessionId) {
      setSessionFiles([]);
      return;
    }
    setFilesBusy(true);
    try {
      const [workspaceResult, attachmentResult] = await Promise.allSettled([
        adapter.listWorkspaceFiles
          ? adapter.listWorkspaceFiles(activeSessionId, storageScope)
          : Promise.resolve(null),
        api?.listChatAttachments ? api.listChatAttachments(activeSessionId) : Promise.resolve(null)
      ]);
      const files: SessionFileItem[] = [];
      if (workspaceResult.status === 'fulfilled' && workspaceResult.value?.ok) {
        for (const item of workspaceResult.value.files) {
          files.push({
            source: 'workspace',
            key: 'w:' + item.path,
            name: item.path,
            meta: '工作区',
            size: item.size,
            path: item.path
          });
        }
      }
      if (attachmentResult.status === 'fulfilled' && attachmentResult.value) {
        for (const item of attachmentResult.value.attachments) {
          if (item.kind === 'image') chatAttachmentAiCache.set(item.id, item.aiSource ?? null);
          files.push({
            source: 'attachment',
            key: 'a:' + item.id,
            name: item.fileName,
            meta: '附件 · ' + item.kind,
            size: item.size,
            attachmentId: item.id
          });
        }
      }
      files.sort((a, b) => b.size - a.size);
      setSessionFiles(files);
    } finally {
      setFilesBusy(false);
    }
  };

  const scheduleSessionFilesRefresh = (): void => {
    if (filesRefreshTimer.current !== null) window.clearTimeout(filesRefreshTimer.current);
    filesRefreshTimer.current = window.setTimeout(() => {
      filesRefreshTimer.current = null;
      void refreshSessionFiles();
    }, 600);
  };

  useEffect(() => {
    void refreshSessionFiles();
  }, [activeSessionId]);

  useEffect(() => {
    if (!busy) scheduleSessionFilesRefresh();
  }, [busy]);

  useEffect(() => () => {
    if (filesRefreshTimer.current !== null) window.clearTimeout(filesRefreshTimer.current);
  }, []);

  const deleteSessionFile = async (item: SessionFileItem): Promise<void> => {
    if (!activeSessionId) return;
    if (item.source === 'attachment') {
      if (!api || !item.attachmentId) return;
      if (!window.confirm('删除这个附件？删除后助手无法再读它，消息里的缩略图会显示「图片已删除」，正文保留。')) return;
      await api.deleteChatAttachment(item.attachmentId).catch(() => null);
    } else {
      if (!adapter.deleteWorkspaceFile || !item.path) return;
      if (!window.confirm('从当前会话工作区删除这个文件？')) return;
      const result = await adapter.deleteWorkspaceFile(activeSessionId, item.path, storageScope).catch(() => null);
      if (result && result.ok === false) setNotice(result.message ?? '删除失败');
    }
    await refreshSessionFiles();
  };

  /** 刷新当前会话的后台任务（3 秒轮询，页面在别的页签时也照常跑）。 */
  const refreshAgentTasks = async (): Promise<void> => {
    if (!api?.listAgentTasks || !activeSessionId) {
      setAgentTasks([]);
      return;
    }
    try {
      const result = await api.listAgentTasks({ sessionId: activeSessionId, limit: 20 });
      setAgentTasks(Array.isArray(result?.tasks) ? result.tasks : []);
    } catch {
      setAgentTasks([]);
    }
  };

  useEffect(() => {
    void refreshAgentTasks();
    if (!activeSessionId) return undefined;
    const timer = window.setInterval(() => { void refreshAgentTasks(); }, 3000);
    return () => window.clearInterval(timer);
  }, [activeSessionId]);

  const stopAgentTask = async (task: AgentTaskInfo): Promise<void> => {
    if (!api?.cancelAgentTask) return;
    if (!window.confirm('停止这个后台任务？当前轮结束后生效，已完成部分保留。')) return;
    await api.cancelAgentTask(task.id).catch(() => null);
    await refreshAgentTasks();
  };

  const resumeAgentTask = async (task: AgentTaskInfo): Promise<void> => {
    if (!api?.resumeAgentTask) return;
    await api.resumeAgentTask(task.id).catch(() => null);
    await refreshAgentTasks();
  };

  /** 跨会话记忆：消息变化后把整段会话写入 Core（按消息 id 幂等），localStorage 只作离线兜底。 */
  useEffect(() => {
    if (!api || !activeSessionId || messages.length === 0) return;
    const sessionId = activeSessionId;
    const title = sessions.find((item) => item.id === sessionId)?.title ?? '';
    const timer = window.setTimeout(() => {
      void api.appendChatHistory({
        sessionId,
        backend: PI_STORAGE_NAMESPACE,
        surface: storageScope,
        title,
        messages: messages.map(messageToCoreRow)
      }).catch(() => undefined);
    }, 800);
    return () => window.clearTimeout(timer);
  }, [messages, activeSessionId, sessions]);

  /** 本地历史缺失时（换机器、清过存储）从 Core 恢复，并回写一份本地缓存。 */
  useEffect(() => {
    if (!api || !activeSessionId || busy) return;
    const sessionId = activeSessionId;
    let cancelled = false;
    void api.getChatHistory(sessionId).then((result) => {
      if (cancelled || !result?.messages?.length) return;
      setMessages((current) => {
        if (current.length > 0) return current;
        const restored = result.messages.map(messageFromCoreRow);
        writeHistory(names, sessionId, restored);
        return restored;
      });
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [activeSessionId]);

  /** 拖拽上传：只接管含文件的拖拽，避免影响选字/拖拽页签等原生行为。 */
  const hasFilePayload = (event: ReactDragEvent): boolean =>
    Array.from(event.dataTransfer?.types ?? []).includes('Files');

  const onChatDragEnter = (event: ReactDragEvent): void => {
    if (!hasFilePayload(event)) return;
    event.preventDefault();
    dropDepthRef.current += 1;
    setDropActive(true);
  };

  const onChatDragOver = (event: ReactDragEvent): void => {
    if (!hasFilePayload(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  };

  const onChatDragLeave = (event: ReactDragEvent): void => {
    if (!hasFilePayload(event)) return;
    dropDepthRef.current = Math.max(0, dropDepthRef.current - 1);
    if (dropDepthRef.current === 0) setDropActive(false);
  };

  const onChatDrop = (event: ReactDragEvent): void => {
    if (!hasFilePayload(event)) return;
    event.preventDefault();
    dropDepthRef.current = 0;
    setDropActive(false);
    if (event.dataTransfer.files.length > 0) void attachFiles(event.dataTransfer.files);
  };

  const send = async (text?: string): Promise<void> => {
    const content = (text ?? input).trim();
    if (!content || busy) return;
    // 选文卡可见时选文才会随提示词发出（与 buildReadingContextLine 的 includeQuote 条件一致）；
    // 只有真正发出的选文才记到用户消息上，气泡与历史恢复后都能看到「引用原文」。
    const attachedQuote = context?.quote && quoteOpen ? context.quote : '';
    // 本轮输入框上方选中的 @ 引用条目：发送时随问题一起交给模型，发送后清空。
    const attachedReferences = [...selectedReferences];
    // 窄阅读账本：只有真正随本轮提示词发给模型的选文（来自当前页）才算读过的证据；
    // 前缀里的「当前页」定位本身不是页正文，不记为已读。
    const attachedReads: PageRead[] = context && attachedQuote
      ? [{ documentId: context.documentId, page: context.page }]
      : [];
    const attachmentLines = chatAttachments.map((item) => {
      if (item.kind === 'image') {
        return `[附件] ${item.fileName}（图片，随本条消息直接发送）。`;
      }
      const rel = item.textPath ?? item.fileName;
      const readHint = item.kind === 'pdf'
        ? `用 files{root:'attachments', action:'read', path:'${item.id}/${item.fileName}'} 按页读文本（可加 page/pageEnd，单次最多 20 页）`
        : `用 files{root:'attachments', action:'read', path:'${item.id}/${rel}'} 读全文`;
      const notes = item.warnings.length > 0 ? '（注意：' + item.warnings.join('；') + '）' : '';
      return `[附件] ${item.fileName}（id=${item.id}，类型=${item.kind}）${readHint}。${item.summary}${notes}`;
    });
    // 图片只有内置助手 + 声明了 vision 的对话模型才发送；其余情况明确告知并忽略，不静默丢。
    const images = chatAttachments
      .filter((item) => item.kind === 'image' && item.imageBase64)
      .map((item) => ({ data: item.imageBase64 as string, mimeType: item.mimeType ?? 'image/png' }));
    let sendImages: Array<{ data: string; mimeType: string }> = images;
    if (images.length > 0) {
      if (!activeModelProfile?.capabilities.includes('vision')) {
        setNotice('当前对话模型不支持图片输入；本次已忽略图片附件。');
        sendImages = [];
      }
    }
    // G6：在发送这一刻绑定稿件 id，避免生成期间切换稿件时把建议记到别的稿件。
    const adviceLedgerTarget = getAiUseTarget?.() ?? null;
    if (!(await ensureConnected())) return;
    // 附件归属到当前会话：上传时可能还没有 sessionId，这里补绑，删除会话时才能一起清理。
    if (api && chatAttachments.length > 0 && sessionRef.current) {
      await api.bindChatAttachments({
        sessionId: sessionRef.current,
        attachmentIds: chatAttachments.map((item) => item.id)
      }).catch(() => undefined);
    }
    // 方案 B：随本条消息发出的选文是一次性上下文。发送后立刻收起输入框上方的选文卡，
    // 并通知上层清掉文献上下文里的选文（用户气泡里仍保留「引用原文」记录）；
    // 之后的追问不再自动携带同一段选文，重新划选并点「提问」才会再次出现。
    if (attachedQuote) {
      setQuoteOpen(false);
      onQuoteConsumed?.();
    }
    if (attachedReferences.length > 0) {
      setSelectedReferences([]);
      setReferencePickerOpen(false);
      setReferenceDialog(null);
      setReferenceDetailKey('');
    }
    setBusy(true);
    const turn = (turnSeqRef.current += 1);
    const turnAgentName = scopeAgentName;
    // 新一轮由用户/自动续跑发起时，旧队列中尚未处理的批准不再另起一轮。
    takeScopeGrantContinuations(turnAgentName);
    const turnSessionId = sessionRef.current;
    const turnId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
    activeTurnRef.current = turnId;
    setResumedInflight(false);
    setInput('');
    setChatAttachments([]);
    setNotice('');
    setStream('');
    streamRef.current = '';
    blockedRef.current = null;
    lastGuardScanRef.current = 0;
    // 以会话已有引用为种子：会话保留上下文，模型可能引用前几轮工具结果里的锚点
    // （锚点是内容哈希，不会随轮次失效）；不能只播种消息正文引用过的条目——
    // 失败轮或「工具读了但回答没引到」的来源也要从会话级缓存恢复。
    const seedCitations = turnSessionId
      ? Object.values({
          ...readCitationMap(names, turnSessionId).byId,
          ...readCitationCache(names, turnSessionId).byId
        })
      : [];
    const rememberTurnCitations = (found: AgentCitation[]): void => {
      if (!turnSessionId) return;
      try {
        const cache = readCitationCache(names, turnSessionId);
        // 网页抓取正文只用于当轮核验，不能跟随引用缓存写进 localStorage。
        writeCitationCache(
          names,
          turnSessionId,
          mergeCitationCache(cache, stripFetchedText(found))
        );
      } catch { /* localStorage 不可用时不影响本轮生成 */ }
    };
    citationsRef.current = startCitationTurn(
      adapter,
      turnId,
      turnSessionId,
      context?.documentId ?? '',
      seedCitations,
      attachedReads,
      rememberTurnCitations
    );
    setActivity('');
    setToolEvents([]);
    // 落一个「进行中」标记：切走页面再回来时据此恢复等待态，生成完成（finally）后自动清掉。
    if (turnSessionId) {
      writeInflight(turnSessionId, { id: turnId, startedAt: Date.now(), question: content });
      writeToolEvents(turnSessionId, []);
    }
    const userMessage: Message = {
      id: newMessageId(),
      created: new Date().toISOString(),
      role: 'user',
      text: attachmentLines.length > 0 ? content + '\n\n' + attachmentLines.join('\n') : content,
      images: chatAttachments
        .filter((item) => item.kind === 'image')
        .map((item) => ({ id: item.id, fileName: item.fileName, aiSource: item.aiSource })),
      ...(attachedQuote ? { quote: attachedQuote } : {})
    };
    setMessages((current) => {
      const next = [...current, userMessage];
      if (sessionRef.current) writeHistory(names, sessionRef.current, next);
      return next;
    });
    // Phase 5.1：先定回答模式。auto 以模型判定为主（Core 分类路由），
    // 规则只做信号与兜底；用户显式指令优先于模型判定。
    const modeSignals = inferAnswerModeSignals(content, {
      document: Boolean(context),
      project: Boolean(projectContext && !projectDismissed)
    });
    let resolvedMode: ResolvedAnswerMode;
    let turnSearchPlan: TurnSearchPlan | null = null;
    let webReady = webSearchReady;
    let nativeActive = false;
    if (api) {
      try {
        const config = await api.getWebSearchConfig();
        // ensureConnected 里刚重连时 React 状态还没刷新，必须读 ref 才能拿到新模型的 nativeWeb。
        nativeActive = Boolean(config?.enabled && config?.native && webSearchNativeRef.current);
        // 高级模式不可用时，允许回退到联网设置所选的同一服务商普通搜索 API（不回退到其他服务商）。
        webReady = Boolean(config?.enabled && (nativeActive || config?.has_key));
        if (webReady !== webSearchReady) setWebSearchReady(webReady);
      } catch { /* 搜索服务未配置时保持关闭 */ }
    }
    let modeReason = '';
    let modeDecidedByModel = false;
    // 范围分类只影响策略文案：auto 有合法结果时用模型的 contextScope；
    // 显式模式、无结果、非法值或失败一律用规则兜底（初始值即规则结果）。
    let turnContextScope: ContextScope = classifyContextScope(content);
    if (answerMode === 'auto') {
      resolvedMode = decideAnswerModeByRules(modeSignals);
      if (adapter.classifyAnswerMode) {
        try {
          const decision = await Promise.race([
            adapter.classifyAnswerMode(content, { ...modeSignals, webAvailable: webReady } as unknown as Record<string, boolean>),
            new Promise<null>((resolve) => { window.setTimeout(() => resolve(null), 2000); })
          ]);
          if (decision?.ok && decision.mode) {
            resolvedMode = decision.mode;
            modeReason = decision.reason ?? '';
            modeDecidedByModel = true;
            if (isContextScope(decision.contextScope)) turnContextScope = decision.contextScope;
            if (decision.search) turnSearchPlan = decision.search;
          }
        } catch {
          // 分类失败不阻塞发送：用规则兜底。
        }
      }
      if (modeSignals.explicitOnlySource) resolvedMode = 'only-source';
      else if (modeSignals.explicitOpen) resolvedMode = 'open';
      // 模式标签已经显示在消息上；这里只保留 title 里的原因，不再用底部 notice 重复播报，
      // 避免同一条信息出现两次，也避免把「模型分类未返回」写成「模型不可用」。
      if (!modeDecidedByModel && !modeReason) {
        modeReason = adapter.classifyAnswerMode ? '模型分类未返回，按规则判定' : '规则判定';
      }
    } else {
      resolvedMode = answerMode;
    }
    // 分类路由已经判定出模式时，不再要求模型在回答第一行输出隐藏标记：
    // 少一个「模型只输出标记、没写正文」的失败面；只有分类失败才回退到标记协议。
    const modeInstruction = answerMode === 'auto' && modeDecidedByModel
      ? buildAnswerModeInstruction(resolvedMode, modeSignals)
      : buildAnswerModeInstruction(answerMode, modeSignals);
    const webInstruction = buildWebSearchInstruction(webSearchMode, resolvedMode, webReady, nativeActive);
    const promptOptions = nativeActive
      ? { nativeWeb: webSearchMode !== 'off' && resolvedMode !== 'only-source' }
      : undefined;
    // 检索决策交给 agent：planner 只在它认为需要检索时提供 query 建议，不用 no/optional 反向限制。
    const planInstruction = turnSearchPlan && turnSearchPlan.need === 'yes' && webReady && webSearchMode !== 'off' && resolvedMode !== 'only-source'
      ? [
          '【联网建议】' + (turnSearchPlan.reason ? '理由：' + turnSearchPlan.reason : '问题可能需要外部证据'),
          turnSearchPlan.queries.length > 0 ? '建议检索词：' + turnSearchPlan.queries.map((query) => '「' + query + '」').join('、') : '',
          turnSearchPlan.freshness !== 'any' ? '时效要求：' + turnSearchPlan.freshness : ''
        ].filter(Boolean).join('\n')
      : '';
    const webParts = [webInstruction, planInstruction].filter(Boolean).join('\n\n');
    try {
      markAgentTurnActive(turnAgentName);
      const contextPrefix: string[] = [];
      if (projectContext && !projectDismissed) contextPrefix.push('当前项目《' + projectContext.name + '》（id: ' + projectContext.id + '）');
      const extraContext = getExtraContext?.();
      if (extraContext && extraContext.trim()) contextPrefix.push(extraContext.trim());
      if (context) {
        contextPrefix.push(
          buildReadingContextLine(context, { includeQuote: Boolean(context.quote && quoteOpen) })
        );
      }
      // 范围策略独立成段（不拼进定位句的分号列表），只作建议、不改变模式/权限/工具。
      const scopePolicy = context
        ? buildReadingScopePolicy(turnContextScope, { page: context.page, name: context.name })
        : '';
      const referenceContext = buildAgentReferencePrompt(attachedReferences);
      const contextHeader = contextPrefix.map((part) => part.replace(/[。；;]+$/u, '')).join('；');
      const contextual = (contextHeader
        ? contextHeader + '：\n' + content
        : content) +
        (attachmentLines.length > 0 ? '\n\n' + attachmentLines.join('\n') : '') +
        (referenceContext ? '\n\n' + referenceContext : '') +
        '\n\n' + modeInstruction +
        (scopePolicy ? '\n\n' + scopePolicy : '') +
        (webParts ? '\n\n' + webParts : '');
      // 先写本轮上下文：Core 据此做 only-source 门禁与每轮预算；失败不阻塞提问。
      await api?.setAgentTurnContext({
        agentName: scopeAgentName,
        mode: resolvedMode,
        searchEnabled: webSearchMode !== 'off' && webReady,
        nativeWeb: nativeActive,
        turnId
      }).catch(() => undefined);
      const result = await adapter.promptPi?.(contextual, sendImages.length > 0 ? sendImages : undefined, promptOptions);
      let promptOk = result?.ok === true;
      let rawFinal = promptOk ? (result?.text || streamRef.current) : (result?.message ?? '请求失败');
      let extracted = extractAnswerModeMarker(rawFinal);
      // 模型有时只输出隐藏模式标记（或只调工具）就结束，正文为空。此时自动补一次
      // “只输出正文”的重试；重试仍为空才走可见兜底说明。
      if (promptOk && !extracted.text.trim() && !blockedRef.current) {
        const retryPrompt = '你上一轮没有给出正文：只输出了隐藏标记或只调用了工具。请直接回答用户的问题，只输出回答正文；不要调用工具，不要再输出 <!--studianda-mode:…--> 隐藏标记。';
        const retry = await adapter.promptPi?.(retryPrompt, undefined, promptOptions);
        if (retry?.ok && (retry.text ?? '').trim()) {
          rawFinal = retry.text!;
          extracted = extractAnswerModeMarker(rawFinal);
        } else if (retry && !retry.ok) {
          promptOk = false;
          rawFinal = retry.message ?? '模型服务请求失败';
          extracted = extractAnswerModeMarker(rawFinal);
        }
      }
      const finalMode = promptOk && answerMode === 'auto' && extracted.decision ? extracted.decision.mode : resolvedMode;
      const finalReason = promptOk && answerMode === 'auto' && extracted.decision ? (extracted.decision.reason || modeReason) : modeReason;
      if (blockedRef.current) {
        // 流式阶段已拦截并清空：不把被拦截内容写入历史或界面。
      } else {
        const finalHit = scanGeneratedContent(rawFinal);
        if (finalHit) {
          blockedRef.current = finalHit;
          setNotice('检测到敏感内容，正在调用模型服务商 moderation 复核…');
          recordContentGuardEvent(finalHit, 'final');
          void adapter.cancelPi?.();
          void reviewAndMaybeRecover(finalHit, rawFinal, turn, turnId);
        } else {
          // 只有工具调用、没有正文的空回答不要留一个空白助手气泡：明确说明并给出下一步。
          const emptyReply = promptOk && !extracted.text.trim();
          const answerText = emptyReply
            ? '本轮模型只返回了内部标记/工具调用，没有返回正文；已自动重试一次仍未拿到。可以重新提问，或把问题缩小到某一节再试。'
            : extracted.text;
          const isRealAnswer = promptOk && !emptyReply;
          appendAssistant(answerText, isRealAnswer ? activeCitationsForTurn(turnId) : [], isRealAnswer ? content : undefined, isRealAnswer
            ? { mode: finalMode, reason: finalReason, auto: answerMode === 'auto' }
            : undefined, isRealAnswer ? activeAdviceForTurn(turnId) : [], isRealAnswer ? adviceLedgerTarget : null, isRealAnswer ? activeReadsForTurn(turnId) : [], isRealAnswer && Boolean(context), !isRealAnswer);
        }
      }
    } finally {
      markAgentTurnInactive(turnAgentName);
      setBusy(false);
      setStream('');
      streamRef.current = '';
      setActivity('');
      if (turnSessionId) clearInflight(turnSessionId, turnId);
      if (activeTurnRef.current === turnId) activeTurnRef.current = '';
    }
  };

  // 权限批准发生在原轮次结束后（宿主 MCP 工具超时）时，自动续跑一次，免得用户再手打“已批准”。
  useEffect(() => {
    if (busy || !connected) return;
    const approved = takeScopeGrantContinuations(scopeAgentName);
    if (approved.length === 0) return;
    const summary = approved
      .map((item) => '「' + item.label + '」（' + item.caps.join(' / ') + '）')
      .join('；');
    setNotice('权限已批准，正在自动让助手继续…');
    void send(
      '【权限已批准 · 自动继续】你之前申请的权限已由用户批准：' + summary +
      '。请直接继续刚才因等待授权而暂停的任务，不要重复已经完成的步骤，也不要要求用户再回复“已批准”。'
    );
    // send 是每次渲染重建的函数；这里只由批准队列、空闲态或连接状态变化驱动，避免重复续跑。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeContinuationTick, busy, connected]);

  const requestSessionTitle = (question: string, answer: string): void => {
    const sessionId = sessionRef.current;
    if (!sessionId || !question || !adapter.generateSessionTitle) return;
    const existing = readTitles(names)[sessionId] ?? '';
    if (existing && !/^(新会话|未命名会话|当前会话)$/.test(existing)) return;
    if (titleRequestRef.current.has(sessionId)) return;
    titleRequestRef.current.add(sessionId);
    void (async () => {
      try {
        const result = await adapter.generateSessionTitle?.(question, answer.slice(0, 1600));
        const title = result?.ok && typeof result.title === 'string' ? result.title.trim() : '';
        if (!title) return;
        writeTitle(names, sessionId, title);
        updateSessions((current) => current.map((session) => session.id === sessionId ? { ...session, title } : session));
      } catch {
        // 标题生成失败不影响会话内容。
      } finally {
        titleRequestRef.current.delete(sessionId);
      }
    })();
  };

  const appendAssistant = (
    text: string,
    citations: AgentCitation[],
    question?: string,
    modeInfo?: { mode: ResolvedAnswerMode; reason?: string; auto?: boolean },
    advice: ArgumentAdviceLookup[] = [],
    adviceLedgerTarget: ArgumentAdviceLedgerTarget | null = null,
    reads: PageRead[] = [],
    ledgerActive = false,
    skipVerification = false
  ): void => {
    let answer = stripAnswerModeMarker(text);
    answer = normalizeCitationMarkers(answer, citations.map((citation) => citation.anchorId).filter((id): id is string => Boolean(id)));
    const resolvedCitations = citations;
    // Phase 5.2：运行期只做结构核验（锚点是否可解析、是否落在句末、缺引用的文献句）。
    // 不阻塞消息展示；违规以一行提示呈现，不静默删内容。
    const webPages = Object.fromEntries(
      resolvedCitations
        .filter(isWebCitation)
        .filter((citation) => Boolean(citation.fetchedText))
        .map((citation) => [citation.url, citation.fetchedText!])
    );
    // 窄阅读账本：本回合实际读到的页 + 会话历史消息里已读过的页；只传元数据、不传正文。
    const turnReads = normalizePageReads(reads);
    const priorReads = collectReadsFromMessages(messagesRef.current);
    const sessionReads = mergePageReads(priorReads, turnReads);
    const checkProvenance = turnReads.length > 0 || priorReads.length > 0 || ledgerActive;
    const pageDocumentId = pageDocumentIdForValidation(context?.documentId, sessionReads);
    const contract = validateAnswerContract({
      text: answer,
      citations: resolvedCitations,
      semanticSupport: 'rules',
      // 页码弱引用：仅句末/标注位置算弱引用，不刷严格 citationCoverage；
      // 没有读取记录（旧消息/无账本上下文）时传 undefined，避免误报 page_not_read。
      weakPageRefs: 'on',
      answerMode: modeInfo?.mode,
      ...(checkProvenance ? { readPages: sessionReads } : {}),
      ...(pageDocumentId ? { pageDocumentId } : {}),
      ...(Object.keys(webPages).length > 0 ? { webPages } : {})
    });
    const verification = skipVerification ? undefined : verificationSummaryFromContract(contract);
    // 证据卫生：消息只保存正文实际引用到的来源（按首次引用顺序、上限 12）；
    // 契约核验仍用完整 citation 集合，不受展示上限影响。
    const savedCitations = skipVerification ? [] : stripFetchedText(selectSavedCitations(answer, resolvedCitations));
    // G6：对最终回答做确定性的论证建议边界检查（只追加提示，不改写模型原文）；结构化建议卡另由消息下方渲染。
    const adviceGuard = guardArgumentAdviceReply(answer, advice);
    const guardedText = adviceGuard.text;
    const savedAdvice = advice.length > 0 ? dedupeAdviceLookups(advice).slice(0, 3) : undefined;
    const messageId = newMessageId();
    const sessionId = sessionRef.current;
    const answerMessage: Message = {
      id: messageId,
      created: new Date().toISOString(),
      role: 'assistant',
      text: guardedText,
      // 抓取正文只用于当轮核验，不随消息写入历史/备份
      citations: savedCitations,
      ...(verification ? { verification } : {}),
      ...(savedAdvice && savedAdvice.length > 0 ? { argumentAdvice: savedAdvice } : {}),
      ...(adviceGuard.codes.length > 0 ? { argumentAdviceGuard: adviceGuard.codes } : {}),
      ...(modeInfo ? { answerMode: modeInfo.mode, answerModeReason: modeInfo.reason ?? '', answerModeAuto: Boolean(modeInfo.auto) } : {}),
      ...(turnReads.length > 0 ? { reads: turnReads } : {}),
      ...(checkProvenance ? { readLedger: true } : {})
    };
    // 先直接写历史再更新 UI：用户切走页面时组件已卸载，setState 的 updater 不会执行，
    // 但这一轮回答仍要继续落盘，回来后轮询到「进行中」标记消失就能把回答读出来。
    if (sessionId) writeHistory(names, sessionId, [...messagesRef.current, answerMessage]);
    setMessages((current) => [...current, answerMessage]);
    if (savedAdvice && savedAdvice.length > 0 && adviceLedgerTarget && api) {
      const dedupeKey = `${adviceLedgerTarget.writingId}:${messageId}`;
      if (!adviceLedgerRecordedRef.current.has(dedupeKey)) {
        adviceLedgerRecordedRef.current.add(dedupeKey);
        void recordArgumentAdviceAiUse(api, adviceLedgerTarget, {
          sessionId: sessionId || 'writing-qa-session',
          messageId,
          advice: savedAdvice,
          guardCodes: adviceGuard.codes
        })
          .then((recorded) => {
            if (recorded) onAiUseEventRecorded?.(adviceLedgerTarget.writingId);
          })
          .catch((error: unknown) => {
            adviceLedgerRecordedRef.current.delete(dedupeKey);
            setNotice(`论证建议卡已显示，但写入本稿 AI 使用账本失败：${error instanceof Error ? error.message : '未知错误'}`);
          });
      }
    }
    if (question) requestSessionTitle(question, answer);
    if (!skipVerification) {
      // Phase 5.2：异步补做逐字核验（页文本 + 行号），不阻塞消息展示；同一消息只核验一次。
      verifyMessagePages(messageId, sessionId, answer, resolvedCitations, modeInfo?.mode, {
        readPages: sessionReads,
        checkProvenance,
        ...(pageDocumentId ? { pageDocumentId } : {})
      });
      // Phase 5.2：规则判不了的 claim 才抽样交给 judge（最多 3 条，异步、不阻塞回答）。
      const unknownClaims = contract.claimSupports.filter((item) => item.status === 'unknown').slice(0, 3);
      if (unknownClaims.length > 0 && adapter.verifyClaimSupport) {
        const judgeItems = unknownClaims
          .map((item) => {
            const citation = resolvedCitations.find((candidate) => candidate.anchorId && item.anchorIds.includes(candidate.anchorId));
            return citation && citation.quote ? { claim: item.claim, quote: citation.quote } : null;
          })
          .filter((item): item is { claim: string; quote: string } => Boolean(item));
        if (judgeItems.length > 0) {
          void adapter.verifyClaimSupport(judgeItems).then((result) => {
            if (!result?.ok || !result.results?.length) return;
            const modelUnsupported = result.results.filter((item) => item.status === 'unsupported').length;
            // 按消息 id 合并，避免用户切换会话或同时补页核验时张冠李戴。
            applyVerification(messageId, sessionId, {
              codes: modelUnsupported > 0 ? ['unsupported_claim'] : [],
              unresolved: 0,
              sourceChanged: 0,
              misplaced: 0,
              uncited: 0,
              unsupported: 0,
              modelChecked: result.results!.length,
              modelUnsupported
            });
          }).catch(() => undefined);
        }
      }
    }
  };


  const stop = async (): Promise<void> => {
    await adapter.cancelPi?.();
  };

  const approveScopeGrant = async (grant: AgentGrantInfo, caps: string[], ok: boolean): Promise<void> => {
    setScopeBusyId(grant.id);
    try {
      setAgentPermissionReviewNote(grant.id, null);
      const result = ok
        ? await adapter.approveAgentGrant?.(grant.id, caps)
        : await adapter.revokeAgentGrant?.(grant.id);
      if (ok && result?.ok !== false) recordScopeGrantApproved(grant, scopeGrantLabel(grant));
      setNotice(result?.message ?? (ok ? '已批准范围' : '已拒绝范围'));
      const list = await adapter.listAgentGrants?.();
      setScopeGrants(list ?? []);
    } finally {
      setScopeBusyId('');
    }
  };

  const decideOcr = async (request: AgentOcrRequestInfo, approve: boolean): Promise<void> => {
    const decide = approve ? adapter.approveAgentOcrRequest : adapter.denyAgentOcrRequest;
    if (!decide) return;
    setOcrBusyId(request.id);
    try {
      const result = await decide(request.id);
      setNotice(result.message);
      const list = await adapter.listAgentOcrRequests?.();
      setOcrRequests(list ?? []);
    } finally {
      setOcrBusyId('');
    }
  };

  const changeAnswerMode = (mode: AnswerMode): void => {
    setAnswerMode(mode);
    if (activeSessionId) writeAnswerMode(activeSessionId, mode);
    else writeDraftAnswerMode(mode);
    setNotice(mode === 'auto' ? '回答模式：自动（由模型判定）' : '回答模式：' + answerModeLabel(mode));
  };

  const changeWebSearchMode = (mode: WebSearchMode): void => {
    setWebSearchMode(mode);
    if (activeSessionId) writeWebSearchMode(activeSessionId, mode);
    else writeWebSearchMode('', mode);
    setNotice('联网：' + webSearchModeLabel(mode));
  };

  const rememberSessionPermission = (title: string): void => {
    if (!title || sessionAllowedRef.current.includes(title)) return;
    sessionAllowedRef.current = [...sessionAllowedRef.current, title];
    if (activeSessionId) writeSessionAllowed(activeSessionId, sessionAllowedRef.current);
  };

  const replyPiPermission = async (response: Record<string, unknown>, scope: 'once' | 'session' = 'once'): Promise<void> => {
    if (!permission) return;
    if (scope === 'session') rememberSessionPermission(permission.title);
    await adapter.respondPiUi?.(permission.id, response);
    activePermissionIdRef.current = '';
    setPermission(null);
    setUiValue('');
  };

  const applyModelSwitch = async (profileId: string): Promise<void> => {
    if (!profileId) return;
    setActiveModelId(profileId);
    // 模型只写到当前会话；没有会话时写草稿，下一次建立会话再冻结进去。
    if (activeSessionId) writeSessionModel(activeSessionId, profileId);
    else writeDraftModel(profileId);
    const profile = modelProfiles.find((item) => item.id === profileId);
    if (profile) setModelLabel(profile.name);
    await disconnectCurrent();
    setNotice('模型已切换；本会话下一条消息会使用新模型。');
  };

  const applyThinkingSwitch = async (value: string): Promise<void> => {
    setThinking(value);
    if (activeSessionId) writeSessionThinking(activeSessionId, value);
    else writeDraftThinking(value);
    await disconnectCurrent();
    setNotice('思考强度已更新；本会话下一条消息生效。');
  };

  const requestModelSwitch = (profileId: string): void => {
    if (!profileId) return;
    if (activeSessionId && messages.length > 0) {
      setPendingSwitch({ kind: 'model', value: profileId });
      return;
    }
    void applyModelSwitch(profileId);
  };

  const requestThinkingSwitch = (value: string): void => {
    if (!value) return;
    if (activeSessionId && messages.length > 0) {
      setPendingSwitch({ kind: 'thinking', value });
      return;
    }
    void applyThinkingSwitch(value);
  };

  const confirmPendingSwitch = async (): Promise<void> => {
    const pending = pendingSwitch;
    if (!pending) return;
    setPendingSwitch(null);
    if (pending.kind === 'model') await applyModelSwitch(pending.value);
    else await applyThinkingSwitch(pending.value);
  };

  const disconnectCurrent = async (): Promise<void> => {
    await adapter.disconnectPi?.();
    setConnected(false);
    webSearchNativeRef.current = false;
    setWebSearchNative(false);
    setStream('');
    streamRef.current = '';
    setActivity('');
  };

  const startNewSession = async (): Promise<void> => {
    setPendingSwitch(null);
    setResumedInflight(false);
    setBusy(false);
    forceNewSessionRef.current = true;
    await disconnectCurrent();
    // 清掉当前文献的会话绑定，否则下一次自动连接会恢复旧会话。
    if (context?.documentId) {
      const map = readMap(names.binding + PI_STORAGE_NAMESPACE);
      delete map[context.documentId];
      writeMap(names.binding + PI_STORAGE_NAMESPACE, map);
    }
    sessionRef.current = '';
    setActiveSessionId('');
    setMessages([]);
    setToolEvents([]);
    setNotice('已新建会话');
    onConversationChange?.();
  };

  const switchSession = async (sessionId: string): Promise<void> => {
    if (!sessionId || sessionId === activeSessionId) return;
    setResumedInflight(false);
    setBusy(false);
    // 没有会话级记录时用全局「对话」绑定，不能继承上一个会话的模型。
    const savedModel = readSessionModel(sessionId) || defaultModelId || '';
    const targetLevels = savedModel ? levelsForModel(savedModel) : [];
    const savedThinking = targetLevels.length
      ? normalizeThinking(readSessionThinking(sessionId) || 'medium', targetLevels)
      : '';
    setPendingSwitch(null);
    if (savedModel) setActiveModelId(savedModel);
    setThinking(savedThinking);
    await disconnectCurrent();
    try {
      const result = await adapter.connectPi?.(sessionId, savedModel || undefined, savedThinking || undefined, storageScope);
      if (!result?.ok) { setNotice(result?.message ?? '切换会话失败'); return; }
      webSearchNativeRef.current = Boolean(result.nativeWeb);
      setWebSearchNative(Boolean(result.nativeWeb));
      if (savedModel) writeSessionModel(sessionId, savedModel);
      if (savedThinking) writeSessionThinking(sessionId, savedThinking);
      if (context?.documentId) {
        const map = readMap(names.binding + PI_STORAGE_NAMESPACE);
        map[context.documentId] = sessionId;
        writeMap(names.binding + PI_STORAGE_NAMESPACE, map);
      }
      sessionRef.current = sessionId;
      setActiveSessionId(sessionId);
      setMessages(readHistory(names, sessionId));
      setToolEvents(readToolEvents(sessionId));
      setConnected(true);
      onConversationChange?.();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  };

  const deleteSessionById = async (sessionId: string): Promise<void> => {
    if (!sessionId) return;
    if (!window.confirm('删除这个会话及其本地记录？')) return;
    const deletingActive = sessionId === activeSessionId;
    if (deletingActive) await disconnectCurrent();
    // 会话导入过的模板/样式仍在库里：删除前统计，删完告知用户，避免以为删会话就清干净了。
    let leftoverTemplates = 0;
    let leftoverStyles = 0;
    try {
      const attachments = await api?.listChatAttachments?.(sessionId);
      for (const entry of attachments?.attachments ?? []) {
        if (entry.kind === 'template') leftoverTemplates += 1;
        if (entry.kind === 'citation-style') leftoverStyles += 1;
      }
    } catch { /* 附件列表不可用时不阻塞删除 */ }
    // 内置助手：工作区目录、PI 会话记录、会话附件一起清理。
    if (adapter.deletePiSession) {
      const result = await adapter.deletePiSession(sessionId, storageScope).catch(() => null);
      if (!result?.ok) {
        // 主进程没能清掉工作区/会话记录时，保留会话与本地记录，不能假装已删除。
        setNotice(`删除会话失败：${result?.message ?? '主进程未响应'}。会话与本地记录已保留。`);
        return;
      }
      leftoverTemplates += result.leftovers?.templates ?? 0;
      leftoverStyles += result.leftovers?.styles ?? 0;
    }
    if (leftoverTemplates + leftoverStyles > 0) {
      setNotice(
        `已删除会话；它导入的 ${leftoverTemplates} 个排版模板、${leftoverStyles} 个引用样式仍保留在库里（可在 Word 的排版库 / 引用样式库中删除）。`
      );
    }
    // 跨会话记忆：会话历史（Core 里的 chat_sessions/chat_messages）一并删除。
    if (api) void api.deleteChatHistory(sessionId).catch(() => undefined);
    try { localStorage.removeItem(names.history + PI_STORAGE_NAMESPACE + '.' + sessionId); } catch { /* ignore */ }
    try { localStorage.removeItem(citationMapKey(names, sessionId)); } catch { /* ignore */ }
    try { localStorage.removeItem(citationCacheKey(names, sessionId)); } catch { /* ignore */ }
    try {
      localStorage.removeItem(activityKey(sessionId, 'inflight'));
      localStorage.removeItem(activityKey(sessionId, 'tools'));
    } catch { /* ignore */ }
    removeSessionModel(sessionId);
    removeSessionPermissionState(sessionId);
    removeSessionAnswerMode(sessionId);
    try {
      const thinkings = readSessionThinkings();
      delete thinkings[sessionId];
      localStorage.setItem(SESSION_THINKING_PREFIX + PI_STORAGE_NAMESPACE, JSON.stringify(thinkings));
    } catch { /* ignore */ }
    if (context?.documentId && readMap(names.binding + PI_STORAGE_NAMESPACE)[context.documentId] === sessionId) {
      const map = readMap(names.binding + PI_STORAGE_NAMESPACE);
      delete map[context.documentId];
      writeMap(names.binding + PI_STORAGE_NAMESPACE, map);
    }
    updateSessions((current) => current.filter((session) => session.id !== sessionId));
    if (deletingActive) {
      sessionRef.current = '';
      setActiveSessionId('');
      setMessages([]);
      setToolEvents([]);
      setResumedInflight(false);
      setBusy(false);
      onConversationChange?.();
    }
    setNotice('已删除会话');
  };

  const deleteSession = async (): Promise<void> => {
    if (activeSessionId) await deleteSessionById(activeSessionId);
  };

  const beginRename = (session: SessionItem): void => {
    setRenamingId(session.id);
    setRenameDraft(session.title);
  };

  const commitRename = (sessionId: string): void => {
    const next = renameDraft.trim();
    if (!next) { setRenamingId(''); return; }
    writeTitle(names, sessionId, next);
    updateSessions((items) => items.map((item) => item.id === sessionId ? { ...item, title: next } : item));
    setRenamingId('');
  };

  const renameSession = (): void => {
    if (!activeSessionId) return;
    const current = sessions.find((session) => session.id === activeSessionId)?.title ?? '';
    // 应用内行内重命名（项目规范禁用 window.prompt）。
    setRenamingId(activeSessionId);
    setRenameDraft(current);
  };

  // 首次接入用页面内的选择面板，不弹窗：可当场安装/检测，长下载也不挡住其它界面。
  if (setupOpen) {
    return (
      <div style={{ display: 'flex', flex: 1, minWidth: 0, minHeight: 0 }}>
        <AgentAccessOnboarding
          adapter={adapter}
          compact={storageScope === 'reader'}
          onSkip={() => {
            dismissAgentSetup();
            setSetupOpen(false);
            window.setTimeout(() => void refreshPiStatus(), 600);
          }}
          onSelectRuntime={(runtime) => {
            saveRuntimePreference(runtime);
            dismissAgentSetup();
            setSetupOpen(false);
            window.setTimeout(() => void refreshPiStatus(), 600);
          }}
        />
      </div>
    );
  }

  if (!piStatus) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', width: '100%', flex: 1, minWidth: 0, height: '100%', minHeight: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 12px', borderBottom: '1px solid #ece2cf' }}>
          <button type="button" className="kr-qa__btn" onClick={() => setSetupOpen(true)}>
            接入配置
          </button>
        </div>
        <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
          <div style={{ maxWidth: 380, width: '100%', padding: 20, borderRadius: 12, border: '1px solid #e2d6bf', background: '#fffdf7', boxShadow: '0 12px 30px rgb(60 45 20 / 8%)' }}>
            <div style={{ fontSize: 16, fontWeight: 600 }}>{AGENT_RUNTIME_NAME.pi}</div>
            <p style={{ margin: '8px 0 18px', fontSize: 12, lineHeight: 1.8, color: '#6f6759' }}>
              {AGENT_RUNTIME_NAME.pi}尚未安装。由勘读从 npm 官方源下载并校验（官方源不可用时 tarball 回退镜像，仍按官方 sha512 校验），只下载程序本身。安装后请到「设置 → 模型服务」配置对话模型。
            </p>
            <button
              type="button"
              disabled={installing}
              onClick={() => void install()}
              style={{ width: '100%', padding: '10px 12px', borderRadius: 7, border: '1px solid #4f6f5a', background: '#4f6f5a', color: '#fff', fontWeight: 600 }}
            >
              {installing ? '正在安装…' : '安装' + AGENT_RUNTIME_NAME.pi}
            </button>
            {/* 安装进度条为自绘（纯 CSS 轨道 + 填充），不引入第三方进度条组件、图标或主题素材。 */}
            {installing ? (
              <div style={{ marginTop: 10 }}>
                <div
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={installProgressPercent(installProgress)}
                  style={{ height: 6, borderRadius: 3, background: '#ece2cf', overflow: 'hidden' }}
                >
                  <div
                    style={{
                      width: installProgressPercent(installProgress) + '%',
                      height: '100%',
                      background: '#4f6f5a',
                      transition: 'width 120ms linear'
                    }}
                  />
                </div>
                <p style={{ margin: '6px 0 0', fontSize: 11, color: '#6f6759' }}>
                  {installProgress ? installProgressLabel(installProgress) : '正在连接 npm 官方源…'}
                </p>
              </div>
            ) : null}
            {notice ? <p style={{ margin: '10px 0 0', fontSize: 11, lineHeight: 1.6, color: '#6f6759', whiteSpace: 'pre-wrap' }}>{notice}</p> : null}
            <button
              type="button"
              onClick={() => setSetupOpen(true)}
              style={{ marginTop: 12, width: '100%', background: 'transparent', border: 'none', color: '#4f6f5a', fontSize: 12, cursor: 'pointer' }}
            >
              查看接入方式与配置
            </button>
          </div>
        </div>
      </div>
    );
  }

  const lastUserIndex = messages.reduce(
    (last, message, index) => (message.role === 'user' ? index : last),
    -1
  );
  const pendingModeRisk = pendingPermissionMode ? permissionModeRiskNotice(pendingPermissionMode) : null;
  const toolTimeline = toolEvents.length > 0 ? (
    <details className="kr-qa__tool-timeline">
      <summary>工具调用 · {toolEvents.length}</summary>
      <div className="kr-qa__tool-list">
        {toolEvents.map((tool) => (
          <div key={tool.id} className={'kr-qa__tool' + (tool.status === 'running' ? ' is-running' : '')}>
            <span className="kr-qa__tool-dot" />
            <span className="kr-qa__tool-title">{tool.title}</span>
            <span className="kr-qa__tool-status">
              {tool.status === 'running' ? '进行中' : tool.status === 'failed' || tool.status === 'error' ? '失败' : '完成'}
            </span>
          </div>
        ))}
      </div>
    </details>
  ) : null;

  return (
    <div
      className={'kr-qa' + (sessionSidebar ? ' kr-qa--sidebar' : '')}
      style={{ position: 'relative' }}
      onDragEnter={onChatDragEnter}
      onDragOver={onChatDragOver}
      onDragLeave={onChatDragLeave}
      onDrop={onChatDrop}
    >
      {dropActive ? (
        <div
          className="kr-qa__drop-hint"
          style={{
            position: 'absolute',
            inset: 8,
            zIndex: 60,
            borderRadius: 10,
            border: '2px dashed #4f6f5a',
            background: 'rgb(255 253 247 / 90%)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 13,
            color: '#4f6f5a',
            pointerEvents: 'none'
          }}
        >
          松开以添加附件（模板 / 样式 / PDF / 文本 / 图片）
        </div>
      ) : null}
      {pendingPermissionMode && pendingModeRisk ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="权限模式风险确认"
          style={{ position: 'fixed', inset: 0, zIndex: 230, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20, background: 'rgb(40 30 15 / 32%)' }}
        >
          <div style={{ width: 'min(460px, 92vw)', padding: 18, borderRadius: 10, border: '1px solid #d8cbb2', background: '#fffdf7' }}>
            <h3 style={{ margin: 0, fontSize: 15 }}>{pendingModeRisk.title}</h3>
            <p style={{ fontSize: 12, lineHeight: 1.7, color: '#5f574a', whiteSpace: 'pre-wrap' }}>{pendingModeRisk.body}</p>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
              <button
                type="button"
                onClick={() => {
                  setAgentPermissionMode(pendingPermissionMode);
                  setPendingPermissionMode(null);
                  setNotice('权限模式已切换为：' + agentPermissionModeLabel(pendingPermissionMode));
                }}
              >
                {pendingModeRisk.confirmLabel}
              </button>
              <button type="button" onClick={() => setPendingPermissionMode(null)}>取消</button>
            </div>
          </div>
        </div>
      ) : null}
      {permission ? (
        <div style={{ position: 'fixed', inset: 0, zIndex: 220, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20, background: 'rgb(40 30 15 / 32%)' }}>
          <div style={{ width: 'min(420px, 92vw)', padding: 16, borderRadius: 10, border: '1px solid #d8cbb2', background: '#fffdf7' }}>
            <h3 style={{ margin: 0, fontSize: 15 }}>{permission.title}</h3>
            {permission.message ? <p style={{ fontSize: 12, color: '#6f6759' }}>{permission.message}</p> : null}
            {permission.autoState === 'checking' ? (
              <p role="status" style={{ fontSize: 12, color: '#4f6f5a', margin: '8px 0' }}>
                自动批准模式：正在对照你最近发送的要求，判断这项权限是否应当自动放行…
              </p>
            ) : null}
            {permission.reviewReason ? (
              <div role="alert" style={{ margin: '10px 0', padding: '9px 10px', borderRadius: 7, border: '1px solid #e4c5a6', background: '#fff6e9', fontSize: 12, lineHeight: 1.65, color: '#6d4223' }}>
                <strong>未自动批准</strong>：{permission.reviewReason}
                <div>这只是一项预判，没有替你拒绝；请查看上面的具体权限后自行决定。</div>
              </div>
            ) : null}
            {permission.method === 'confirm' ? (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 12 }}>
                <button type="button" disabled={permission.autoState === 'checking'} onClick={() => void replyPiPermission({ confirmed: true }, 'session')}>允许（本会话免问）</button>
                <button type="button" disabled={permission.autoState === 'checking'} onClick={() => void replyPiPermission({ confirmed: false })}>拒绝</button>
              </div>
            ) : permission.method === 'select' ? (
              <div style={{ display: 'grid', gap: 6, marginTop: 12 }}>
                {(permission.options ?? []).map((option) => <button key={option.id} type="button" onClick={() => void replyPiPermission({ value: option.name })}>{option.name}</button>)}
              </div>
            ) : (
              <div style={{ display: 'grid', gap: 8, marginTop: 10 }}>
                <textarea value={uiValue} onChange={(event) => setUiValue(event.target.value)} rows={4} style={{ width: '100%', padding: 7, border: '1px solid #e2d6bf', borderRadius: 6, font: 'inherit', fontSize: 12 }} />
                <button type="button" onClick={() => void replyPiPermission({ value: uiValue })}>提交</button>
                <button type="button" onClick={() => void replyPiPermission({ cancelled: true })}>取消</button>
              </div>
            )}
          </div>
        </div>
      ) : null}
      {sessionSidebar ? (
        <aside className="kr-qa__session-rail" aria-label="会话历史">
          <div className="kr-qa__session-rail-head">
            <strong>会话</strong>
            <button type="button" onClick={() => void startNewSession()}>新建</button>
          </div>
          <div className="kr-qa__session-rail-list">
            {sessions.length === 0 ? <p className="kr-qa__session-rail-empty">还没有会话</p> : null}
            {sessions.map((session) => (
              <div
                key={session.id}
                className={'kr-qa__session-item' + (session.id === activeSessionId ? ' is-active' : '')}
              >
                {renamingId === session.id ? (
                  <input
                    className="kr-qa__session-rename"
                    value={renameDraft}
                    autoFocus
                    onChange={(event) => setRenameDraft(event.target.value)}
                    onBlur={() => commitRename(session.id)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') commitRename(session.id);
                      if (event.key === 'Escape') setRenamingId('');
                    }}
                  />
                ) : (
                  <button type="button" className="kr-qa__session-pick" onClick={() => void switchSession(session.id)} title={session.title}>
                    <span className="kr-qa__session-title">{session.title}</span>
                    <span className="kr-qa__session-id">{session.id.slice(0, 8)}</span>
                  </button>
                )}
                <div className="kr-qa__session-ops">
                  <button type="button" title="重命名" aria-label="重命名会话" onClick={() => beginRename(session)}><ChatIcon name="rename" /></button>
                  <button type="button" title="删除" aria-label="删除会话" onClick={() => void deleteSessionById(session.id)}><ChatIcon name="remove" /></button>
                </div>
              </div>
            ))}
          </div>
          <div className="kr-qa__session-rail-head">
            <strong>会话文件</strong>
            <button type="button" onClick={() => void refreshSessionFiles()}>刷新</button>
          </div>
          <div className="kr-qa__session-rail-list">
            {!activeSessionId ? <p className="kr-qa__session-rail-empty">先开始一个会话</p> : null}
            {activeSessionId && sessionFiles.length === 0 ? (
              <p className="kr-qa__session-rail-empty">{filesBusy ? '读取中…' : '还没有文件'}</p>
            ) : null}
            {sessionFiles.map((file) => (
              <div key={file.key} className="kr-qa__session-item" title={file.meta + ' · ' + file.name}>
                <span className="kr-qa__session-pick">
                  <span className="kr-qa__session-title">{file.name}</span>
                  <span className="kr-qa__session-id">{file.meta} · {formatBytesLabel(file.size)}</span>
                </span>
                <div className="kr-qa__session-ops">
                  <button type="button" title="删除" aria-label={'删除 ' + file.name} onClick={() => void deleteSessionFile(file)}>
                    <ChatIcon name="remove" />
                  </button>
                </div>
              </div>
            ))}
          </div>
          <div className="kr-qa__session-rail-head">
            <strong>后台任务</strong>
          </div>
          <div className="kr-qa__session-rail-list">
            {!activeSessionId ? <p className="kr-qa__session-rail-empty">先开始一个会话</p> : null}
            {activeSessionId && agentTasks.length === 0 ? <p className="kr-qa__session-rail-empty">没有后台任务</p> : null}
            {agentTasks.map((task) => {
              const round = Number(task.progress?.round ?? task.rounds ?? 0);
              const finished = task.status === 'done' || task.status === 'failed' || task.status === 'cancelled';
              return (
                <div key={task.id} className="kr-qa__session-item" title={task.prompt}>
                  <span className="kr-qa__session-pick">
                    <span className="kr-qa__session-title">
                      {agentTaskStatusLabel(task.status)} · 第 {round}/{task.maxRounds} 轮
                    </span>
                    <span className="kr-qa__session-id">
                      {(task.error || String(task.progress?.lastText ?? '')).slice(0, 60) || task.kind}
                    </span>
                  </span>
                  <div className="kr-qa__session-ops">
                    {finished ? (
                      task.status !== 'done' ? (
                        <button type="button" title="续跑" aria-label="续跑任务" onClick={() => void resumeAgentTask(task)}>
                          <ChatIcon name="refresh" />
                        </button>
                      ) : null
                    ) : (
                      <button type="button" title="停止" aria-label="停止任务" onClick={() => void stopAgentTask(task)}>
                        <ChatIcon name="stop" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </aside>
      ) : null}
      <div className="kr-qa__main">
      <div className="kr-qa__bar">
        <span className={'kr-qa__status' + (connected ? ' is-on' : '')}>{connecting ? '连接中…' : connected ? '已连接' : '未连接'}</span>
        <button type="button" className="kr-qa__icon-btn" title="刷新连接" aria-label="刷新连接" disabled={connecting} onClick={() => void refreshConnection()}><ChatIcon name="refresh" /></button>
        {!sessionSidebar ? (
          <select className="kr-qa__select kr-qa__select--session" value={activeSessionId} onChange={(event) => void switchSession(event.target.value)}>
            <option value="">新会话 / 未选择</option>
            {sessions.map((session) => <option key={session.id} value={session.id}>{session.title} · {session.id.slice(0, 8)}</option>)}
          </select>
        ) : null}
        <span className="kr-qa__grow" />
        <div className="kr-qa__session-menu">
          <button
            type="button"
            className="kr-qa__icon-btn"
            title="会话操作"
            aria-label="会话操作"
            aria-haspopup="menu"
            aria-expanded={sessionMenuOpen}
            onClick={() => setSessionMenuOpen((open) => !open)}
          >
            <ChatIcon name="more" />
          </button>
          {sessionMenuOpen ? (
            <div className="kr-qa__session-menu-pop" role="menu" aria-label="会话操作">
              {!sessionSidebar ? (
                <>
                  <button type="button" role="menuitem" onClick={() => { setSessionMenuOpen(false); void startNewSession(); }}>
                    新建会话
                  </button>
                  <button type="button" role="menuitem" disabled={!activeSessionId} onClick={() => { setSessionMenuOpen(false); renameSession(); }}>
                    重命名
                  </button>
                  <button type="button" role="menuitem" disabled={!activeSessionId} onClick={() => { setSessionMenuOpen(false); void deleteSession(); }}>
                    删除
                  </button>
                  <div className="kr-qa__session-menu-sep" />
                </>
              ) : null}
              <button type="button" role="menuitem" onClick={() => { setSessionMenuOpen(false); setSetupOpen(true); }}>
                接入配置
              </button>
            </div>
          ) : null}
        </div>
      </div>
      <div
        ref={messageListRef}
        className="kr-qa__messages"
        onScroll={(event) => {
          const element = event.currentTarget;
          stickToBottomRef.current =
            element.scrollHeight - element.scrollTop - element.clientHeight < 60;
        }}
      >
        {projectContext && !projectDismissed ? (
          <div className="kr-qa__context kr-qa__context--project">
            <div className="kr-qa__context-meta">
              <span>当前项目：{projectContext.name}</span>
              <button type="button" onClick={() => setProjectDismissed(true)} aria-label="移除项目上下文" title="移除项目上下文">×</button>
            </div>
          </div>
        ) : null}
        {context ? (
          <div className="kr-qa__context">
            <div className="kr-qa__context-meta">
              <span>当前文献《{context.name}》· 第 {context.page} 页{context.quote && quoteOpen ? ' · 已选文本' : ''}</span>
              {onClearContext ? (
                <button type="button" onClick={onClearContext} aria-label="移除文献上下文" title="移除文献上下文">×</button>
              ) : null}
            </div>
          </div>
        ) : null}
        {!messages.length && !stream ? (
          <div className="kr-qa__empty">
            <p>
              {context
                ? '可以问这页在讲什么、解释选中段落，或让它查阅全文找相关论证。'
                : writingEmptyHint ??
                  '让研究助手检索文献库、整理笔记与批注、检查引用，或直接讨论某个研究问题。'}
            </p>
            {!context ? (
              <div className="kr-qa__suggestions">
                {(writingSuggestions ?? ['帮我梳理文献库的研究主题', '整理最近添加的笔记', '检查一段引用的出处']).map((suggestion) => (
                  <button key={suggestion} type="button" onClick={() => setInput(suggestion)}>{suggestion}</button>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
        {messages.map((message, index) => (
          <Fragment key={index}>
            <QaMessage
              role={message.role}
              text={message.text}
              citations={message.citations}
              context={context}
              documentNames={documentNames}
              answerMode={message.answerMode}
              answerModeReason={message.answerModeReason}
              answerModeAuto={message.answerModeAuto}
              verification={message.verification}
              argumentAdvice={message.argumentAdvice}
              argumentAdviceGuard={message.argumentAdviceGuard}
              images={message.images}
              quote={message.quote}
              openImage={openAttachmentImage}
              onOpenPage={onOpenPage}
              onOpenCitation={onOpenCitation}
              onOpenWebCitation={onOpenWebCitation}
              onInsertOutline={onInsertOutline}
            />
            {index === lastUserIndex ? toolTimeline : null}
          </Fragment>
        ))}
        {lastUserIndex < 0 ? toolTimeline : null}
        {stream ? (
          <QaMessage
            role="assistant"
            text={stripAnswerModeMarker(stream)}
            citations={citationsRef.current}
            context={context}
            documentNames={documentNames}
            onOpenPage={onOpenPage}
            onOpenCitation={onOpenCitation}
            onOpenWebCitation={onOpenWebCitation}
            onInsertOutline={onInsertOutline}
          />
        ) : null}
        {busy && !stripAnswerModeMarker(stream).trim() ? (
          <div className="kr-qa__working" role="status" aria-live="polite">
            <span className="kr-qa__pending-dots" aria-hidden="true"><i /><i /><i /></span>
            <span>
              {resumedInflight
                ? '上一轮回答仍在生成（切换页面不会中断）…'
                : toolEvents.length > 0
                  ? '助手正在处理工具结果…'
                  : '已发送，等待助手响应…'}
            </span>
          </div>
        ) : null}
        {notice ? <div className="kr-qa__notice">{notice}</div> : null}
      </div>
      <div className="kr-qa__composer">
        <div
          className="kr-qa__grip"
          role="separator"
          aria-label="拖动调整输入框高度"
          title="拖动调整输入框高度"
          onPointerDown={(event) => {
            event.preventDefault();
            composerDragRef.current = { startY: event.clientY, startHeight: composerHeight };
            const target = event.currentTarget;
            target.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            const drag = composerDragRef.current;
            if (!drag) return;
            const next = drag.startHeight + (drag.startY - event.clientY);
            setComposerHeight(Math.max(90, Math.min(360, next)));
          }}
          onPointerUp={() => { composerDragRef.current = null; }}
        >
          <span />
        </div>
        {webSearchNativeIssue && webSearchNativeIssue !== dismissedWebSearchIssue ? (
          <div className="kr-qa__web-warning" role="alert">
            <span>{webSearchNativeIssue}</span>
            <button
              type="button"
              className="kr-qa__web-warning-close"
              aria-label="关闭高级模式提示"
              title="关闭提示（模型或设置变化后会再次提示）"
              onClick={() => setDismissedWebSearchIssue(webSearchNativeIssue)}
            >
              ×
            </button>
          </div>
        ) : null}
        {ocrNotices.length > 0 ? (
          <div className="kr-qa__notice" role="status">
            {ocrNotices.map((request) => (
              <div key={request.id} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <span>第 {request.pageStart}–{request.pageEnd} 页识别完成（{request.engineLabel}）。</span>
                <button
                  type="button"
                  onClick={() => {
                    setOcrNotices((current) => current.filter((item) => item.id !== request.id));
                    void send(
                      '【识别完成】第 ' + request.pageStart + '–' + request.pageEnd + ' 页的 OCR 已完成，识别结果已写入本机页面文字。请继续回答，并用一行说明识别了哪些页；引用需核对原文。'
                    );
                  }}
                >
                  让助手继续
                </button>
                <button
                  type="button"
                  onClick={() => setOcrNotices((current) => current.filter((item) => item.id !== request.id))}
                >
                  忽略
                </button>
              </div>
            ))}
          </div>
        ) : null}
        {inlineScopeApproval && pendingOcr.length > 0 ? (
          <div className="kr-qa__scope-approval" role="alert">
            <div className="kr-qa__scope-approval-head">
              <strong>识别请求</strong>
              <span>{pendingOcr.length} 项等待确认</span>
            </div>
            {pendingOcr.map((request) => (
              <div className="kr-qa__scope-approval-item" key={request.id}>
                <div>
                  <div className="kr-qa__scope-approval-title">
                    {request.documentName} · 第 {request.pageStart}–{request.pageEnd} 页（{request.pageCount} 页）
                  </div>
                  <div className="kr-qa__scope-approval-meta">
                    {request.engineLabel} · 页面图像会发送到 {request.destination}
                  </div>
                </div>
                <div className="kr-qa__scope-approval-actions">
                  <button type="button" disabled={ocrBusyId === request.id} onClick={() => void decideOcr(request, true)}>
                    允许识别
                  </button>
                  <button type="button" disabled={ocrBusyId === request.id} onClick={() => void decideOcr(request, false)}>
                    拒绝
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : null}
        {pendingScope.length > 0 ? (
          <div className="kr-qa__scope-approval" role="alert">
            <div className="kr-qa__scope-approval-head">
              <strong>权限申请</strong>
              <span>{pendingScope.length} 项等待批准</span>
            </div>
            {pendingScope.map((grant) => (
              <div className="kr-qa__scope-approval-item" key={grant.id}>
                <div>
                  <div className="kr-qa__scope-approval-title">{scopeGrantLabel(grant)}</div>
                  <div className="kr-qa__scope-approval-meta">
                    来源：{AGENT_RUNTIME_NAME.pi} · 请求能力：{grant.caps.join(' / ') || 'read'}
                  </div>
                  {permissionReviewNotes.get(grant.id) ? (
                    <div className="kr-qa__scope-approval-meta" role="alert" style={{ color: '#8a4b25', marginTop: 4 }}>
                      未自动批准：{permissionReviewNotes.get(grant.id)}（仍由你决定）
                    </div>
                  ) : null}
                </div>
                <div className="kr-qa__scope-approval-actions">
                  <button type="button" disabled={scopeBusyId === grant.id} onClick={() => void approveScopeGrant(grant, ['read'], true)}>
                    允许读取
                  </button>
                  <button type="button" disabled={scopeBusyId === grant.id} onClick={() => void approveScopeGrant(grant, ['read', 'write', 'organize'], true)}>
                    允许读写整理
                  </button>
                  <button type="button" disabled={scopeBusyId === grant.id} onClick={() => void approveScopeGrant(grant, [], false)}>
                    拒绝
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : null}
        {context?.quote && quoteOpen ? (
          <div className="kr-qa__quote-pop" role="note">
            <div className="kr-qa__quote-pop-head">
              <span>引用原文</span>
              <button
                type="button"
                onClick={() => {
                  setQuoteOpen(false);
                  onQuoteConsumed?.();
                }}
                aria-label="关闭引用原文"
                title="关闭引用原文"
              >
                ×
              </button>
            </div>
            <blockquote>{context.quote}</blockquote>
          </div>
        ) : null}
        {pendingSwitch ? (
          <div className="kr-qa__switch-confirm" role="alert">
            <span>
              {pendingSwitch.kind === 'model'
                ? '当前会话已有对话。切换模型后会从下一条消息开始使用新模型，已有历史保留。'
                : '当前会话已有对话。切换思考强度后会从下一条消息生效，已有历史保留。'}
            </span>
            <button type="button" onClick={() => void confirmPendingSwitch()}>确认切换</button>
            <button type="button" onClick={() => setPendingSwitch(null)}>取消</button>
          </div>
        ) : null}

        {chatAttachments.length > 0 || attachmentBusy ? (
          <div className="kr-qa__attachments" role="list" aria-label="对话附件">
            {chatAttachments.map((item) => (
              <span
                key={item.id}
                role="listitem"
                className="kr-qa__attachment"
                title={item.summary + (item.warnings.length > 0 ? '\n' + item.warnings.join('\n') : '')}
              >
                {item.fileName}
                <button
                  type="button"
                  aria-label={'移除附件 ' + item.fileName}
                  onClick={() =>
                    setChatAttachments((current) => current.filter((entry) => entry.id !== item.id))
                  }
                >
                  ×
                </button>
              </span>
            ))}
            {attachmentBusy ? <span className="kr-qa__attachment is-busy">处理中…</span> : null}
          </div>
        ) : null}
        {selectedReferences.length > 0 ? (
          <div className="kr-qa__refs" role="list" aria-label="本轮引用的材料">
            {selectedReferences.map((reference) => {
              const open = referenceDetailKey === reference.key;
              return (
                <span key={reference.key} role="listitem" className="kr-qa__ref-chip-wrap">
                  <button
                    type="button"
                    className={'kr-qa__ref-chip' + (open ? ' is-open' : '')}
                    title={referenceHoverText(reference)}
                    aria-expanded={open}
                    aria-haspopup="dialog"
                    onClick={() => {
                      setReferencePickerOpen(false);
                      setReferenceDetailKey(open ? '' : reference.key);
                    }}
                  >
                    <span className="kr-qa__ref-chip-kind">
                      {AGENT_REFERENCE_KIND_LABELS[reference.kind]}
                    </span>
                    <span className="kr-qa__ref-chip-name">{reference.title}</span>
                  </button>
                  {open ? (
                    <div
                      className="kr-qa__ref-detail"
                      role="dialog"
                      aria-label={`引用详情：${reference.title}`}
                      onMouseDown={(event) => event.stopPropagation()}
                    >
                      <div className="kr-qa__ref-detail-head">
                        <strong>{reference.title}</strong>
                        <button
                          type="button"
                          aria-label="关闭引用详情"
                          title="关闭"
                          onClick={() => setReferenceDetailKey('')}
                        >
                          ×
                        </button>
                      </div>
                      {reference.subtitle ? (
                        <p className="kr-qa__ref-detail-meta">{reference.subtitle}</p>
                      ) : null}
                      <pre className="kr-qa__ref-detail-content">
                        {reference.content || '（无正文内容）'}
                      </pre>
                      <div className="kr-qa__ref-detail-actions">
                        <button
                          type="button"
                          className="kr-qa__ref-remove"
                          onClick={() => removeReference(reference.key)}
                        >
                          取消引用
                        </button>
                      </div>
                    </div>
                  ) : null}
                </span>
              );
            })}
          </div>
        ) : null}
        {referencePickerOpen ? (
          <div className="kr-qa__ref-area">
            {referenceVariant === 'reader' ? (
              context?.documentId && api ? (
                <AgentReferenceQuickMenu
                  api={api}
                  documentId={context.documentId}
                  documentName={context.name}
                  selected={selectedReferences}
                  onToggle={toggleReference}
                  onOpenMore={() => {
                    setReferencePickerOpen(false);
                    setReferenceDialog({ kind: 'annotations_notes', initialTab: 'annotations' });
                  }}
                  onClose={() => setReferencePickerOpen(false)}
                />
              ) : (
                <div className="kr-agent-ref-panel kr-agent-ref-panel--categories" role="dialog" aria-label="引用材料">
                  <div className="kr-agent-ref-panel__head">
                    <div><strong>引用当前文献的批注和笔记</strong></div>
                    <button type="button" className="kr-agent-ref-close" aria-label="关闭引用选择" onClick={() => setReferencePickerOpen(false)}>×</button>
                  </div>
                  <p className="kr-agent-ref-panel__status">当前窗口没有可用的文献与会话接口，暂时无法读取批注和笔记。</p>
                </div>
              )
            ) : (
              <div className="kr-agent-ref-panel kr-agent-ref-panel--categories" role="dialog" aria-label="选择引用类型">
                <div className="kr-agent-ref-panel__head">
                  <div>
                    <strong>引用材料</strong>
                    <span>选择类型后打开弹窗，可多选</span>
                  </div>
                  <button
                    type="button"
                    className="kr-agent-ref-close"
                    aria-label="关闭引用选择"
                    title="关闭"
                    onClick={() => setReferencePickerOpen(false)}
                  >
                    ×
                  </button>
                </div>
                {api ? (
                  <div className="kr-agent-ref-categories">
                    {agentReferenceCategories(referenceVariant).map((category) => (
                      <button
                        key={category.kind}
                        type="button"
                        className="kr-agent-ref-category"
                        onClick={() => {
                          setReferencePickerOpen(false);
                          setReferenceDialog({ kind: category.kind });
                        }}
                      >
                        <strong>{category.title}</strong>
                        <span>{category.hint}</span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="kr-agent-ref-panel__status">当前窗口没有可用的文献与会话接口，暂时无法引用材料。</p>
                )}
                <p className="kr-agent-ref-panel__note">已选 {selectedReferences.length} 项，再次点击已选条目可取消。</p>
              </div>
            )}
          </div>
        ) : null}
        <textarea
          className="kr-qa__input"
          value={input}
          onChange={(event) => {
            const next = event.target.value;
            // 输入 @（或粘贴后以 @ 结尾的新增）直接唤醒引用选择器，不把触发符留在问题里。
            if (next.endsWith('@') && next.length === input.length + 1) {
              setInput(next.slice(0, -1));
              setReferencePickerOpen(true);
              setReferenceDetailKey('');
              return;
            }
            setInput(next);
          }}
          onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void send(); } }}
          placeholder="输入问题…"
          style={{ height: composerHeight }}
        />
        <div className="kr-qa__row kr-qa__row--controls">
          <select
            className="kr-qa__select kr-qa__select--model kr-qa__select--composer"
            value={activeModelId}
            onChange={(event) => requestModelSwitch(event.target.value)}
            title={modelLabel || '当前会话模型'}
            aria-label="当前会话模型"
            disabled={busy}
          >
            {modelProfiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name.split(' · ').pop()}</option>)}
          </select>
          <details
            ref={tuningRef}
            className="kr-qa__tuning"
            open={tuningOpen}
            onToggle={(event) => setTuningOpen(event.currentTarget.open)}
          >
            <summary title="思考、联网、回答模式与权限">对话设置</summary>
            <div className="kr-qa__tuning-panel">
              {supportsReasoning ? (
                <label className="kr-qa__tuning-row">
                  <span>思考</span>
                  <select
                    className="kr-qa__select kr-qa__select--thinking kr-qa__select--composer"
                    value={thinkingValue}
                    onChange={(event) => requestThinkingSwitch(event.target.value)}
                    title="思考强度"
                    aria-label="思考强度"
                    disabled={busy}
                  >
                    {thinkingLevels.map((level) => (
                      <option key={level.value} value={level.value}>{level.label}</option>
                    ))}
                  </select>
                </label>
              ) : null}
              {webSearchReady ? (
                <label className="kr-qa__tuning-row">
                  <span>联网</span>
                  <select
                    className="kr-qa__select kr-qa__select--web-search kr-qa__select--composer"
                    value={webSearchMode}
                    onChange={(event) => changeWebSearchMode(event.target.value as WebSearchMode)}
                    title={'本会话联网：' + webSearchModeLabel(webSearchMode) + '（需在设置 → 搜索服务配置）'}
                    aria-label="本会话联网"
                    disabled={busy}
                  >
                    {WEB_SEARCH_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value} title={option.hint}>{option.label}</option>
                    ))}
                  </select>
                </label>
              ) : null}
              <label className="kr-qa__tuning-row">
                <span>回答</span>
                <select
                  className="kr-qa__select kr-qa__select--answer-mode kr-qa__select--composer"
                  value={answerMode}
                  onChange={(event) => changeAnswerMode(event.target.value as AnswerMode)}
                  title="本会话回答模式：自动判定 / 仅文献 / 文献优先 / 开放讨论"
                  aria-label="本会话回答模式"
                >
                  {ANSWER_MODE_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value} title={option.hint}>{option.label}</option>
                  ))}
                </select>
              </label>
              <label className="kr-qa__tuning-row">
                <span>权限</span>
                <select
                  className="kr-qa__select kr-qa__select--permission kr-qa__select--composer"
                  value={pendingPermissionMode ?? permissionMode}
                  onChange={(event) => {
                    const next = event.target.value as AgentPermissionMode;
                    if (next === permissionMode) return;
                    if (next === 'manual') {
                      setAgentPermissionMode('manual');
                      setPendingPermissionMode(null);
                      setNotice('权限模式已切换为：手动审批');
                      return;
                    }
                    // 自动批准/完全开放必须先阅读风险说明并确认；取消时保持原模式。
                    setPendingPermissionMode(next);
                  }}
                  title={'权限模式：' + agentPermissionModeLabel(permissionMode) + '（' + (AGENT_PERMISSION_OPTIONS.find((option) => option.value === permissionMode)?.hint ?? '') + '）'}
                  aria-label="权限模式"
                >
                  {AGENT_PERMISSION_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value} title={option.hint}>{option.label}</option>
                  ))}
                </select>
              </label>
            </div>
          </details>
          <input
            ref={attachmentInputRef}
            type="file"
            multiple
            accept=".docx,.dotx,.dotm,.doc,.dot,.csl,.bib,.pdf,.txt,.md,.png,.jpg,.jpeg,.webp"
            style={{ display: 'none' }}
            onChange={(event) => void attachFiles(event.target.files)}
          />
          <button
            type="button"
            className="kr-qa__btn kr-qa__btn--icon"
            title="添加附件：模板/范文（.docx/.dotx）→ 模板库+规格；.csl → 引用样式；.pdf/.txt/.md/.bib → 助手可读全文；.png/.jpg/.webp → 看图（需模型支持）"
            aria-label="添加附件"
            disabled={attachmentBusy || busy}
            onClick={() => attachmentInputRef.current?.click()}
          >
            <ChatIcon name="attach" />
          </button>
          <button
            type="button"
            className="kr-qa__btn kr-qa__btn--icon kr-qa__at"
            title="引用批注、笔记、模型等材料（也可在输入框直接输入 @）"
            aria-label="引用材料"
            aria-expanded={referencePickerOpen}
            disabled={busy}
            onClick={() => {
              setReferencePickerOpen((open) => !open);
              setReferenceDetailKey('');
            }}
          >
            @
          </button>
          <button
            type="button"
            className="kr-qa__btn kr-qa__btn--primary kr-qa__send kr-qa__send--icon"
            title={busy ? '停止生成' : '发送'}
            aria-label={busy ? '停止生成' : '发送'}
            disabled={!busy && !input.trim()}
            onClick={() => (busy ? void stop() : void send())}
          >
            <ChatIcon name={busy ? 'stop' : 'send'} />
          </button>
        </div>
        <div className="kr-qa__compliance">AI 可能出错，请核对原文与页码后再采用。</div>
      </div>
      </div>
      {referenceDialog && api ? (
        <AgentReferenceDialog
          key={`${referenceDialog.kind}:${referenceDialog.initialTab ?? ''}`}
          api={api}
          kind={referenceDialog.kind}
          initialTab={referenceDialog.initialTab}
          currentDocumentId={context?.documentId}
          documentNames={documentNames}
          selected={selectedReferences}
          onSelect={addReference}
          onRemove={removeReference}
          onClose={() => setReferenceDialog(null)}
        />
      ) : null}
    </div>
  );
}

function QaMessage({
  role,
  text,
  quote,
  citations,
  context,
  documentNames,
  answerMode,
  answerModeReason,
  answerModeAuto,
  verification,
  argumentAdvice,
  argumentAdviceGuard,
  images,
  openImage,
  onOpenPage,
  onOpenCitation,
  onOpenWebCitation,
  onInsertOutline
}: {
  role: 'user' | 'assistant';
  text: string;
  /** 用户消息随提示词发出的「引用原文」选文（仅方案 A：用于气泡内可见）。 */
  quote?: string;
  citations?: AgentCitation[];
  context: ReadingContext | null;
  documentNames?: Record<string, string>;
  answerMode?: ResolvedAnswerMode;
  answerModeReason?: string;
  answerModeAuto?: boolean;
  verification?: Message['verification'];
  argumentAdvice?: ArgumentAdviceLookup[];
  argumentAdviceGuard?: string[];
  images?: Message['images'];
  openImage?(attachmentId: string): void;
  onOpenPage?(page: number): void;
  onOpenCitation?(page: number, quote: string, lineStart?: number, lineEnd?: number, hint?: string, wholePage?: boolean): void;
  onOpenWebCitation?(url: string): void;
  onInsertOutline?(text: string): void;
}): JSX.Element {
  const modeLabel = answerMode
    ? (answerModeAuto ? '自动 · ' : '') + answerModeLabel(answerMode)
    : '';
  const citedAnchorIds = citedAnchorIdsInText(text);
  const citationNumbers = citationNumberMap(text, citations ?? []);
  // 有 [[cite:…]] 就即使一个都解析不到也渲染上标：渲染成「?」，点击给出可见提示，不静默。
  const hasCiteMarkers = citedAnchorIds.length > 0;
  const citationPreviews: Record<string, { label?: string; page?: number; quote?: string; kind?: 'document' | 'web'; unresolved?: boolean }> = {};
  for (const anchorId of citedAnchorIds) {
    const hit = citationByAnchorId(citations ?? [], anchorId);
    if (!hit) {
      citationPreviews[anchorId] = { unresolved: true };
      continue;
    }
    if (isWebCitation(hit)) {
      citationPreviews[anchorId] = { label: hit.siteName || hit.title, quote: hit.quote, kind: 'web' };
      continue;
    }
    citationPreviews[anchorId] = {
      label:
        (context && context.documentId === hit.documentId ? context.name : undefined) ??
        documentNames?.[hit.documentId] ??
        hit.documentId,
      page: hit.page,
      quote: hit.quote,
      kind: 'document'
    };
  }
  const verifyParts: string[] = [];
  if (verification?.unresolved) verifyParts.push(verification.unresolved + ' 处锚点未解析');
  if (verification?.sourceChanged) verifyParts.push(verification.sourceChanged + ' 处原文已变更');
  if (verification?.lineMismatch) verifyParts.push(verification.lineMismatch + ' 处行号与引文不一致');
  if (verification?.misplaced) verifyParts.push(verification.misplaced + ' 处引用未落在句末');
  if (verification?.uncited) verifyParts.push(verification.uncited + ' 句未见来源');
  if (verification?.unsupported) verifyParts.push(verification.unsupported + ' 条引文未支撑断言');
  if (verification?.modelUnsupported) verifyParts.push('模型复核：' + verification.modelUnsupported + '/' + (verification.modelChecked ?? 0) + ' 条未支撑');
  if (verification?.webQuote) verifyParts.push(verification.webQuote + ' 处网页引文与正文不符');
  if (verification?.weakCitations) verifyParts.push('弱引用 ' + verification.weakCitations + ' 处（页码标注，未计入严格覆盖率）');
  if (verification?.pageNotRead) verifyParts.push(verification.pageNotRead + ' 处页码未在读取记录中');
  const showVerify = verifyParts.length > 0;
  const isAi = role === 'assistant';
  // 模型只调工具、没返回正文时不要留一个空白助手气泡；历史里已有的空回答也这样兜底。
  const emptyAnswerFallback = isAi && !text.trim();
  const displayText = emptyAnswerFallback
    ? '（这条回答没有正文：模型只返回了内部标记/工具调用。可以重新提问，或把问题缩小到某一节再试。）'
    : text;
  const [copyState, setCopyState] = useState<'idle' | 'ok' | 'fail'>('idle');
  /** 上标无法解析/无法跳转时的可见提示（不静默无动作），几秒后自动消失。 */
  const [citeNotice, setCiteNotice] = useState('');
  useEffect(() => {
    if (!citeNotice) return;
    const timer = window.setTimeout(() => setCiteNotice(''), 6000);
    return () => window.clearTimeout(timer);
  }, [citeNotice]);
  const copyAnswer = async (): Promise<void> => {
    const ok = await copyPlainText(buildAiCopyText(displayText));
    setCopyState(ok ? 'ok' : 'fail');
    window.setTimeout(() => setCopyState('idle'), 1600);
  };
  const openCitationAnchor = (anchorId: string, hint = ''): void => {
    const hit = citationByAnchorId(citations ?? [], anchorId);
    if (!hit) {
      setCiteNotice('该引用锚点无法解析：可能引用了本轮未返回的来源，或超出单条消息保存的来源上限；请核对原文或重新提问。');
      return;
    }
    if (isWebCitation(hit)) {
      if (!onOpenWebCitation) {
        setCiteNotice('当前窗口无法打开网页来源。');
        return;
      }
      setCiteNotice('');
      onOpenWebCitation(hit.url);
      return;
    }
    if (!onOpenCitation && !onOpenPage) {
      setCiteNotice('当前窗口无法定位到引用原文页。');
      return;
    }
    setCiteNotice('');
    if (onOpenCitation) onOpenCitation(hit.page, hit.quote, hit.lineStart, hit.lineEnd, hint, hit.wholePage === true);
    else onOpenPage?.(hit.page);
  };
  return (
    <div
      className={'kr-qa__msg ' + (role === 'user' ? 'is-user' : 'is-agent')}
      data-ai-message={isAi ? 'true' : undefined}
    >
      <div className="kr-qa__who">
        {role === 'user' ? '我' : '助手'}
        {isAi ? (
          <span className="kr-qa__ai-tag" title={AI_LABEL_TITLE}>{AI_LABEL_TEXT}</span>
        ) : null}
        {role === 'assistant' && modeLabel ? (
          <span className="kr-qa__mode" title={answerModeReason || '本轮回答模式'}>
            {modeLabel}{answerModeReason ? ' · ' + answerModeReason : ''}
          </span>
        ) : null}
      </div>
      <div className="kr-qa__bubble">
        {role === 'assistant' ? (
          <MarkdownContent
            source={displayText}
            citationNumbers={hasCiteMarkers ? citationNumbers : undefined}
            citationPreviews={hasCiteMarkers ? citationPreviews : undefined}
            onOpenCitationAnchor={openCitationAnchor}
          />
        ) : (
          <>
            {quote ? (
              <blockquote className="kr-qa__bubble-quote" title={quote}>
                <span className="kr-qa__bubble-quote-label">引用原文</span>
                <span className="kr-qa__bubble-quote-text">{quote}</span>
              </blockquote>
            ) : null}
            <span style={{ whiteSpace: 'pre-wrap' }}>{text}</span>
          </>
        )}
        {(images ?? []).length > 0 ? (
          <div className="kr-qa__msg-images">
            {(images ?? []).map((image) => (
              <QaAttachmentThumb
                key={image.id}
                attachmentId={image.id}
                fileName={image.fileName}
                aiSource={image.aiSource}
                onOpen={openImage}
              />
            ))}
          </div>
        ) : null}
      </div>
      {citeNotice ? (
        <div className="kr-qa__cite-notice" role="status">{citeNotice}</div>
      ) : null}
      {isAi ? (
        <div className="kr-qa__msg-actions">
          <button
            type="button"
            className="kr-qa__copy"
            onClick={() => void copyAnswer()}
            title="复制回答正文，并在末尾附带 AI 生成标识"
          >
            {copyState === 'ok' ? '已复制（含 AI 标识）' : copyState === 'fail' ? '复制失败' : '复制'}
          </button>
          {onInsertOutline && /^#{1,6}\s+\S+/m.test(displayText) ? (
            <button
              type="button"
              className="kr-qa__copy"
              onClick={() => onInsertOutline(displayText)}
              title="把回答中的 Markdown 标题作为字级标题插入当前稿纸"
            >
              插入为提纲
            </button>
          ) : null}
        </div>
      ) : null}
      {isAi && argumentAdvice && argumentAdvice.length > 0 ? <ArgumentAdviceCards lookups={argumentAdvice} /> : null}
      {isAi && argumentAdviceGuard && argumentAdviceGuard.length > 0 ? (
        <div className="kr-qa__verify" title={argumentAdviceGuard.join(' / ')} role="status">
          论证建议核验：已按结构守卫补充边界提示（详见正文；以建议卡为准）
        </div>
      ) : null}
      {showVerify ? (
        <div className="kr-qa__verify" title={(verification?.codes ?? []).join(' / ')} role="status">
          引用核验：{verifyParts.join(' · ')}
        </div>
      ) : null}
      {!hasCiteMarkers && citations?.length ? (
        <details className="kr-qa__citation-details">
          <summary>引用来源 · {citations.length}</summary>
          <CitationList
            citations={citations}
            context={context}
            onOpenCitation={onOpenCitation}
            onOpenPage={onOpenPage}
            onOpenWebCitation={onOpenWebCitation}
          />
        </details>
      ) : null}
    </div>
  );
}

function mergeCitations(current: AgentCitation[], found: AgentCitation[]): AgentCitation[] {
  const merged = [...current];
  for (const item of found) {
    const duplicate = merged.some((existing) => {
      if (isWebCitation(existing) || isWebCitation(item)) {
        return isWebCitation(existing) && isWebCitation(item) && existing.anchorId === item.anchorId;
      }
      return existing.documentId === item.documentId && existing.page === item.page && existing.quote === item.quote;
    });
    if (!duplicate) merged.push(item);
  }
  // 收集阶段只按收集上限封顶（保存时再由 selectSavedCitations 按正文首次引用顺序
  // 截到 MAX_SAVED_CITATIONS）：工具事件按返回顺序合并，正文真正引用的锚点可能
  // 排在第 61 位之后，不能在这里提前按保存上限截掉。
  return merged.slice(0, MAX_COLLECTED_CITATIONS);
}

/**
 * 轮次级引用收集（会话级存储）：
 *
 * - 组件卸载（切到批注/笔记/写作等页面）后，问答面板的 effect 监听会退订，
 *   生成中的那一轮仍在后台继续。引用收集单独挂一份常驻监听，按当前轮次
 *   累积，切回来（或原轮次闭包落盘历史）时都能拿到完整来源；
 * - 每轮开始时用会话引用 Map 里已有的来源做种子：会话保留上下文，模型可能
 *   直接引用前几轮工具结果里的锚点（旧锚点是内容哈希，不会随轮次失效），
 *   这样这些锚点在本轮正文里也能被解析、保存与展示。
 */
interface CitationTurn {
  turnId: string;
  sessionId: string;
  documentId: string;
  /** 本轮工具事件实际返回/收集到的来源（按到达顺序）。 */
  fresh: AgentCitation[];
  /** 会话历史里已有的来源：模型可能跨轮引用旧锚点，解析与保存时作为回退来源。 */
  seed: AgentCitation[];
  /** 把本轮新收集到的来源写入会话级缓存（独立于消息引用的 GC）。 */
  remember?: (found: AgentCitation[]) => void;
  /** G6：本轮 structure.advice 工具事件里提取的契约对象（用于结构化建议卡与确定性守卫）。 */
  advice: ArgumentAdviceLookup[];
  /** 窄阅读账本：本轮读到的页（含随提示词实际附带的选文所在页）。 */
  reads: PageRead[];
}

let activeCitationTurn: CitationTurn | null = null;
let collectorAdapter: RuntimeAdapter | null = null;
let collectorUnsubscribers: Array<() => void> = [];

function feedActiveCitationTurn(event: unknown): void {
  const turn = activeCitationTurn;
  if (!turn) return;
  const found = citationsFromToolEvent(event, turn.documentId);
  if (found.length > 0) {
    turn.fresh = mergeCitations(turn.fresh, found);
    turn.remember?.(found);
  }
  const advice = extractArgumentAdviceLookups(event);
  if (advice.length > 0) turn.advice = dedupeAdviceLookups([...turn.advice, ...advice]).slice(0, 3);
  const reads = readPagesFromToolEvent(event, turn.documentId);
  if (reads.length > 0) turn.reads = mergePageReads(turn.reads, reads);
}

/** 安装常驻工具事件监听：只在有进行中的轮次时把结果并入该轮引用集合。 */
function ensureCitationCollector(adapter: RuntimeAdapter): void {
  if (collectorAdapter === adapter) return;
  for (const unsubscribe of collectorUnsubscribers) {
    try {
      unsubscribe();
    } catch {
      /* 旧监听取消失败不影响新监听 */
    }
  }
  collectorUnsubscribers = [];
  collectorAdapter = adapter;
  const offPi = adapter.onPiUpdate?.((event) => {
    const update = event as { type?: unknown };
    if (update.type === 'tool_execution_end') feedActiveCitationTurn(event);
  });
  if (offPi) collectorUnsubscribers.push(offPi);
}

/** 开始新一轮收集：用会话已有来源做种子并安装常驻监听。 */
function startCitationTurn(
  adapter: RuntimeAdapter,
  turnId: string,
  sessionId: string,
  documentId: string,
  seed: AgentCitation[],
  seedReads: PageRead[] = [],
  remember?: (found: AgentCitation[]) => void
): AgentCitation[] {
  const citations = [...seed];
  activeCitationTurn = { turnId, sessionId, documentId, fresh: [], seed: [...seed], remember, advice: [], reads: normalizePageReads(seedReads) };
  ensureCitationCollector(adapter);
  return citations;
}

/** 当前轮收集到的来源（含跨轮种子）的实时副本；轮次已切换时退回空数组。 */
function activeCitationsForTurn(turnId: string): AgentCitation[] {
  const turn = activeCitationTurn && activeCitationTurn.turnId === turnId ? activeCitationTurn : null;
  if (!turn) return [];
  // 本轮实际收集到的来源排在前面：整条回答没有行内锚点时退回的「本轮来源列表」
  // 仍优先展示本轮新拿到的来源，历史种子只作为跨轮引用的回退来源追加在后。
  return turn.seed.length > 0 ? mergeCitations(turn.fresh, turn.seed) : [...turn.fresh];
}

/** 本轮结构工具返回的论证建议契约对象；轮次已切换或未调用时返回空数组。 */
function activeAdviceForTurn(turnId: string): ArgumentAdviceLookup[] {
  const turn = activeCitationTurn && activeCitationTurn.turnId === turnId ? activeCitationTurn : null;
  return turn ? [...turn.advice] : [];
}

/** 当前轮收集到的已读页（含种子）；轮次已切换时退回空数组。 */
function activeReadsForTurn(turnId: string): PageRead[] {
  const turn = activeCitationTurn && activeCitationTurn.turnId === turnId ? activeCitationTurn : null;
  return turn ? [...turn.reads] : [];
}

/**
 * 单篇归属：只有当前阅读文献存在、且会话已读页全部属于同一篇时才把弱引用页码归属到它；
 * 否则不指定 pageDocumentId，由契约按「任一已读文献匹配」保守核对，避免跨文献误报。
 */
function pageDocumentIdForValidation(contextDocumentId: string | undefined, sessionReads: readonly PageRead[]): string | undefined {
  if (!contextDocumentId) return undefined;
  return sessionReads.every((item) => item.documentId === contextDocumentId) ? contextDocumentId : undefined;
}
