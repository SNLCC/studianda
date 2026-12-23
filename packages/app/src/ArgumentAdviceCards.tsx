import type { JSX } from 'react';
import type {
  ArgumentAdviceLookup,
  ArgumentAdviceNoMatch,
  ArgumentAdviceRoutePacket
} from '@studianda/shared';
import { dedupeAdviceLookups } from './argument-advice-ui.js';

/**
 * G6 论证建议卡（QaChatPanel 消息下方渲染）：权威的结构化建议结果，不依赖模型转述。
 * 命中卡分开显示三层：原文示例（实例）、库内归纳（路线/簇）、agent 迁移推断边界；
 * 未匹配卡明说没有合格路线、退回非库内一般常识。只读展示，不写库。
 */

export interface ArgumentAdviceCardsProps {
  lookups?: ArgumentAdviceLookup[];
}

function MatchedCard({ lookup }: { lookup: Extract<ArgumentAdviceLookup, { matched: true }> }): JSX.Element {
  const packet: ArgumentAdviceRoutePacket = lookup.route;
  return (
    <article className="kr-argument-advice is-matched" aria-label="论证建议卡（库内匹配）">
      <header className="kr-argument-advice__head">
        <div>
          <strong>论证建议卡</strong>
          <span className="kr-argument-advice__route-name">{packet.name}</span>
          <span className="kr-argument-advice__version">
            {packet.routeId} · v{packet.version}
          </span>
        </div>
        <div className="kr-argument-advice__badges" aria-label="来源与状态徽标">
          <span className="kr-argument-advice__badge is-library">库内归纳路线</span>
          <span className="kr-argument-advice__badge is-reviewed">已发布</span>
          <span className="kr-argument-advice__badge is-recommended">可推荐</span>
          <span className="kr-argument-advice__badge is-manual">验证/采纳为库主登记</span>
        </div>
      </header>

      <p className="kr-argument-advice__definition">{packet.definition}</p>
      <div className="kr-argument-advice__meta">
        {packet.questionType ? <span>入口问题：{packet.questionType}</span> : null}
        {packet.targetType ? <span>目标类型：{packet.targetType}</span> : null}
        {packet.scope ? <span>适用范围：{packet.scope}</span> : null}
      </div>

      <div className="kr-argument-advice__layers" aria-label="出处分层">
        <span className="kr-argument-advice__layer is-example">原文示例（实例）</span>
        <span className="kr-argument-advice__layer is-library">库内归纳（路线/簇）</span>
        <span className="kr-argument-advice__layer is-inference">套用到你的话题 = agent 推断</span>
      </div>
      <p className="kr-argument-advice__transfer">{lookup.transferNotice}</p>

      {packet.nodes.length > 0 ? (
        <section className="kr-argument-advice__section">
          <h6>库内归纳 · 路线节点</h6>
          <ol className="kr-argument-advice__nodes">
            {packet.nodes.map((node, index) => (
              <li key={node.id}>
                <span className="kr-argument-advice__node-index">{index + 1}</span>
                <span>{node.label}</span>
                {node.role ? <span className="kr-argument-advice__muted"> · {node.role}</span> : null}
                {node.clusterName ? <span className="kr-argument-advice__badge is-cluster">{node.clusterName}</span> : null}
              </li>
            ))}
          </ol>
          {packet.edges.length > 0 ? (
            <p className="kr-argument-advice__muted">
              关系：{packet.edges.map((edge) => `${edge.from} → ${edge.to}${edge.groupType ? `〔${edge.groupType}〕` : ''}`).join('；')}
            </p>
          ) : null}
        </section>
      ) : null}

      {packet.materials.length > 0 || packet.criticalQuestions.length > 0 || packet.conditions.length > 0 || packet.failureModes.length > 0 ? (
        <section className="kr-argument-advice__section">
          <h6>库内归纳 · 使用条件与需自备内容</h6>
          {packet.materials.length > 0 ? (
            <div>
              <b>作者需自备的材料：</b>
              <ul>
                {packet.materials.map((item, index) => (
                  <li key={index}>{item}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {packet.criticalQuestions.length > 0 ? (
            <div>
              <b>路线级批评性问题（追问视角，不自动判谬误）：</b>
              <ul>
                {packet.criticalQuestions.map((item, index) => (
                  <li key={index}>{item}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {packet.conditions.length > 0 ? (
            <div>
              <b>适用条件：</b>
              <ul>
                {packet.conditions.map((item, index) => (
                  <li key={index}>{item}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {packet.failureModes.length > 0 ? (
            <div>
              <b>常见失效：</b>
              <ul>
                {packet.failureModes.map((item, index) => (
                  <li key={index}>{item}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>
      ) : null}

      {packet.clusters.length > 0 ? (
        <section className="kr-argument-advice__section">
          <h6>库内归纳 · 受控类型簇与原文示例</h6>
          {packet.clusters.map((cluster) => (
            <div key={cluster.clusterId} className="kr-argument-advice__cluster">
              <div>
                <b>{cluster.name}</b>
                <span className="kr-argument-advice__muted"> · {cluster.definition}</span>
              </div>
              {cluster.criticalQuestions.length > 0 ? (
                <div className="kr-argument-advice__questions">
                  <span className="kr-argument-advice__muted">簇的批评性问题：</span>
                  {cluster.criticalQuestions.map((question, index) => (
                    <span key={index} className="kr-argument-advice__chip">{question}</span>
                  ))}
                </div>
              ) : null}
              {cluster.examples.length > 0 ? (
                <ul className="kr-argument-advice__examples">
                  {cluster.examples.map((example, index) => (
                    <li key={`${example.documentId}-${example.stepId}-${index}`}>
                      <span className="kr-argument-advice__badge is-example">原文示例</span>{' '}
                      <span className="kr-argument-advice__muted">
                        {example.paperTitle ?? example.documentId} · {example.stepId}
                        {typeof example.anchorPage === 'number' ? ` · p${example.anchorPage}` : ''}
                      </span>
                      <div>{example.stepSummary}</div>
                      <blockquote>{example.anchorQuote}</blockquote>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="kr-argument-advice__muted">（该簇当前没有来自已审阅步骤的示例锚点）</p>
              )}
            </div>
          ))}
        </section>
      ) : null}

      <footer className="kr-argument-advice__footer">
        <span className="kr-argument-advice__badge is-inference">agent 推断边界：套用到你的主张/章节属推断，须自行核对</span>
        <div className="kr-argument-advice__muted">
          来源：路线 {packet.routeId} v{packet.version} · 类型簇 {packet.provenance.clusterIds.length} 个 · 已审阅示例文献{' '}
          {packet.provenance.instanceDocumentIds.length} 篇 · 证据文献 {packet.evidenceDocumentCount} 篇。库内路线经人工审阅与库主登记验证，但不等于已证成或可靠性结论；不得编造出处/材料。
        </div>
      </footer>
    </article>
  );
}

function NoMatchCard({ lookup }: { lookup: ArgumentAdviceNoMatch }): JSX.Element {
  return (
    <article className="kr-argument-advice is-unmatched" aria-label="论证建议卡（未匹配）" role="status">
      <header className="kr-argument-advice__head">
        <strong>论证建议卡 · 未匹配</strong>
        <span className="kr-argument-advice__badge is-unmatched">无合格库内路线</span>
      </header>
      <p className="kr-argument-advice__definition">
        本机论证库当前没有同时满足「已发布 + 可推荐 + 留出/采纳验证就绪 + 引用受控簇」的论证路线。
      </p>
      <p className="kr-argument-advice__transfer">{lookup.disclaimer}</p>
      <footer className="kr-argument-advice__footer">
        <div className="kr-argument-advice__muted">
          已退回 {lookup.fallback === 'generalArgumentation' ? '一般论证常识（非库内模型）' : lookup.fallback}；不得把一般常识说成库内路线，不得编造路线、簇、实例或引文。可在「论证」页面完成审阅/验证后重试。
        </div>
      </footer>
    </article>
  );
}

export function ArgumentAdviceCards({ lookups }: ArgumentAdviceCardsProps): JSX.Element | null {
  const items = dedupeAdviceLookups(lookups ?? []);
  if (items.length === 0) return null;
  return (
    <div className="kr-argument-advice-stack" aria-label="结构工具论证建议">
      {items.map((lookup, index) =>
        lookup.matched ? (
          <MatchedCard key={`${lookup.route.routeId}-${lookup.route.version}-${index}`} lookup={lookup} />
        ) : (
          <NoMatchCard key={`${lookup.reason}-${index}`} lookup={lookup} />
        )
      )}
    </div>
  );
}
