// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { ArgumentAdviceLookup, ArgumentAdviceRoutePacket } from '@studianda/shared';
import {
  extractArgumentAdviceLookups,
  guardArgumentAdviceReply
} from '../src/argument-advice-ui.js';
import { ArgumentAdviceCards } from '../src/ArgumentAdviceCards.js';
import { messageFromCoreRow, messageToCoreRow } from '../src/QaChatPanel.js';

afterEach(() => cleanup());

const packet: ArgumentAdviceRoutePacket = {
  routeId: 'r-advice',
  version: 2,
  name: '界定—解释路线',
  definition: '先界定问题边界，再给出因果机制',
  questionType: '如何解释一个社会现象？',
  targetType: '解释性主张',
  scope: '合成测试范围',
  nodes: [
    { id: 'n1', label: '界定问题', role: '起点', clusterId: 'c1', clusterName: '问题界定' },
    { id: 'n2', label: '给出机制', role: '中段', clusterId: 'c2', clusterName: '机制解释' }
  ],
  edges: [{ from: 'n1', to: 'n2', label: '随后', groupType: 'SEQ' }],
  materials: ['可核对的案例材料', '竞争解释的版本'],
  criticalQuestions: ['机制是否有经验支持？'],
  failureModes: ['只给机制没有证据'],
  conditions: ['适用于解释性主张'],
  clusters: [
    {
      clusterId: 'c1',
      name: '问题界定',
      definition: '澄清问题边界与概念',
      criticalQuestions: ['概念边界是否过窄？', '是否偷换了提问？'],
      examples: [
        {
          documentId: 'doc-a',
          paperTitle: '合成甲',
          stepId: 's01',
          stepSummary: '先界定核心问题',
          anchorPage: 2,
          anchorQuote: '这是一条用于测试的合成原文示例引文。'
        }
      ]
    }
  ],
  evidenceDocumentCount: 3,
  provenance: {
    source: 'argument_route_library',
    routeId: 'r-advice',
    routeVersion: 2,
    clusterIds: ['c1', 'c2'],
    instanceDocumentIds: ['doc-a']
  }
};
const matched: Extract<ArgumentAdviceLookup, { matched: true }> = {
  matched: true,
  contractVersion: 'argument-advice-v0',
  route: packet,
  transferNotice: '库内路线是归纳性建议，套用到用户话题属于 agent 推断，不是已证成结论。'
};
const noMatch: ArgumentAdviceLookup = {
  matched: false,
  contractVersion: 'argument-advice-v0',
  fallback: 'generalArgumentation',
  reason: 'no_eligible_route',
  disclaimer: '本机论证库中没有合格路线；必须明说没有库内匹配，退回一般论证常识，不得编造路线、出处或材料。'
};

