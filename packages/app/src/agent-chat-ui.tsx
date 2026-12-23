import { useState, type JSX } from 'react';
import { isWebCitation, type AgentCitation } from './agent-citations.js';

export interface CitationContext { documentId: string; name?: string }

/** 来源列表默认展示条数；其余折叠成「其余 N 条」，避免长回答把消息撑得很长。 */
export const CITATION_LIST_COLLAPSED = 6;

export function PageLinkedText({ text, onOpenPage }: { text: string; onOpenPage?(page: number): void }): JSX.Element {
  const parts = text.split(/(第\s*\d+\s*页|p(?:age)?\s*\.?\s*\d+)/gi);
  return (
    <>
      {parts.filter(Boolean).map((part, index) => {
        const match = part.match(/\d+/);
        if (!match || !onOpenPage) return <span key={index}>{part}</span>;
        return (
          <button
            key={index}
            type="button"
            style={{ padding: '0 2px', border: 'none', background: 'transparent', color: '#4f6f5a', textDecoration: 'underline', cursor: 'pointer', font: 'inherit' }}
            onClick={() => onOpenPage(Number(match[0]))}
          >
            {part}
          </button>
        );
      })}
    </>
  );
}

export function CitationList({
  citations,
  context,
  onOpenCitation,
  onOpenPage,
  onOpenWebCitation
}: {
  citations: AgentCitation[];
  context?: CitationContext | null;
  onOpenCitation?(page: number, quote: string, lineStart?: number, lineEnd?: number, hint?: string, wholePage?: boolean): void;
  onOpenPage?(page: number): void;
  onOpenWebCitation?(url: string): void;
}): JSX.Element | null {
  const [expanded, setExpanded] = useState(false);
  if (!citations.length) return null;
  const visible = expanded ? citations : citations.slice(0, CITATION_LIST_COLLAPSED);
  const rest = citations.length - visible.length;
  return (
    <div style={{ display: 'grid', gap: 4 }}>
      {visible.map((citation, index) => {
        if (isWebCitation(citation)) {
          return (
            <button
              key={index}
              type="button"
              disabled={!onOpenWebCitation}
              title={onOpenWebCitation ? '在浏览器打开网页来源' : '网页来源'}
              style={{ textAlign: 'left', padding: '3px 5px', borderRadius: 5, border: '1px solid #d6cbe2', background: '#f5eef8', color: '#4a453b', cursor: onOpenWebCitation ? 'pointer' : 'default', font: 'inherit', fontSize: 11 }}
              onClick={() => onOpenWebCitation?.(citation.url)}
            >
              网页 · {citation.siteName || citation.title}
              {citation.publishedAt ? ' · ' + citation.publishedAt.slice(0, 10) : ''}
              {citation.verification === 'fetched' ? ' · 已抓取' : citation.verification === 'link-only' ? ' · 仅链接' : ' · 摘要'}
              {citation.quote ? <span style={{ display: 'block', color: '#6f6759' }}>{citation.quote}</span> : null}
            </button>
          );
        }
        const current = context?.documentId === citation.documentId;
        return (
          <button
            key={index}
            type="button"
            disabled={!current || (!onOpenCitation && !onOpenPage)}
            title={current ? '定位到引用原文' : '引用来自其他文献'}
            style={{ textAlign: 'left', padding: '3px 5px', borderRadius: 5, border: '1px solid #e2d6bf', background: current ? '#eef5ee' : '#f3ecdc', color: '#4a453b', cursor: current ? 'pointer' : 'default', font: 'inherit', fontSize: 11 }}
            onClick={() => {
              if (!current) return;
              if (onOpenCitation) onOpenCitation(citation.page, citation.quote, citation.lineStart, citation.lineEnd, '', citation.wholePage === true);
              else onOpenPage?.(citation.page);
            }}
          >
            {current ? (context?.name ?? citation.documentId) : citation.documentId} · 第 {citation.page} 页
            {citation.quote ? <span style={{ display: 'block', color: '#6f6759' }}>{citation.quote}</span> : null}
          </button>
        );
      })}
      {citations.length > CITATION_LIST_COLLAPSED ? (
        <button
          type="button"
          className="kr-qa__citations-more"
          aria-expanded={expanded}
          title={expanded ? '收起来源列表' : '展开全部来源'}
          onClick={() => setExpanded((current) => !current)}
        >
          {expanded ? '收起来源列表' : '其余 ' + rest + ' 条'}
        </button>
      ) : null}
    </div>
  );
}

export function AgentMessageBubble({
  role,
  text,
  citations,
  context,
  onOpenPage,
  onOpenCitation,
  onOpenWebCitation
}: {
  role: 'user' | 'assistant';
  text: string;
  citations?: AgentCitation[];
  context?: CitationContext | null;
  onOpenPage?(page: number): void;
  onOpenCitation?(page: number, quote: string, lineStart?: number, lineEnd?: number, hint?: string, wholePage?: boolean): void;
  onOpenWebCitation?(url: string): void;
}): JSX.Element {
  return (
    <div style={{ display: 'grid', gap: 4 }}>
      <div style={{ fontSize: 10, color: '#8a8172' }}>{role === 'user' ? '我' : '助手'}</div>
      <div style={{ padding: '7px 9px', borderRadius: 6, fontSize: 12, lineHeight: 1.6, whiteSpace: 'pre-wrap', background: role === 'user' ? '#f3ecdc' : '#eef5ee', border: role === 'user' ? '1px solid #e2d6bf' : '1px solid #c9d8c9' }}>
        {role === 'assistant' ? <PageLinkedText text={text} onOpenPage={onOpenPage} /> : text}
      </div>
      {citations?.length ? <CitationList citations={citations} context={context} onOpenCitation={onOpenCitation} onOpenPage={onOpenPage} onOpenWebCitation={onOpenWebCitation} /> : null}
    </div>
  );
}
