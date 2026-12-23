import type React from 'react';
import type { ContentOrigin } from '@studianda/shared';
import { identityOf, type IdentityFilter } from './identity.js';

/**
 * 来源身份徽标：用户显示「我」，AI 显示「Agent」或「Agent · 名字」。
 *
 * - 同时带图标/符号 + 文字 + aria-label，不只靠颜色区分；
 * - agentName 由条目自报，只用于展示，不做权限/真伪判断；
 * - 旧的「AI 生成」徽标（.kr-ai-badge）仍由各面板保留，两者可同时出现。
 */
export interface IdentityBadgeProps {
  origin?: ContentOrigin | string | null;
  agentName?: string | null;
  className?: string;
  /** 紧凑形态：仅缩小字号与间距，仍保留图标和文字。 */
  compact?: boolean;
}

export function IdentityBadge({
  origin,
  agentName,
  className,
  compact = false
}: IdentityBadgeProps): React.JSX.Element {
  const identity = identityOf(origin, agentName);
  const classes = [
    'kr-identity-badge',
    `kr-identity-badge--${identity.kind}`,
    compact ? 'kr-identity-badge--compact' : '',
    className ?? ''
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <span
      className={classes}
      data-identity-kind={identity.kind}
      aria-label={identity.ariaLabel}
      title={identity.title}
    >
      <span className="kr-identity-badge__icon" aria-hidden="true">
        {identity.kind === 'agent' ? '◆' : '●'}
      </span>
      <span className="kr-identity-badge__label">{identity.label}</span>
    </span>
  );
}

export interface IdentityFilterControlProps {
  value: IdentityFilter;
  onChange(value: IdentityFilter): void;
  /** 无障碍分组名，默认「按来源筛选」。 */
  label?: string;
  className?: string;
}

const IDENTITY_FILTER_OPTIONS: ReadonlyArray<{
  value: IdentityFilter;
  label: string;
  title: string;
}> = [
  { value: 'all', label: '全部', title: '显示全部来源' },
  { value: 'mine', label: '我的', title: '只看我（用户）的条目' },
  { value: 'agent', label: 'Agent', title: '只看 Agent 来源的条目' }
];

/**
 * 来源筛选按钮组（三态：全部 / 我的 / Agent）。
 * role=group + 每个按钮 aria-pressed；选中态另有 .is-active / [aria-pressed='true'] 样式。
 */
export function IdentityFilterControl({
  value,
  onChange,
  label = '按来源筛选',
  className
}: IdentityFilterControlProps): React.JSX.Element {
  return (
    <div
      className={['kr-identity-filter', className ?? ''].filter(Boolean).join(' ')}
      role="group"
      aria-label={label}
    >
      {IDENTITY_FILTER_OPTIONS.map((option) => {
        const active = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            className={`kr-identity-filter__button${active ? ' is-active' : ''}`}
            aria-pressed={active}
            data-identity-filter={option.value}
            title={option.title}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
