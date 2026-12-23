/** 权限模式是前端设置；这里只放权限预判的跨端数据契约。 */
export type AgentPermissionKind = 'pi' | 'scope';

export interface AgentPermissionTarget {
  kind: AgentPermissionKind;
  /** 工具/请求标题，例如“运行命令”或“允许读取当前文献”。 */
  title: string;
  message?: string;
  options?: Array<{ id: string; name: string }>;
  caps?: string[];
  agentName?: string;
  scopeLabel?: string;
}

export interface AgentPermissionEvaluateInput {
  /** 用户最近发送的消息（由新到旧或时间顺序均可，服务端按时间顺序拼接展示）。 */
  userMessages: string[];
  permission: AgentPermissionTarget;
}

export interface AgentPermissionEvaluation {
  ok: boolean;
  decision: 'approve' | 'review';
  reason: string;
}
