/**
 * 首次进入研究助手/阅读伙伴时的「配置 AI 助手」内联引导（不用弹窗）。
 *
 * 应用内助手只有内置助手（PI）；其他 AI 应用（MCP）是独立入口，收在「其他方式」里。
 * 跳过只影响 AI 功能；启用/切换放在「设置 → AI 助手」。
 */
import { useState, type JSX } from 'react';
import type { RuntimeAdapter } from '@studianda/host';
import { PiSettingsPanel } from './PiSettingsPanel.js';
import { McpAccessCard } from './AgentAccessPanels.js';
import { requestOpenAgentMcpConfig } from './agent-access/events.js';
import {
  AGENT_ACCESS_COMPARISON,
  AGENT_RUNTIME_NAME,
  MCP_ACCESS_NAME,
  type AgentRuntimeId
} from './agent-access/labels.js';

type OnboardingStep = 'pi' | 'mcp';

export function AgentAccessOnboarding({
  adapter,
  onSelectRuntime,
  onSkip,
  compact = false
}: {
  adapter: RuntimeAdapter;
  onSelectRuntime(runtime: AgentRuntimeId): void;
  /** 跳过/关闭引导：调用方负责记录“不再自动弹出”。 */
  onSkip(): void;
  /** 阅读伙伴窄面板用紧凑单列布局。 */
  compact?: boolean;
}): JSX.Element {
  const [step, setStep] = useState<OnboardingStep>('pi');
  const [piReady, setPiReady] = useState(false);
  const rootClass = 'kr-agent-onboarding' + (compact ? ' kr-agent-onboarding--compact' : '');

  const leads: Record<OnboardingStep, string> = {
    pi: '不用另装软件。安装后即可在这里对话；记得在「设置 → 模型服务」配置对话模型。',
    mcp: '聊天在对方应用里进行；生成配置片段与授权审批都在研究助手的「MCP 配置」里完成。'
  };
  const titles: Record<OnboardingStep, string> = {
    pi: AGENT_RUNTIME_NAME.pi,
    mcp: MCP_ACCESS_NAME
  };

  return (
    <section className={rootClass} aria-label={'配置 ' + titles[step]}>
      <div className="kr-agent-onboarding__inner">
        {step === 'pi' ? null : (
          <button type="button" className="kr-agent-onboarding__back" onClick={() => setStep('pi')}>
            ← 返回内置助手
          </button>
        )}
        <div className="kr-agent-onboarding__step-head">
          <span className="kr-agent-onboarding__eyebrow">第一次使用 AI 助手</span>
          <h2>{titles[step]}</h2>
          <p className="kr-agent-onboarding__lead">{leads[step]}</p>
        </div>
        {step === 'pi' ? (
          <>
            <PiSettingsPanel adapter={adapter} onStatusChange={setPiReady} showHeading={false} />
            <details className="kr-agent-compare">
              <summary>其他方式（其他 AI 应用，MCP）</summary>
              <p className="kr-agent-onboarding__hint">
                聊天在对方 AI 应用里进行，只通过 MCP 调用勘读工具；对方原生工具不受勘读控制。
              </p>
              <div className="kr-agent-choices">
                <button type="button" className="kr-agent-choice" onClick={() => setStep('mcp')}>
                  <span className="kr-agent-choice__head">
                    <strong>{MCP_ACCESS_NAME}</strong>
                  </span>
                  <span className="kr-agent-choice__desc">
                    聊天在对方 AI 应用里进行，只通过 MCP 调用勘读工具；勘读不提供聊天界面。
                  </span>
                  <span className="kr-agent-choice__meta">能力最大 · 对方原生工具不受控</span>
                </button>
              </div>
              <div className="kr-agent-compare__scroll">
                <table>
                  <thead>
                    <tr>
                      <th />
                      <th>{AGENT_RUNTIME_NAME.pi}</th>
                      <th>{MCP_ACCESS_NAME}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {AGENT_ACCESS_COMPARISON.map((row) => (
                      <tr key={row.dimension}>
                        <th>{row.dimension}</th>
                        <td>{row.pi}</td>
                        <td>{row.mcp}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
            <p className="kr-agent-onboarding__hint">
              在「设置 → 模型服务」配置对话模型后即可对话；不配置也能继续阅读、批注与检索。
            </p>
          </>
        ) : (
          <McpAccessCard
            adapter={adapter}
            onOpenMcpConfig={() => {
              onSkip();
              requestOpenAgentMcpConfig();
            }}
          />
        )}
        <div className="kr-agent-onboarding__foot">
          {step === 'pi' ? (
            <button
              type="button"
              className="kr-primary"
              disabled={!piReady}
              onClick={() => onSelectRuntime('pi')}
              title={piReady ? undefined : '请先完成安装'}
            >
              完成，使用{AGENT_RUNTIME_NAME.pi}
            </button>
          ) : (
            <span className="kr-agent-onboarding__hint">点上方「去研究助手配置 MCP」生成配置片段。</span>
          )}
          <button type="button" onClick={onSkip}>跳过</button>
        </div>
      </div>
    </section>
  );
}