describe('论证建议提取与终答守卫（G6）', () => {
  it('从 MCP 文本包装/嵌套 rawOutput 中提取契约对象并去重', () => {
    const wrapped = {
      isError: false,
      content: [{ type: 'text', text: JSON.stringify({ ok: true, data: matched }) }]
    };
    const fromContent = extractArgumentAdviceLookups({ result: wrapped });
    expect(fromContent).toHaveLength(1);
    expect(fromContent[0]).toMatchObject({ matched: true });
    const fromRaw = extractArgumentAdviceLookups({ rawOutput: JSON.stringify({ result: matched }) });
    expect(fromRaw).toHaveLength(1);
    const combined = extractArgumentAdviceLookups({ result: wrapped, rawOutput: JSON.stringify(noMatch) });
    expect(combined).toHaveLength(2);
    expect(combined.map((item) => item.matched)).toEqual([true, false]);
    expect(extractArgumentAdviceLookups({ result: { ok: true, data: { foo: 'bar' } } })).toEqual([]);
  });

  it('命中但回答没标路线/迁移推断：追加确定性的核验提示；已标注的不改正文', () => {
    const missing = guardArgumentAdviceReply('建议先把核心概念讲清楚，再讨论因果机制。', [matched]);
    expect(missing.codes).toEqual(expect.arrayContaining(['advice_route_reference_missing', 'advice_transfer_notice_added']));
    expect(missing.text).toContain('论证建议核验');
    expect(missing.text).toContain('界定—解释路线');
    expect(missing.text).toContain('agent 推断');
    expect(missing.text).toContain('不是库内已证成的结论');

    const good = '按库内路线「界定—解释路线」（r-advice · v2）：先界定问题再给机制。套用属于 agent 推断，不是已证成结论。';
    const guarded = guardArgumentAdviceReply(good, [matched]);
    expect(guarded.codes).toEqual([]);
    expect(guarded.text).toBe(good);
  });

  it('未匹配时若回答没明说未匹配则追加提示；未调用工具却声称库内有路线也追加未核实提示', () => {
    const missing = guardArgumentAdviceReply('本机论证库推荐你直接走这条路线：先定义，再举例。', [noMatch]);
    expect(missing.codes).toEqual(['advice_no_match_notice']);
    expect(missing.text).toContain('未匹配');
    expect(missing.text).toContain('非库内模型');
    expect(missing.text).toContain('不是来自本机论证库');

    const disclosed = '本机论证库没有符合门槛的路线，下面只能按一般论证常识给建议（非库内模型）。';
    expect(guardArgumentAdviceReply(disclosed, [noMatch])).toEqual({ text: disclosed, codes: [] });

    const claim = guardArgumentAdviceReply('根据本机论证库的路线，你应该先界定问题，再给出机制。', []);
    expect(claim.codes).toEqual(['advice_unverified_library_claim']);
    expect(claim.text).toContain('没有收到可核验的 structure.advice 结果');

    const ordinary = guardArgumentAdviceReply('可以从概念界定和因果机制两方面检查你的论证。', []);
    expect(ordinary.codes).toEqual([]);
    expect(ordinary.text).toBe('可以从概念界定和因果机制两方面检查你的论证。');
  });

  it('消息转 Core 行与回转会保留论证建议卡和守卫代码', () => {
    const message = {
      id: 'm-advice',
      role: 'assistant' as const,
      text: '正文',
      created: '2026-12-18T00:00:00.000Z',
      argumentAdvice: [matched, noMatch],
      argumentAdviceGuard: ['advice_transfer_notice_added']
    };
    const row = messageToCoreRow(message);
    const restored = messageFromCoreRow({ ...row, created: row.created ?? '', meta: row.meta ?? null });
    expect(restored.argumentAdvice).toEqual([matched, noMatch]);
    expect(restored.argumentAdviceGuard).toEqual(['advice_transfer_notice_added']);
  });

  it('守卫覆盖更多自然表述，并忽略历史 meta 中的损坏/伪造 advice 对象', () => {
    // 未匹配的多种明说方式不触发补丁
    for (const disclosed of [
      '本机论证库暂无可推荐路线，下面退回一般论证常识。',
      '未找到符合条件的库内路线，以下是通用建议（非库内模型）。',
      '本机论证库当前没有可用的论证路线。',
      'structure.advice 返回 matched:false；本机论证库没有合格匹配（reason: no_eligible_route），以下退回一般论证常识。',
      '工具返回 matched:false / noeligible；未找到符合要求的路线，只能按一般论证常识处理。'
    ]) {
      expect(guardArgumentAdviceReply(disclosed, [noMatch]).codes).toEqual([]);
    }
    // 没有 advice 工具结果时的多种“库内有路线”声称
    for (const claim of [
      '本机论证库推荐你直接走这条路线：先定义再解释。',
      '根据本机论证库的路线，你应该先说明概念边界。',
      '本机论证库已有可推荐的论证路线，按它来写即可。'
    ]) {
      expect(guardArgumentAdviceReply(claim, []).codes).toEqual(['advice_unverified_library_claim']);
    }
    // 否定式陈述（库内没有）不算虚假声称
    expect(guardArgumentAdviceReply('本机论证库当前没有符合门槛的路线，建议按一般论证常识处理。', []).codes).toEqual([]);
    // 命中包：使用“我的迁移推断”等表述也视为已标注
    const good = '按库内路线「界定—解释路线」v2：以下是我的迁移推断，先界定你的概念，再给机制。';
    expect(guardArgumentAdviceReply(good, [matched]).codes).toEqual([]);

    const corrupted = messageFromCoreRow({
      id: 'm-bad',
      role: 'assistant',
      text: '正文',
      created: '2026-12-18T00:00:00.000Z',
      meta: {
        argumentAdvice: [
          { matched: true, route: { routeId: 'fake' } },
          { contractVersion: 'argument-advice-v0', matched: false, fallback: 'bad' },
          noMatch,
          matched
        ],
        argumentAdviceGuard: ['ok-code', 42, null]
      }
    });
    expect(corrupted.argumentAdvice).toEqual([noMatch, matched]);
    expect(corrupted.argumentAdviceGuard).toEqual(['ok-code']);
  });
});

describe('ArgumentAdviceCards 渲染', () => {
  it('命中卡显示三层来源徽标、状态/登记徽标、节点、材料、批评性问题与原文示例', () => {
    render(<ArgumentAdviceCards lookups={[matched, matched]} />);
    expect(screen.getAllByLabelText('论证建议卡（库内匹配）')).toHaveLength(1);
    expect(screen.getByText('界定—解释路线')).toBeTruthy();
    expect(screen.getByText(/r-advice · v2/)).toBeTruthy();
    expect(screen.getByText('已发布')).toBeTruthy();
    expect(screen.getByText('可推荐')).toBeTruthy();
    expect(screen.getByText('验证/采纳为库主登记')).toBeTruthy();
    expect(screen.getByText('原文示例（实例）')).toBeTruthy();
    expect(screen.getByText('库内归纳（路线/簇）')).toBeTruthy();
    expect(screen.getByText('套用到你的话题 = agent 推断')).toBeTruthy();
    expect(screen.getByText(/套用到用户话题属于 agent 推断/)).toBeTruthy();
    expect(screen.getByText('作者需自备的材料：')).toBeTruthy();
    expect(screen.getByText('可核对的案例材料')).toBeTruthy();
    expect(screen.getByText('机制是否有经验支持？')).toBeTruthy();
    expect(screen.getByText('概念边界是否过窄？')).toBeTruthy();
    expect(screen.getByText('这是一条用于测试的合成原文示例引文。')).toBeTruthy();
    expect(screen.getByText(/合成甲 · s01 · p2/)).toBeTruthy();
    expect(screen.getByText(/库内路线经人工审阅与库主登记验证，但不等于已证成/)).toBeTruthy();
  });

  it('未匹配卡明说没有合格路线、退回非库内常识、不得编造', () => {
    render(<ArgumentAdviceCards lookups={[noMatch]} />);
    expect(screen.getByLabelText('论证建议卡（未匹配）')).toBeTruthy();
    expect(screen.getByText('论证建议卡 · 未匹配')).toBeTruthy();
    expect(screen.getByText(/本机论证库当前没有同时满足/)).toBeTruthy();
    expect(screen.getByText(/不得把一般常识说成库内路线，不得编造路线、簇、实例或引文/)).toBeTruthy();
    expect(screen.queryByLabelText('论证建议卡（库内匹配）')).toBeNull();
  });

  it('无建议对象时不渲染任何卡片', () => {
    const { container } = render(<ArgumentAdviceCards lookups={[]} />);
    expect(container.firstChild).toBeNull();
  });
});
