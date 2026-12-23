/**
 * Phase 0 frozen contracts (v1).
 *
 * These are the only types UI/Core may depend on for agent integration.
 * In Phase 1 this file moves to packages/agent-runtime/src/contracts.ts.
 * Harness-specific code (PI) must stay in its own provider package.
 */

export const AGENT_CONTRACT_VERSION = 1 as const;

export type AgentProviderId = string;
export type AgentInstallKind = "managed" | "external";

export interface DetectedInstall {
  providerId: AgentProviderId;
  path: string;
  version: string;
  source: "path" | "known-dir" | "registry" | "user";
  capabilities: AgentCapabilities;
  issues: string[];
}

export interface AgentCapabilities {
  nativeToolControl: "full" | "partial" | "none";
  requiresAccount: boolean;
  telemetry: "none" | "opt-out" | "on";
  modelConfig: "app" | "agent";
  sessionResume: boolean;
  approvals: boolean;
  subagent: boolean;
  plan: boolean;
  images: boolean;
  mcp: boolean;
  maxContextWindow?: number;
}

export interface PrivacyProfile {
  accountRequired: boolean;
  telemetry: "none" | "opt-out" | "on";
  logs: "none" | "local" | "remote";
  policyUrl?: string;
  notes: string[];
}

export interface ToolPolicy {
  /** Only explicitly listed tools are enabled; native tools not listed stay off. */
  mode: "allowlist";
  tools: Record<string, ToolRule>;
  /** Allowed roots for scoped read-only tools. Empty means none. */
  scopedReadRoots: string[];
  allowNetwork: false;
}

export interface ToolRule {
  enabled: boolean;
  scope: "domain" | "workspace-read" | "sandbox" | "forbidden";
  reason?: string;
}

export interface McpServerSpec {
  name: string;
  transport: "stdio" | "http";
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
}

export interface ModelConfig {
  provider: string;
  model: string;
  baseUrl?: string;
  apiKeyEnv?: string;
  contextWindow?: number;
  maxTokens?: number;
}

export interface LaunchInput {
  dataDir: string;
  workspaceDir: string;
  model: ModelConfig;
  toolPolicy: ToolPolicy;
  systemPrompt?: string;
  mcpServers: McpServerSpec[];
  env?: Record<string, string>;
}

export interface SessionInput {
  cwd: string;
  mcpServers: McpServerSpec[];
  systemPrompt?: string;
  toolPolicy: ToolPolicy;
  model?: ModelConfig;
}

export interface PromptAttachment {
  kind: "image" | "resource";
  path?: string;
  mimeType?: string;
  data?: string;
}

export interface PromptInput {
  text: string;
  attachments?: PromptAttachment[];
}

export interface PermissionOption {
  optionId: string;
  name: string;
  kind: "allow_once" | "allow_session" | "reject_once";
}

export interface PermissionRequest {
  requestId: string;
  title: string;
  detail?: string;
  options: PermissionOption[];
}

export type PermissionDecision = "allow_once" | "allow_session" | "reject_once" | "cancelled";

export type AgentEvent =
  | { type: "turn_started"; sessionId: string }
  | { type: "message_delta"; sessionId: string; text: string }
  | { type: "message_completed"; sessionId: string; text: string; messageId?: string }
  | { type: "tool_call_started"; sessionId: string; callId: string; name: string; input: unknown }
  | { type: "tool_call_updated"; sessionId: string; callId: string; status?: string; output?: unknown }
  | { type: "tool_call_completed"; sessionId: string; callId: string; output: unknown; isError: boolean }
  | { type: "permission_requested"; sessionId: string; request: PermissionRequest }
  | { type: "usage"; sessionId: string; inputTokens?: number; outputTokens?: number }
  | { type: "error"; sessionId: string; message: string; code?: string }
  | { type: "session_ended"; sessionId: string; reason?: string };

export interface AgentProvider {
  id: AgentProviderId;
  displayName: string;
  kind: AgentInstallKind;
  detect(): Promise<DetectedInstall | null>;
  install?(onProgress: (progress: number, message: string) => void): Promise<void>;
  uninstall?(): Promise<void>;
  launch(input: LaunchInput): Promise<AgentRuntime>;
  capabilities: AgentCapabilities;
  toolPolicy: ToolPolicy;
  privacy: PrivacyProfile;
}

export interface HandoffSnippet {
  format: "dsh-plugin" | "mcp-json" | "text";
  content: string;
  removal: string;
}

/** 2b: generate a config snippet for the user to paste; never write the other agent's files. */
export interface McpHandoffProvider {
  id: AgentProviderId;
  displayName: string;
  detect(): Promise<DetectedInstall | null>;
  generateSnippet(input: { dataDir: string; bridgePath: string }): Promise<HandoffSnippet>;
}

export interface AgentRuntime {
  readonly providerId: AgentProviderId;
  startSession(input: SessionInput): Promise<string>;
  sendPrompt(sessionId: string, prompt: PromptInput): Promise<void>;
  cancel(sessionId: string): Promise<void>;
  respondPermission(sessionId: string, requestId: string, decision: PermissionDecision): Promise<void>;
  onEvent(listener: (event: AgentEvent) => void): () => void;
  dispose(): Promise<void>;
}

export interface AgentPreset {
  id: string;
  displayName: string;
  systemPrompt: string;
  toolPolicy: ToolPolicy;
  modelDefaults?: Partial<ModelConfig>;
}