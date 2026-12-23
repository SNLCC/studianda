/**
 * E2E 专用假 PI 运行时。只在 STUDIANDA_E2E=1 的构建中才会被打包；
 * 且只有隔离 profile 的 localStorage['studianda.e2e.fakePi'] === '1' 时，由 main.tsx 动态导入并安装。
 * 目的：在真实 Electron 界面里确定性地触发 QaChatPanel 的 structure.advice 工具事件，
 * 验证论证建议卡、终答守卫、会话持久化；不连接网络、不调用真实模型、不读写资料库。
 * 默认正常运行时不会启用（flag 只能由测试脚本在隔离 profile 的 localStorage 中设置）。
 */

type Listener = (event: unknown) => void;

const MATCHED_LOOKUP = {
  matched: true,
  contractVersion: 'argument-advice-v0',
  transferNotice: '库内路线是归纳性建议，不是已证成结论；套用到用户话题属于 agent 推断，须标明迁移。',
  route: {
    routeId: 'r-e2e-advice',
    version: 2,
    name: 'E2E 界定—机制路线',
    definition: '先澄清问题边界，再给出因果机制',
    questionType: '如何解释一个社会现象？',
    targetType: '解释性主张',
    scope: 'E2E 合成测试范围',
    nodes: [
      { id: 'n1', label: '界定问题', role: '起点', clusterId: 'c-e2e-1', clusterName: 'E2E 问题界定' },
      { id: 'n2', label: '给出机制', role: '中段', clusterId: 'c-e2e-2', clusterName: 'E2E 原因解释' }
    ],
    edges: [{ from: 'n1', to: 'n2', label: '随后', groupType: 'SEQ' }],
    materials: ['E2E 需作者自备的案例材料', 'E2E 竞争解释版本'],
    criticalQuestions: ['E2E 机制是否有经验支持？'],
    failureModes: ['E2E 只给机制没有证据'],
    conditions: ['E2E 适用于解释性主张'],
    clusters: [
      {
        clusterId: 'c-e2e-1',
        name: 'E2E 问题界定',
        definition: '澄清概念与问题边界',
        criticalQuestions: ['E2E 概念边界是否过窄？'],
        examples: [
          {
            documentId: 'doc-e2e-a',
            paperTitle: 'E2E 合成甲',
            stepId: 's01',
            stepSummary: '先界定核心问题',
            anchorPage: 2,
            anchorQuote: '这是一条 E2E 合成原文示例引文，用于验证建议卡。'
          }
        ]
      }
    ],
    evidenceDocumentCount: 3,
    provenance: {
      source: 'argument_route_library',
      routeId: 'r-e2e-advice',
      routeVersion: 2,
      clusterIds: ['c-e2e-1', 'c-e2e-2'],
      instanceDocumentIds: ['doc-e2e-a']
    }
  }
};

const NO_MATCH_LOOKUP = {
  matched: false,
  contractVersion: 'argument-advice-v0',
  fallback: 'generalArgumentation',
  reason: 'no_eligible_route',
  disclaimer: 'E2E 本机论证库中没有合格路线；必须明说没有库内匹配，退回一般论证常识并标明“非库内模型”，不得编造路线、簇、实例、引文或材料。'
};

export function createE2EFakePiAdapter() {
  let sessionId = 'e2e-advice-session-1';
  let calls = 0;
  const listeners = new Set<Listener>();
  const emit = (event: unknown): void => {
    for (const listener of [...listeners]) {
      try {
        listener(event);
      } catch {
        // 单个监听器失败不影响其他监听
      }
    }
  };
  return {
    async getPiStatus() {
      return { ok: true, info: { version: 'e2e-fake-0.1' } };
    },
    async connectPi(requestedSessionId?: string) {
      if (requestedSessionId) sessionId = requestedSessionId;
      return { ok: true, message: '已连接（E2E 假运行时）', sessionId, model: 'e2e-fake-model' };
    },
    onPiUpdate(callback: Listener) {
      listeners.add(callback);
      return () => listeners.delete(callback);
    },
    async promptPi(message: string) {
      calls += 1;
      const toolCallId = `e2e-advice-${calls}`;
      const noMatch = message.includes('未匹配') || message.includes('无匹配');
      const lookup = noMatch ? NO_MATCH_LOOKUP : MATCHED_LOOKUP;
      emit({ type: 'tool_execution_start', toolCallId, toolName: 'structure' });
      await new Promise((resolve) => setTimeout(resolve, 40));
      emit({
        type: 'tool_execution_end',
        toolCallId,
        toolName: 'structure',
        result: {
          isError: false,
          content: [{ type: 'text', text: JSON.stringify({ ok: true, data: lookup }) }]
        }
      });
      await new Promise((resolve) => setTimeout(resolve, 40));
      // 故意写得不完整，让确定性守卫补出处/迁移/未匹配提示，以验证真实界面显示。
      return {
        ok: true,
        text: noMatch
          ? '本机论证库里有现成的路线，可以直接套用到你的课题。'
          : '建议先澄清你的核心概念，再给出因果机制。'
      };
    },
    async cancelPi() {
      return { ok: true, message: '' };
    },
    async disconnectPi() {
      return { ok: true, message: '' };
    },
    async generateSessionTitle() {
      return { ok: true, title: 'E2E 论证建议会话' };
    },
    async getAgentConnectionState() {
      return null;
    }
  };
}
