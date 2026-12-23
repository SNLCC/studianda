/**
 * AI 助手接入相关的跨组件事件。
 *
 * 阅读伙伴（ReaderPage）没有到研究助手页的 props 通道；用一个小事件把
 * 「打开研究助手 → MCP 配置」的请求交给 StudiandaApp 统一处理，避免层层传参。
 */

export const OPEN_AGENT_MCP_EVENT = 'studianda:open-agent-mcp';

export function requestOpenAgentMcpConfig(): void {
  try {
    window.dispatchEvent(new CustomEvent(OPEN_AGENT_MCP_EVENT));
  } catch {
    /* 事件不可用时忽略；配置入口仍在研究助手页 */
  }
}
