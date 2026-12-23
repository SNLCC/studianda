/**
 * AI 助手接入的统一名称与用户文案（唯一事实源）。
 *
 * 应用内只有内置助手（PI），另有独立入口「其他 AI 应用（MCP）」。
 */

/** 应用内可直接使用的运行时；只保留内置助手（PI）。 */
export type AgentRuntimeId = 'pi';

export const AGENT_RUNTIME_NAME: Record<AgentRuntimeId, string> = {
  pi: '内置助手（PI）'
};

export const AGENT_RUNTIME_FULL_NAME: Record<AgentRuntimeId, string> = {
  pi: '内置助手（PI，由勘读下载并托管）'
};

export const MCP_ACCESS_NAME = '其他 AI 应用（MCP）';

export const MCP_ACCESS_FULL_NAME = '其他 AI 应用（MCP，通过 MCP 调用勘读工具）';

/** 上次明确选择的运行时；只有用户选择后才会写入。 */
export const AGENT_RUNTIME_PREF_KEY = 'studianda.agent.runtime.pref';

/** 用户跳过首次接入引导后置位，避免每次进入都弹窗。 */
export const AGENT_SETUP_DISMISSED_KEY = 'studianda.agent.setup.dismissed';

export interface AgentAccessComparisonRow {
  dimension: string;
  pi: string;
  mcp: string;
}

/** 向导/设置里的定位对比。 */
export const AGENT_ACCESS_COMPARISON: AgentAccessComparisonRow[] = [
  {
    dimension: '在哪对话',
    pi: '勘读内：研究助手/阅读伙伴同屏，选区、引用、授权最贴合',
    mcp: '在对方 AI 应用里聊；勘读不提供聊天界面，权限申请要回勘读审批'
  },
  {
    dimension: '需要准备',
    pi: '在应用内安装，并配置对话模型',
    mcp: '已有一个支持 MCP 的 AI 应用'
  },
  {
    dimension: '数据风险',
    pi: '最低：只给勘读领域工具与工作区文件，无 shell/命令执行',
    mcp: '较高：不限制对方原生工具，对方可直接改文件或绕过 MCP'
  },
  {
    dimension: '能力上限',
    pi: '受勘读工具集约束，能力最受控',
    mcp: '最大：对方完整 agent 能力'
  },
  {
    dimension: '适合谁',
    pi: '想要最稳最省心；不需要完整 shell/代码能力',
    mcp: '本来就在其他 AI 应用里工作、要完整能力；不适合怕数据被改坏、要最强约束'
  }
];

/** 授权记录/变更记录里的来源名称统一映射。 */
export function agentDisplayName(name: string): string {
  if (name === 'pi' || name === 'pi-workspace') return AGENT_RUNTIME_NAME.pi;
  if (name === 'studianda-mcp-bridge') return MCP_ACCESS_NAME;
  return name;
}

/** 读取历史运行时偏好；旧版保存的其他值一律回退为内置助手（PI）。 */
export function readRuntimePreference(): AgentRuntimeId | null {
  try {
    const value = window.localStorage.getItem(AGENT_RUNTIME_PREF_KEY);
    return value === 'pi' ? 'pi' : null;
  } catch {
    return null;
  }
}

export function saveRuntimePreference(id: AgentRuntimeId): void {
  try {
    window.localStorage.setItem(AGENT_RUNTIME_PREF_KEY, id);
  } catch {
    /* 存储不可用时只影响记忆，不影响使用 */
  }
}

export function isAgentSetupDismissed(): boolean {
  try {
    return window.localStorage.getItem(AGENT_SETUP_DISMISSED_KEY) === 'yes';
  } catch {
    return false;
  }
}

export function dismissAgentSetup(): void {
  try {
    window.localStorage.setItem(AGENT_SETUP_DISMISSED_KEY, 'yes');
  } catch {
    /* ignore */
  }
}

/** 老用户已有内置助手选择（或历史后端记录）时不弹首次引导。 */
export function hasSavedRuntimeChoice(): boolean {
  try {
    if (window.localStorage.getItem(AGENT_RUNTIME_PREF_KEY) === 'pi') return true;
    return window.localStorage.getItem('studianda.qa.backend') === 'pi'
      || window.localStorage.getItem('studianda.workspaceAgent.backend') === 'pi';
  } catch {
    return false;
  }
}
