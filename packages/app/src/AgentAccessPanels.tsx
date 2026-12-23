/** AI 助手接入卡片：仅保留其他 AI 应用（MCP）状态；内置助手（PI）见 PiSettingsPanel。 */
import { useEffect, useState, type JSX } from 'react';
import type { AgentGrantInfo, RuntimeAdapter } from '@studianda/host';
import { MCP_ACCESS_NAME } from './agent-access/labels.js';
import { getAgentIntegrationInfoCached } from './agent-access/integration-info.js';

interface AgentInfoExt {
  bridgePath?: string;
  bridgeAvailable?: boolean;
  bridgeHashVerified?: boolean;
}

/** 内置助手的会话 agentName；其余已授权名称计为外部 MCP 应用。 */
const SESSION_AGENT_NAMES = new Set(['pi', 'pi-workspace']);

/** 其他 AI 应用（MCP）：只显示状态与入口，配置仍集中在研究助手「MCP 配置」。 */
export function McpAccessCard({
  adapter,
  onOpenMcpConfig
}: {
  adapter: RuntimeAdapter;
  onOpenMcpConfig(): void;
}): JSX.Element {
  const [info, setInfo] = useState<AgentInfoExt | null>(null);
  const [grants, setGrants] = useState<AgentGrantInfo[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let disposed = false;
    void (async () => {
      try {
        const nextInfo = adapter.getAgentIntegrationInfo
          ? ((await getAgentIntegrationInfoCached(adapter)) as unknown as AgentInfoExt | null)
          : null;
        const nextGrants = adapter.listAgentGrants ? await adapter.listAgentGrants() : [];
        if (!disposed) {
          setInfo(nextInfo);
          setGrants(nextGrants);
        }
      } catch {
        /* 状态读取失败时保持“未就绪”，不影响进入配置 */
      } finally {
        if (!disposed) setLoading(false);
      }
    })();
    return () => {
      disposed = true;
    };
  }, [adapter]);

  const externalGranted = new Set(
    grants
      .filter((grant) => grant.status === 'granted' && !SESSION_AGENT_NAMES.has(grant.agentName))
      .map((grant) => grant.agentName)
  ).size;

  return (
    <div className="kr-agent-panel">
      <div className="kr-agent-panel__head">
        <strong>{MCP_ACCESS_NAME}</strong>
        <span className="kr-agent-panel__status">
          {loading ? '正在读取…' : info?.bridgeAvailable ? 'MCP 服务可用' : 'MCP 服务未就绪'}
        </span>
      </div>
      <p>
        让其他 AI 应用通过本机 MCP 调用勘读的文献工具。聊天在对方应用里进行，勘读只提供工具与授权。
        对方应用按自己的配置使用模型，原生工具能力不受勘读控制，存在改写数据风险。
      </p>
      <p>
        配置不是一次性的：外部应用调用工具时，授权请求会出现在研究助手右上角的「MCP 授权记录」等你批准。
        已授权的外部应用：{externalGranted} 个。
      </p>
      {!loading && info && !info.bridgeAvailable ? (
        <p className="kr-page-error">当前构建没有找到 MCP bridge，无法生成配置；打包版会提供。</p>
      ) : null}
      <div className="kr-agent-actions">
        <button type="button" className="kr-primary" onClick={onOpenMcpConfig}>
          去研究助手配置 MCP
        </button>
      </div>
    </div>
  );
}
