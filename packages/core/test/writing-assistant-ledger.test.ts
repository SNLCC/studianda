import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import type {
  AiStatementBinding,
  ManuscriptBlock,
  ManuscriptFile,
  StructureModelSummary
} from '@studianda/shared';
import { Store } from '../src/store.js';
import {
  generateOutlineReply,
  normalizeOutlineProposal,
  sendWritingAssistantMessage
} from '../src/writing/assistant.js';
import {
  activeLedgerDigest,
  appendAiUseEvent,
  buildAiStatement,
  readAiLedger,
  statementState,
  withdrawAiUseEvent
} from '../src/writing/ai-ledger.js';
import { statementContentHash } from '../src/writing/ai-ledger.js';
import { exportAiStatementDocx } from '../src/writing/ai-statement-export.js';
import { lookupArgumentAdvice } from '../src/argument-model/advice.js';

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

function tempStore(): { store: Store; dataDir: string; doc: ManuscriptFile } {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'studianda-writing-ai-'));
  const store = new Store(dataDir);
  cleanups.push(() => {
    store.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  return { store, dataDir, doc: store.createWritingManuscript({ title: 'AI 写作测试' }) };
}

const modelSummary: StructureModelSummary = {
  id: 'model-1',
  typeName: '实证研究型',
  kind: 'type',
  version: 2,
  sampleSize: 6,
  generatedOn: '2026-12-14',
  path: 'structure/models/model-1.md'
};

/** 合成受控簇 + 推荐路线（与 G6 argument-advice 契约共用取用守卫，仅本机测试内存库）。 */
function seedEligibleArgumentRoute(store: Store) {
  const docIds = ['arg-doc-a', 'arg-doc-b', 'arg-doc-c'];
  for (const documentId of docIds) {
    store.saveArgumentRecord({
      documentId,
      title: `合成${documentId}`,
      status: 'candidate',
      questions: [],
      propositions: [],
      materials: [],
      steps: [
        {
          id: 's01',
          anchors: [{ blockId: 'b1', hash: 'h1', page: 1, quote: '这是用于验证论证建议来源分层的合成引文一。' }],
          summary: '先界定问题边界',
          targets: [],
          facets: {
            dialecticalFunction: ['澄清概念或标准'],
            inferenceForm: ['概念分析或定义'],
            materialKind: ['定义'],
            targetKind: ['解释性主张']
          },
          status: 'reviewed'
        },
        {
          id: 's02',
          anchors: [{ blockId: 'b2', hash: 'h2', page: 2, quote: '这是用于验证论证建议来源分层的合成引文二。' }],
          summary: '再给出因果机制',
          targets: [],
          facets: {
            dialecticalFunction: ['给出理由或依据'],
            inferenceForm: ['因果推断'],
            materialKind: ['案例'],
            targetKind: ['解释性主张']
          },
          status: 'reviewed'
        }
      ]
    });
  }
  const c1 = store.createArgumentCluster({
    name: '问题界定',
    definition: '澄清问题边界与概念',
    profile: { criticalQuestions: ['概念边界是否过窄？'] },
    members: docIds.map((documentId) => ({ documentId, stepId: 's01' }))
  });
  const c2 = store.createArgumentCluster({
    name: '机制解释',
    definition: '给出因果机制以解释现象',
    profile: { criticalQuestions: ['机制是否有经验支持？'] },
    members: docIds.map((documentId) => ({ documentId, stepId: 's02' }))
  });
  store.updateArgumentCluster(c1.id, { status: 'reviewed' });
  store.updateArgumentCluster(c2.id, { status: 'reviewed' });
  const route = store.createArgumentRoute({
    name: '界定—机制路线',
    definition: '先界定问题边界，再给出因果机制',
    questionType: '如何解释一个社会现象？',
    targetType: '解释性主张',
    scope: '合成测试范围',
    nodes: [
      { id: 'n1', clusterId: c1.id, label: '界定问题', role: '起点' },
      { id: 'n2', clusterId: c2.id, label: '给出机制', role: '收束' }
    ],
    edges: [{ from: 'n1', to: 'n2', groupType: 'SEQ', label: '随后' }],
    materials: ['作者自备的案例材料'],
    criticalQuestions: ['机制是否有经验支持？'],
    failureModes: ['只给机制没有证据'],
    conditions: ['适用于解释性主张'],
    evidence: { documentIds: docIds, clusterIds: [c1.id, c2.id] }
  });
  const published = store.updateArgumentRoute(route.id, { status: 'reviewed' });
  store.createArgumentRouteEvaluation(published.id, {
    kind: 'holdout',
    decision: 'passed',
    holdoutPapers: 2,
    summary: '合成留出验证通过'
  });
  store.createArgumentRouteEvaluation(published.id, {
    kind: 'adoption',
    decision: 'passed',
    summary: '合成库主采纳'
  });
  store.updateArgumentRoute(published.id, { quality: 'recommended' });
  return { route: store.getArgumentRoute(published.id)!, c1: store.getArgumentCluster(c1.id)!, c2: store.getArgumentCluster(c2.id)! };
}

describe('写作助手提纲建议', () => {
  it('只接受候选清单里的结构模型，模型编造的 id 降为助手推断', () => {
    const proposal = normalizeOutlineProposal(
      {
        title: '建议',
        nodes: [
          {
            title: '引言',
            level: 1,
            purpose: '提出研究问题',
            provenance: [{ kind: 'structureModel', id: 'model-1' }, { kind: 'structureModel', id: 'invented-model' }]
          },
          { title: '讨论', level: 2, provenance: [{ kind: 'userIdea' }, { kind: 'structureReport', id: 'x' }] }
        ]
      },
      [{ summary: modelSummary }]
    )!;
    expect(proposal.nodes).toHaveLength(2);
    expect(proposal.nodes[0]?.provenance).toEqual([
      { kind: 'structureModel', id: 'model-1', label: '实证研究型 · v2', version: 2 },
      { kind: 'agentInferred' }
    ]);
    expect(proposal.nodes[1]?.provenance).toEqual([{ kind: 'userIdea' }, { kind: 'agentInferred' }]);
  });

  it('模型输出 JSON 被解析，提示词提供候选模型；没有模型时声明没有候选', async () => {
    let seenSystem = '';
    let seenUser = '';
    const infer = async (system: string, user: string): Promise<string> => {
      seenSystem = system;
      seenUser = user;
      return JSON.stringify({
        reply: '我参考了实证研究型模型，并加上了你自己的访谈设计。',
        outline: {
          title: '访谈研究提纲',
          nodes: [
            { title: '问题提出', level: 1, provenance: [{ kind: 'structureModel', id: 'model-1' }] },
            { title: '访谈设计', level: 1, provenance: [{ kind: 'userIdea' }] }
          ]
        }
      });
    };
    const { store, doc } = tempStore();
    const result = await generateOutlineReply({
      infer,
      manuscript: doc,
      userText: '我想做访谈研究',
      history: [],
      candidates: [{ summary: modelSummary, content: '模型内容：问题提出 → 研究设计' }]
    });
    expect(seenSystem).toContain('不得编造');
    expect(seenUser).toContain('model-1');
    expect(seenUser).toContain('我想做访谈研究');
    expect(result.reply).toContain('实证研究型');
    expect(result.proposal?.nodes[0]?.provenance[0]).toMatchObject({ kind: 'structureModel', id: 'model-1' });
    expect(result.proposal?.nodes[1]?.provenance).toEqual([{ kind: 'userIdea' }]);
    void store;
  });

  it('旧提纲助手经同一 lookupArgumentAdvice 契约附论证建议，分层 provenance 只接受命中包，编造降级', async () => {
    const { store, dataDir, doc } = tempStore();
    const { route, c1, c2 } = seedEligibleArgumentRoute(store);
    const before = JSON.stringify({
      routes: store.listArgumentRoutes(),
      clusters: store.listArgumentClusters(),
      records: store.listArgumentRecords()
    });
    let seenSystem = '';
    let seenUser = '';
    const infer = async (system: string, user: string): Promise<string> => {
      seenSystem = system;
      seenUser = user;
      return JSON.stringify({
        reply: '建议先澄清问题，再给出机制。',
        outline: {
          title: '机制解释提纲',
          nodes: [
            {
              title: '问题界定',
              level: 1,
              provenance: [
                { kind: 'argumentRoute', routeId: route.id },
                { kind: 'argumentCluster', routeId: route.id, clusterId: c1.id },
                { kind: 'argumentRoute', routeId: 'r-invented' }
              ]
            },
            {
              title: '机制解释',
              level: 1,
              provenance: [
                { kind: 'argumentCluster', clusterId: 'c-invented' },
                { kind: 'argumentCluster', routeId: route.id, clusterId: c2.id }
              ]
            }
          ]
        }
      });
    };
    const result = await sendWritingAssistantMessage({
      store,
      infer,
      writingId: doc.id,
      manuscript: doc,
      text: '我想用问题界定加因果机制来写',
      targetType: '解释性主张'
    });
    const expected = lookupArgumentAdvice(store, { targetType: '解释性主张' });
    expect(expected.matched).toBe(true);
    expect(result.message.argumentAdvice).toEqual(expected);
    expect(result.message.argumentAdvice).toMatchObject({
      matched: true,
      contractVersion: 'argument-advice-v0',
      route: { routeId: route.id, version: route.version, name: '界定—机制路线' }
    });
    expect(seenSystem).toContain('argumentAdvice');
    expect(seenSystem).toContain('argumentRoute');
    expect(seenSystem).toContain('argumentCluster');
    expect(seenSystem).toContain('不是已证成结论');
    expect(seenUser).toContain(route.id);
    expect(seenUser).toContain('"matched":true');
    expect(seenUser).toContain('原文示例');
    expect(seenUser).toContain('批评性问题');

    const nodes = result.message.proposal?.nodes ?? [];
    expect(nodes).toHaveLength(2);
    expect(nodes[0]?.provenance).toEqual([
      {
        kind: 'argumentRoute',
        routeId: route.id,
        version: route.version,
        label: '界定—机制路线',
        sourceLayers: ['library_induction', 'agent_transfer_inference'],
        transferNotice: expect.stringContaining('agent 推断')
      },
      {
        kind: 'argumentCluster',
        routeId: route.id,
        routeVersion: route.version,
        clusterId: c1.id,
        label: '问题界定',
        definition: '澄清问题边界与概念',
        criticalQuestions: ['概念边界是否过窄？'],
        examples: expect.arrayContaining([
          expect.objectContaining({
            documentId: 'arg-doc-a',
            stepId: 's01',
            stepSummary: '先界定问题边界',
            anchorPage: 1,
            anchorQuote: '这是用于验证论证建议来源分层的合成引文一。'
          })
        ]),
        sourceLayers: ['instance_examples', 'library_induction']
      },
      { kind: 'agentInferred' }
    ]);
    expect(nodes[1]?.provenance).toEqual([
      { kind: 'agentInferred' },
      expect.objectContaining({ kind: 'argumentCluster', clusterId: c2.id, routeId: route.id })
    ]);
    expect(result.message.argumentAdviceGuard).toEqual(
      expect.arrayContaining(['advice_route_reference_missing', 'advice_transfer_notice_added'])
    );
    expect(result.message.content).toContain('论证建议核验');
    expect(result.message.content).toContain(route.id);
    expect(result.message.content).toContain('agent 推断');

    // 只读：不写论证库、不自动写 AI 使用账本。
    expect(JSON.stringify({
      routes: store.listArgumentRoutes(),
      clusters: store.listArgumentClusters(),
      records: store.listArgumentRecords()
    })).toBe(before);
    expect(readAiLedger(dataDir, doc.id).events).toEqual([]);
  });

  it('旧提纲助手无匹配时显式 fallback、不接受编造论证 provenance，并拦截库内路线声称', async () => {
    const { store, dataDir, doc } = tempStore();
    let seenUser = '';
    const result = await sendWritingAssistantMessage({
      store,
      writingId: doc.id,
      manuscript: doc,
      text: '给我一个论证建议',
      infer: async (_system, user) => {
        seenUser = user;
        return JSON.stringify({
          reply: '根据本机论证库的路线，可以直接套用。',
          outline: {
            title: '提纲',
            nodes: [{
              title: '引言',
              level: 1,
              provenance: [
                { kind: 'argumentRoute', routeId: 'r-fake' },
                { kind: 'argumentCluster', routeId: 'r-fake', clusterId: 'c-fake' },
                { kind: 'userIdea' }
              ]
            }]
          }
        });
      }
    });
    const expected = lookupArgumentAdvice(store);
    expect(expected).toMatchObject({
      matched: false,
      contractVersion: 'argument-advice-v0',
      fallback: 'generalArgumentation',
      reason: 'no_eligible_route'
    });
    expect(result.message.argumentAdvice).toEqual(expected);
    expect(result.message.argumentAdvice?.matched === false && result.message.argumentAdvice.disclaimer).toContain('不得编造');
    expect(result.message.proposal?.nodes[0]?.provenance).toEqual([{ kind: 'agentInferred' }, { kind: 'userIdea' }]);
    expect(result.message.argumentAdviceGuard).toEqual(['advice_no_match_notice']);
    expect(result.message.content).toContain('论证建议核验');
    expect(result.message.content).toContain('structure.advice 返回未匹配');
    expect(result.message.content).toContain('不是来自本机论证库');
    expect(seenUser).toContain('"matched":false');
    expect(seenUser).toContain('no_eligible_route');
    expect(seenUser).toContain('非库内模型');
    expect(readAiLedger(dataDir, doc.id).events).toEqual([]);
  });

  it('发送消息会持久化作者消息与助手建议；模型失败也留下可重试的错误消息', async () => {
    const { store, dataDir, doc } = tempStore();
    const ok = await sendWritingAssistantMessage({
      store,
      infer: async () =>
        JSON.stringify({
          reply: '先试试这个结构。',
          outline: { title: '提纲', nodes: [{ title: '引言', level: 1, provenance: [{ kind: 'agentInferred' }] }] }
        }),
      writingId: doc.id,
      manuscript: doc,
      text: '我想写一篇实证论文',
      model: { provider: '测试供应商', modelId: 'mock-model' }
    });
    expect(ok.message.content).toBe('先试试这个结构。');
    expect(ok.message.model?.modelId).toBe('mock-model');
    expect(ok.message.proposal?.nodes[0]?.title).toBe('引言');
    expect(ok.session.messages.map((item) => item.role)).toEqual(['user', 'assistant']);
    expect(ok.session.sessionId).toMatch(/.+/);
    // 第二次读取持久化会话。
    const saved = await sendWritingAssistantMessage({
      store,
      infer: async () => {
        throw new Error('模型服务不可用');
      },
      writingId: doc.id,
      manuscript: doc,
      text: '再试一次'
    });
    expect(saved.message.error).toContain('模型服务不可用');
    expect(saved.session.messages).toHaveLength(4);
    expect(saved.session.sessionId).toBe(ok.session.sessionId);
    expect(dataDir).toContain('studianda-writing-ai-');
  });
});

describe('本稿 AI 使用账本与声明', () => {
  it('只汇总本稿 active 采纳事件；撤回后声明变旧并改变版本', () => {
    const { dataDir, doc } = tempStore();
    const first = appendAiUseEvent(dataDir, doc.id, {
      sessionId: 'session-1',
      messageId: 'm-1',
      proposalId: 'p-1',
      stage: 'outline',
      model: { provider: '测试供应商', modelId: 'mock-model', modelVersion: '2026-12' },
      targets: { blockIds: ['block-1'] },
      facts: {
        headingCount: 3,
        sourceModelIds: ['model-1'],
        sourceModelLabels: ['实证研究型 · v2'],
        fromStructureLibrary: true,
        insertMode: 'new'
      }
    }, { appVersion: '0.1.41' });
    const second = appendAiUseEvent(dataDir, doc.id, {
      sessionId: 'session-1',
      stage: 'wording',
      model: { modelId: 'mock-model' },
      targets: { blockIds: ['p-1', 'p-2'] },
      facts: { appliedBlockCount: 2, acceptedChangeCount: 3 }
    });
    expect([first.seq, second.seq]).toEqual([1, 2]);
    const ledger = readAiLedger(dataDir, doc.id);
    const statement1 = buildAiStatement(ledger, '0.1.41');
    const text = statement1.paragraphs.join('\n');
    expect(statement1.title).toBe('AI 使用声明');
    expect(text).toContain('勘读 Studianda（v0.1.41）');
    expect(text).toContain('提纲构思');
    expect(text).toContain('累计插入 3 个标题');
    expect(text).toContain('实证研究型 · v2');
    expect(text).toContain('文字修改');
    expect(text).toContain('mock-model');
    expect(text).not.toContain('未生成正文');
    expect(statement1.usedEventIds).toEqual([first.id, second.id]);
    expect(statement1.generatedThroughSeq).toBe(2);

    const digest = activeLedgerDigest(ledger);
    expect(statement1.ledgerDigest).toBe(digest);
    withdrawAiUseEvent(dataDir, doc.id, second.id);
    const ledger2 = readAiLedger(dataDir, doc.id);
    expect(activeLedgerDigest(ledger2)).not.toBe(digest);
    const statement2 = buildAiStatement(ledger2, '0.1.41');
    expect(statement2.paragraphs.join('\n')).not.toContain('文字修改');
    expect(statement2.usedEventIds).toEqual([first.id]);
  });

  it('作者编辑声明与账本有新采纳都会从状态看出来；声明块丢失被报告', () => {
    const { dataDir, doc } = tempStore();
    appendAiUseEvent(dataDir, doc.id, {
      sessionId: 's',
      stage: 'outline',
      targets: { blockIds: ['h1'] },
      facts: { headingCount: 1, sourceModelIds: [], sourceModelLabels: [], fromStructureLibrary: false, insertMode: 'new' }
    });
    const ledger = readAiLedger(dataDir, doc.id);
    const generated = buildAiStatement(ledger, '0.1.41');
    const blocks: ManuscriptBlock[] = [
      { id: 'h1', type: 'heading', level: 1, content: [{ type: 'text', text: generated.title }] },
      ...generated.paragraphs.map((paragraph, index) => ({
        id: `p${index}`,
        type: 'paragraph' as const,
        content: [{ type: 'text' as const, text: paragraph }]
      }))
    ];
    const binding: AiStatementBinding = {
      blockIds: blocks.map((block) => block.id),
      generatedAt: new Date().toISOString(),
      generatedLedgerDigest: generated.ledgerDigest,
      generatedContentHash: generated.generatedContentHash,
      generatedThroughSeq: generated.generatedThroughSeq
    };
    const withStatement: ManuscriptFile = { ...doc, body: [...doc.body, ...blocks], aiStatement: binding };
    expect(statementState(withStatement, ledger)).toEqual({
      stale: false,
      editedByAuthor: false,
      missingBlocks: false,
      newActiveEvents: 0
    });
    const edited = JSON.parse(JSON.stringify(withStatement)) as ManuscriptFile;
    const firstParagraphId = binding.blockIds[1]!;
    const paragraph = edited.body.find((block) => block.id === firstParagraphId);
    if (paragraph?.type === 'paragraph') paragraph.content = [{ type: 'text', text: '作者自己改写的声明' }];
    expect(statementState(edited, ledger)?.editedByAuthor).toBe(true);

    appendAiUseEvent(dataDir, doc.id, {
      sessionId: 's2',
      stage: 'check',
      targets: { blockIds: [] },
      facts: {}
    });
    const ledgerNew = readAiLedger(dataDir, doc.id);
    const state = statementState(withStatement, ledgerNew)!;
    expect(state.stale).toBe(true);
    expect(state.newActiveEvents).toBe(1);

    const missing: ManuscriptFile = { ...withStatement, body: withStatement.body.filter((block) => block.id !== 'p0') };
    expect(statementState(missing, ledger)?.missingBlocks).toBe(true);
    expect(statementContentHash('AI 使用声明', generated.paragraphs)).toBe(generated.generatedContentHash);
  });

  it('没有采纳记录时生成的声明不会编造用途，只提示作者自行补充', () => {
    const { dataDir, doc } = tempStore();
    const generated = buildAiStatement(readAiLedger(dataDir, doc.id));
    const text = generated.paragraphs.join('\n');
    expect(text).toContain('没有记录到已采纳的 AI 辅助');
    expect(text).not.toContain('提纲构思');
    expect(text).not.toContain('文字修改');
  });

  it('论证建议展示事件计入账本并在预览/导出声明中区分命中与未匹配口径；撤回后移除', () => {
    const { dataDir, doc } = tempStore();
    const event = appendAiUseEvent(dataDir, doc.id, {
      sessionId: 'session-advice',
      messageId: 'message-advice',
      stage: 'argumentAdvice',
      model: { provider: 'mimo-plan', modelId: 'mimo-v2.6-flash' },
      targets: {},
      facts: {
        contractVersion: 'argument-advice-v0',
        surface: 'writing_qa_panel',
        usage: 'displayed_in_writing_assistant',
        adviceCount: 2,
        matchedCount: 1,
        unmatchedCount: 1,
        routeIds: ['r-advice'],
        routeVersions: ['2'],
        routeRefs: ['r-advice@v2'],
        fallbacks: ['generalArgumentation'],
        reasons: ['no_eligible_route'],
        sourceLayers: ['instance_examples', 'library_induction', 'agent_transfer_inference'],
        disclosureCodes: ['agent_inference', 'not_proven_conclusion', 'non_library_model', 'no_fabrication'],
        guardCodes: []
      }
    }, { appVersion: '0.1.58' });
    expect(event.stage).toBe('argumentAdvice');
    const ledger = readAiLedger(dataDir, doc.id);
    const generated = buildAiStatement(ledger, '0.1.58');
    const text = generated.paragraphs.join('\n');
    expect(text).toContain('论证建议：AI 助手在本稿写作助手对话中通过论证建议卡展示 1 条库内路线建议（r-advice@v2）');
    expect(text).toContain('原文示例来自库内实例');
    expect(text).toContain('路线与簇为库内归纳');
    expect(text).toContain('套用到本稿话题属于 agent 迁移推断');
    expect(text).toContain('不是已证成结论');
    expect(text).toContain('另有 1 次查询未找到符合门槛的库内路线');
    expect(text).toContain('非库内模型');
    expect(text).toContain('未引用或编造库内路线');
    expect(text).toContain('mimo-v2.6-flash');
    expect(generated.usedEventIds).toEqual([event.id]);

    // 预览与导出均复用 buildAiStatement：独立 DOCX 必须体现新类别。
    const exported = exportAiStatementDocx(dataDir, doc.id, doc.meta.title, '0.1.58');
    const zip = unzipSync(new Uint8Array(readFileSync(exported.outputPath)));
    const documentXml = strFromU8(zip['word/document.xml']!);
    expect(documentXml).toContain('论证建议');
    expect(documentXml).toContain('r-advice@v2');
    expect(documentXml).toContain('非库内模型');
    expect(exported.generated.paragraphs).toEqual(generated.paragraphs);

    withdrawAiUseEvent(dataDir, doc.id, event.id);
    const after = buildAiStatement(readAiLedger(dataDir, doc.id), '0.1.58');
    expect(after.paragraphs.join('\n')).not.toContain('论证建议：AI 助手');
    expect(after.usedEventIds).toEqual([]);
  });
});
