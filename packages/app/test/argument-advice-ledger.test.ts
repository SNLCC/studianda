import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '@studianda/api-client';
import type { ArgumentAdviceLookup } from '@studianda/shared';
import {
  buildArgumentAdviceLedgerFacts,
  recordArgumentAdviceAiUse
} from '../src/argument-advice-ledger.js';

const matched: ArgumentAdviceLookup = {
  matched: true,
  contractVersion: 'argument-advice-v0',
  transferNotice: '套用属于 agent 推断，不是已证成结论。',
  route: {
    routeId: 'r-ledger',
    version: 3,
    name: '界定—机制路线',
    definition: '先界定问题再给机制',
    questionType: '如何解释？',
    targetType: '解释性主张',
    scope: '合成范围',
    nodes: [{ id: 'n1', label: '界定问题', clusterId: 'c1', clusterName: '问题界定' }],
    edges: [],
    materials: ['敏感材料正文不应写入账本'],
    criticalQuestions: [],
    failureModes: [],
    conditions: [],
    clusters: [
      {
        clusterId: 'c1',
        name: '问题界定',
        definition: '界定边界',
        criticalQuestions: ['概念是否过窄？'],
        examples: [
          {
            documentId: 'doc-a',
            paperTitle: '合成甲',
            stepId: 's01',
            stepSummary: '先界定问题',
            anchorPage: 2,
            anchorQuote: '敏感原文引文不应写入账本。'
          }
        ]
      }
    ],
    evidenceDocumentCount: 3,
    provenance: {
      source: 'argument_route_library',
      routeId: 'r-ledger',
      routeVersion: 3,
      clusterIds: ['c1'],
      instanceDocumentIds: ['doc-a']
    }
  }
};

const noMatch: ArgumentAdviceLookup = {
  matched: false,
  contractVersion: 'argument-advice-v0',
  fallback: 'generalArgumentation',
  reason: 'no_eligible_route',
  disclaimer: '没有合格路线，退回一般论证常识并标明非库内模型，不得编造。'
};

describe('论证建议 AI 使用账本事实（G6）', () => {
  it('命中记录 routeId/version 与分层声明，不保存原文示例/材料正文', () => {
    const facts = buildArgumentAdviceLedgerFacts([matched], ['advice_transfer_notice_added']);
    expect(facts).toMatchObject({
      contractVersion: 'argument-advice-v0',
      surface: 'writing_qa_panel',
      usage: 'displayed_in_writing_assistant',
      adviceCount: 1,
      matchedCount: 1,
      unmatchedCount: 0,
      routeIds: ['r-ledger'],
      routeVersions: ['3'],
      routeRefs: ['r-ledger@v3'],
      sourceLayers: ['instance_examples', 'library_induction', 'agent_transfer_inference'],
      disclosureCodes: ['agent_inference', 'not_proven_conclusion'],
      guardCodes: ['advice_transfer_notice_added']
    });
    const raw = JSON.stringify(facts);
    expect(raw).not.toContain('敏感原文引文');
    expect(raw).not.toContain('敏感材料正文');
    expect(raw).not.toContain('先界定问题再给机制');
  });

  it('同轮命中+未匹配分别计数并保留 non_library_model/no_fabrication fallback 口径', () => {
    const facts = buildArgumentAdviceLedgerFacts([matched, noMatch]);
    expect(facts).toMatchObject({
      adviceCount: 2,
      matchedCount: 1,
      unmatchedCount: 1,
      routeRefs: ['r-ledger@v3'],
      fallbacks: ['generalArgumentation'],
      reasons: ['no_eligible_route']
    });
    expect(facts.disclosureCodes).toEqual(
      expect.arrayContaining(['agent_inference', 'not_proven_conclusion', 'non_library_model', 'no_fabrication', 'general_argumentation_fallback'])
    );
    expect(facts.sourceLayers).not.toContain('instance_examples_from_unmatched');
  });

  it('无稿件目标/接口或空建议不写入；有目标时按当前稿件调用 appendWritingAiEvent', async () => {
    const appendWritingAiEvent = vi.fn(async () => ({
      event: { id: 'e1', seq: 1, status: 'active' },
      ledger: { schemaVersion: 1, manuscriptId: 'w-target', nextSeq: 2, events: [] },
      statement: null
    }));
    const api = { appendWritingAiEvent } as unknown as ApiClient;
    expect(await recordArgumentAdviceAiUse(api, null, { sessionId: 's1', messageId: 'm1', advice: [matched] })).toBe(false);
    expect(await recordArgumentAdviceAiUse(api, { writingId: 'w-target' }, { sessionId: 's1', messageId: 'm1', advice: [] })).toBe(false);
    expect(appendWritingAiEvent).not.toHaveBeenCalled();

    expect(await recordArgumentAdviceAiUse(api, { writingId: 'w-target' }, {
      sessionId: 's1',
      messageId: 'm1',
      advice: [matched, noMatch],
      guardCodes: ['advice_no_match_notice']
    })).toBe(true);
    expect(appendWritingAiEvent).toHaveBeenCalledTimes(1);
    expect(appendWritingAiEvent).toHaveBeenCalledWith('w-target', expect.objectContaining({
      sessionId: 's1',
      messageId: 'm1',
      stage: 'argumentAdvice',
      targets: {},
      facts: expect.objectContaining({
        matchedCount: 1,
        unmatchedCount: 1,
        routeRefs: ['r-ledger@v3'],
        guardCodes: ['advice_no_match_notice']
      })
    }));
  });
});
