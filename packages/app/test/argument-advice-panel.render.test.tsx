// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { render } from '@testing-library/react';
import type { RuntimeAdapter } from '@studianda/host';
import type { ApiClient } from '@studianda/api-client';
import { QaChatPanel } from '../src/QaChatPanel.js';
import { dismissAgentSetup, saveRuntimePreference } from '../src/agent-access/labels.js';

beforeEach(() => {
  try {
    window.localStorage.clear();
  } catch {
    /* ignore */
  }
  saveRuntimePreference('pi');
  dismissAgentSetup();
});
afterEach(cleanup);

const advicePacket = {
  matched: true as const,
  contractVersion: 'argument-advice-v0' as const,
  transferNotice: '库内路线是归纳性建议；套用到用户话题属于 agent 推断，不是已证成结论。',
  route: {
    routeId: 'r-advice',
    version: 2,
    name: '界定—机制路线',
    definition: '先澄清问题边界，再给出因果机制',
    questionType: '如何解释一个现象？',
    targetType: '解释性主张',
    scope: '合成范围',
    nodes: [{ id: 'n1', label: '界定问题', clusterId: 'c1', clusterName: '问题界定' }],
    edges: [],
    materials: ['需自备的案例材料'],
    criticalQuestions: ['机制是否有经验支持？'],
    failureModes: [],
    conditions: [],
    clusters: [
      {
        clusterId: 'c1',
        name: '问题界定',
        definition: '澄清边界',
        criticalQuestions: ['概念是否过窄？'],
        examples: [{ documentId: 'doc-a', stepId: 's01', stepSummary: '先界定核心问题', anchorQuote: '这是一条合成的原文示例引文。' }]
      }
    ],
    evidenceDocumentCount: 3,
    provenance: {
      source: 'argument_route_library' as const,
      routeId: 'r-advice',
      routeVersion: 2,
      clusterIds: ['c1'],
      instanceDocumentIds: ['doc-a']
    }
  }
};

function makeAdapter(promptResult: Promise<{ ok: boolean; text?: string }>) {
  let piListener: ((event: unknown) => void) | null = null;
  const adapter = {
    getModelCatalog: vi.fn(async () => ({ ok: true, catalog: { providers: [], profiles: [], bindings: {} } })),
    getPiStatus: vi.fn(async () => ({ ok: true, info: { version: '0.0.0-test' } })),
    getAgentConnectionState: vi.fn(async () => null),
    connectPi: vi.fn(async () => ({ ok: true, message: '已连接', sessionId: 'sess-advice-1' })),
    promptPi: vi.fn(async () => promptResult),
    onPiUpdate: vi.fn((listener: (event: unknown) => void) => {
      piListener = listener;
      return () => {
        piListener = null;
      };
    }),
    cancelPi: vi.fn(async () => ({ ok: true, message: '' })),
    disconnectPi: vi.fn(async () => ({ ok: true, message: '' })),
    generateSessionTitle: vi.fn(async () => ({ ok: true, title: '测试会话' }))
  } as unknown as RuntimeAdapter;
  return { adapter, emit: (event: unknown) => piListener?.(event) };
}

function makeQaApi() {
  const appendWritingAiEvent = vi.fn(async () => ({
    event: { id: 'event-advice', seq: 1, status: 'active' },
    ledger: { schemaVersion: 1, manuscriptId: 'writing-target', nextSeq: 2, events: [] },
    statement: null
  }));
  const api = {
    getWebSearchConfig: vi.fn(async () => ({ enabled: false, has_key: false })),
    getChatHistory: vi.fn(async () => ({ messages: [] })),
    appendChatHistory: vi.fn(async () => ({ ok: true })),
    setAgentTurnContext: vi.fn(async () => ({ ok: true })),
    appendWritingAiEvent
  };
  return { api: api as unknown as ApiClient, appendWritingAiEvent };
}

