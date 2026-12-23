/** 写作侧栏 AI 助手的会话、建议与可回看依据。这些是建议数据，不是稿件正文。 */

import type { AiLedgerFile } from './manuscript.js';
import type { ArgumentAdviceExample, ArgumentAdviceLookup } from '../structure.js';

export type OutlineProvenance =
  | { kind: 'structureModel'; id: string; label: string; version?: number }
  | { kind: 'structureReport'; id: string; label: string; documentId?: string; page?: number }
  /** G6：结构工具命中包中的库内路线（套用到作者话题属 agent 迁移推断，不是已证成结论）。 */
  | {
      kind: 'argumentRoute';
      routeId: string;
      version: number;
      label: string;
      sourceLayers: string[];
      transferNotice: string;
    }
  /** G6：命中路线包中的受控类型簇；examples 为该簇已审阅实例锚点（可回跳原文）。 */
  | {
      kind: 'argumentCluster';
      routeId: string;
      routeVersion: number;
      clusterId: string;
      label: string;
      definition: string;
      criticalQuestions: string[];
      examples: ArgumentAdviceExample[];
      sourceLayers: string[];
    }
  | { kind: 'userIdea' }
  | { kind: 'agentInferred' };

export interface OutlineProposalNode {
  id: string;
  title: string;
  level: 1 | 2 | 3;
  purpose?: string;
  provenance: OutlineProvenance[];
}

export interface OutlineProposal {
  id: string;
  title: string;
  nodes: OutlineProposalNode[];
  createdAt: string;
}

export interface WritingAssistantMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  at: string;
  proposal?: OutlineProposal;
  /** G6：本轮经 lookupArgumentAdvice 取得的权威契约对象（命中包或显式未匹配 fallback）。 */
  argumentAdvice?: ArgumentAdviceLookup;
  /** G6：论证建议终答守卫实际追加的提示代码（与 QaChatPanel 同一确定性守卫）。 */
  argumentAdviceGuard?: string[];
  model?: { provider?: string; modelId?: string; modelVersion?: string };
  error?: string;
}

export interface WritingAssistantSession {
  schemaVersion: 1;
  sessionId: string;
  writingId: string;
  messages: WritingAssistantMessage[];
}

export interface WritingAssistantSendInput {
  text: string;
  /** G6：可选按路线 id 或目标类型经同一 lookupArgumentAdvice 守卫取用。 */
  routeId?: string;
  targetType?: string;
  manuscript?: unknown;
}

export interface WritingAssistantSendResult {
  session: WritingAssistantSession;
  message: WritingAssistantMessage;
}

export interface WritingAiStatementPreview {
  title: string;
  paragraphs: string[];
  ledgerDigest: string;
  usedEventIds: string[];
  generatedThroughSeq: number;
  generatedContentHash: string;
}

export interface WritingAiLedgerState {
  stale: boolean;
  editedByAuthor: boolean;
  missingBlocks: boolean;
  newActiveEvents: number;
}

export interface WritingAiLedgerResponse {
  ledger: AiLedgerFile;
  statement: WritingAiLedgerState | null;
}

export interface WritingAiStatementExportResult {
  outputPath: string;
  byteLength: number;
  generated: WritingAiStatementPreview;
}