describe('QaChatPanel 论证建议卡与终答守卫集成', () => {
  it('structure.advice 工具结果被提取为建议卡；命中文本缺迁移/出处时由守卫补齐并显示卡片', async () => {
    let resolvePrompt: (value: { ok: boolean; text: string }) => void = () => undefined;
    const pending = new Promise<{ ok: boolean; text: string }>((resolve) => {
      resolvePrompt = resolve;
    });
    const { adapter, emit } = makeAdapter(pending);
    render(<QaChatPanel adapter={adapter} context={null} />);
    await waitFor(() => expect(adapter.connectPi).toHaveBeenCalled());
    await screen.findByRole('button', { name: '发送' });
    const textarea = document.querySelector('.kr-qa__input') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: '这个论点应该怎么论证？' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(adapter.promptPi).toHaveBeenCalled());
    // 模拟 PI 的 structure.advice 工具结果（bridge MCP 文本包装）
    emit({
      type: 'tool_execution_end',
      toolCallId: 'call-advice',
      toolName: 'structure',
      result: {
        isError: false,
        content: [{ type: 'text', text: JSON.stringify({ ok: true, data: advicePacket }) }]
      }
    });
    resolvePrompt({ ok: true, text: '建议先澄清核心概念，再给出因果机制。' });
    const card = await screen.findByLabelText('论证建议卡（库内匹配）');
    expect(card.textContent).toContain('界定—机制路线');
    expect(card.textContent).toContain('原文示例（实例）');
    expect(card.textContent).toContain('库内归纳（路线/簇）');
    expect(card.textContent).toContain('套用到你的话题 = agent 推断');
    expect(card.textContent).toContain('这是一条合成的原文示例引文。');
    expect(card.textContent).toContain('需自备的案例材料');
    expect(card.textContent).toContain('机制是否有经验支持？');
    // 模型原文没写出处/迁移边界：确定性守卫已补在消息正文中
    expect(await screen.findByText(/论证建议核验：已按结构守卫补充边界提示/)).toBeTruthy();
    expect(document.body.textContent).toContain('套用到你的具体话题属于 agent 推断');
    expect(document.body.textContent).toContain('界定—机制路线');
  });

  it('structure.advice 未匹配时展示未匹配卡；回答未明说时守卫追加未匹配提示', async () => {
    let resolvePrompt: (value: { ok: boolean; text: string }) => void = () => undefined;
    const pending = new Promise<{ ok: boolean; text: string }>((resolve) => {
      resolvePrompt = resolve;
    });
    const { adapter, emit } = makeAdapter(pending);
    render(<QaChatPanel adapter={adapter} context={null} />);
    await waitFor(() => expect(adapter.connectPi).toHaveBeenCalled());
    await screen.findByRole('button', { name: '发送' });
    const textarea = document.querySelector('.kr-qa__input') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: '帮我从论证库找一条路线' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(adapter.promptPi).toHaveBeenCalled());
    emit({
      type: 'tool_execution_end',
      toolCallId: 'call-advice-none',
      toolName: 'structure',
      result: {
        isError: false,
        content: [{
          type: 'text',
          text: JSON.stringify({
            ok: true,
            data: {
              matched: false,
              contractVersion: 'argument-advice-v0',
              fallback: 'generalArgumentation',
              reason: 'no_eligible_route',
              disclaimer: '本机论证库中没有合格路线；必须明说没有库内匹配，不得编造路线、出处或材料。'
            }
          })
        }]
      }
    });
    resolvePrompt({ ok: true, text: '本机论证库里有这样的路线，你可以先界定概念。' });
    const card = await screen.findByLabelText('论证建议卡（未匹配）');
    expect(card.textContent).toContain('本机论证库当前没有同时满足');
    expect(card.textContent).toContain('不得编造路线、簇、实例或引文');
    expect(await screen.findByText(/已按结构守卫补充边界提示/)).toBeTruthy();
    expect(document.body.textContent).toContain('不是来自本机论证库');
  });

  it('写作上下文展示命中建议卡时按当前稿件写入 AI 账本一次（重复工具结果去重）并通知刷新', async () => {
    let resolvePrompt: (value: { ok: boolean; text: string }) => void = () => undefined;
    const pending = new Promise<{ ok: boolean; text: string }>((resolve) => {
      resolvePrompt = resolve;
    });
    const { adapter, emit } = makeAdapter(pending);
    const { api, appendWritingAiEvent } = makeQaApi();
    const onAiUseEventRecorded = vi.fn();
    const getAiUseTarget = vi.fn(() => ({ writingId: 'writing-target' }));
    render(
      <QaChatPanel
        adapter={adapter}
        api={api}
        context={null}
        getAiUseTarget={getAiUseTarget}
        onAiUseEventRecorded={onAiUseEventRecorded}
      />
    );
    await waitFor(() => expect(adapter.connectPi).toHaveBeenCalled());
    await screen.findByRole('button', { name: '发送' });
    const textarea = document.querySelector('.kr-qa__input') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: '按论证路线给我建议' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(adapter.promptPi).toHaveBeenCalled());
    const toolEvent = {
      type: 'tool_execution_end',
      toolCallId: 'call-ledger-advice',
      toolName: 'structure',
      result: {
        isError: false,
        content: [{ type: 'text', text: JSON.stringify({ ok: true, data: advicePacket }) }]
      }
    };
    emit(toolEvent);
    emit(toolEvent);
    resolvePrompt({ ok: true, text: '建议先澄清核心概念，再给出因果机制。' });
    const card = await screen.findByLabelText('论证建议卡（库内匹配）');
    expect(card.textContent).toContain('界定—机制路线');
    await waitFor(() => expect(appendWritingAiEvent).toHaveBeenCalledTimes(1));
    expect(getAiUseTarget).toHaveBeenCalled();
    expect(appendWritingAiEvent).toHaveBeenCalledWith('writing-target', expect.objectContaining({
      sessionId: 'sess-advice-1',
      messageId: expect.stringMatching(/^m-/),
      stage: 'argumentAdvice',
      targets: {},
      facts: expect.objectContaining({
        contractVersion: 'argument-advice-v0',
        surface: 'writing_qa_panel',
        usage: 'displayed_in_writing_assistant',
        adviceCount: 1,
        matchedCount: 1,
        unmatchedCount: 0,
        routeIds: ['r-advice'],
        routeVersions: ['2'],
        routeRefs: ['r-advice@v2'],
        sourceLayers: ['instance_examples', 'library_induction', 'agent_transfer_inference'],
        disclosureCodes: ['agent_inference', 'not_proven_conclusion'],
        guardCodes: expect.arrayContaining(['advice_route_reference_missing', 'advice_transfer_notice_added'])
      })
    }));
    await waitFor(() => expect(onAiUseEventRecorded).toHaveBeenCalledWith('writing-target'));
  });

  it('未匹配卡也按当前稿件记账并保留非库内模型/不得编造口径；无稿件目标时不记', async () => {
    let resolvePrompt: (value: { ok: boolean; text: string }) => void = () => undefined;
    const pending = new Promise<{ ok: boolean; text: string }>((resolve) => {
      resolvePrompt = resolve;
    });
    const { adapter, emit } = makeAdapter(pending);
    const { api, appendWritingAiEvent } = makeQaApi();
    render(<QaChatPanel adapter={adapter} api={api} context={null} getAiUseTarget={() => ({ writingId: 'writing-target' })} />);
    await waitFor(() => expect(adapter.connectPi).toHaveBeenCalled());
    await screen.findByRole('button', { name: '发送' });
    const textarea = document.querySelector('.kr-qa__input') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: '找一个合格路线' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(adapter.promptPi).toHaveBeenCalled());
    emit({
      type: 'tool_execution_end',
      toolCallId: 'call-ledger-none',
      toolName: 'structure',
      result: {
        isError: false,
        content: [{
          type: 'text',
          text: JSON.stringify({
            ok: true,
            data: {
              matched: false,
              contractVersion: 'argument-advice-v0',
              fallback: 'generalArgumentation',
              reason: 'no_eligible_route',
              disclaimer: '本机论证库中没有合格路线；必须明说没有库内匹配，不得编造路线、出处或材料。'
            }
          })
        }]
      }
    });
    resolvePrompt({ ok: true, text: '根据本机论证库的路线，可以先界定概念。' });
    expect(await screen.findByLabelText('论证建议卡（未匹配）')).toBeTruthy();
    await waitFor(() => expect(appendWritingAiEvent).toHaveBeenCalledTimes(1));
    expect(appendWritingAiEvent).toHaveBeenCalledWith('writing-target', expect.objectContaining({
      stage: 'argumentAdvice',
      facts: expect.objectContaining({
        adviceCount: 1,
        matchedCount: 0,
        unmatchedCount: 1,
        routeRefs: [],
        fallbacks: ['generalArgumentation'],
        reasons: ['no_eligible_route'],
        sourceLayers: [],
        disclosureCodes: ['non_library_model', 'no_fabrication', 'general_argumentation_fallback'],
        guardCodes: ['advice_no_match_notice']
      })
    }));

    cleanup();
    appendWritingAiEvent.mockClear();
    let resolveSecond: (value: { ok: boolean; text: string }) => void = () => undefined;
    const pendingSecond = new Promise<{ ok: boolean; text: string }>((resolve) => {
      resolveSecond = resolve;
    });
    const second = makeAdapter(pendingSecond);
    render(<QaChatPanel adapter={second.adapter} api={api} context={null} getAiUseTarget={() => null} />);
    await waitFor(() => expect(second.adapter.connectPi).toHaveBeenCalled());
    await screen.findByRole('button', { name: '发送' });
    const input2 = document.querySelector('.kr-qa__input') as HTMLTextAreaElement;
    fireEvent.change(input2, { target: { value: '研究助手无稿件目标' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(second.adapter.promptPi).toHaveBeenCalled());
    second.emit({
      type: 'tool_execution_end',
      toolCallId: 'call-no-target',
      toolName: 'structure',
      result: {
        isError: false,
        content: [{ type: 'text', text: JSON.stringify({ ok: true, data: advicePacket }) }]
      }
    });
    resolveSecond({ ok: true, text: '建议先澄清概念。' });
    expect(await screen.findByLabelText('论证建议卡（库内匹配）')).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(appendWritingAiEvent).not.toHaveBeenCalled();
  });
});
