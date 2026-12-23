import type { JSX } from 'react';
import type { ArgumentStep } from '@studianda/shared';

/**
 * P4 镜片审阅（探索性）：三副镜片并列展示、不合成总评、不自动判真/谬误。
 * - 形式逻辑：模型整理的前提—结论、推理形式、有效性；还原前提标 reconstructed；由人工确认“整理”而非自动验证真值。
 * - 语用辩证法：承诺、举证责任、预期质疑、批评性问题。
 * - 辩证逻辑：可选的方法论视角，仅记录，不作真值/有效性判定。
 */

export interface ArgumentLensesProps {
  step: ArgumentStep;
  /** 记录失效或保存中时禁止人工确认。 */
  locked?: boolean;
  onToggleFormalConfirm?: (confirmed: boolean) => void;
  onOpenAnchor?: (page?: number) => void;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function stringList(value: unknown): string[] {
  if (typeof value === 'string') return value.trim() ? [value.trim()] : [];
  if (!Array.isArray(value)) return [];
  return value.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean);
}

const VALIDITY_LABEL: Record<string, string> = {
  valid: '按形式规则有效',
  invalid: '按形式规则无效',
  indeterminate: '有效性不确定',
  notFormalizable: '难以形式化'
};

export function ArgumentLenses({
  step,
  locked = false,
  onToggleFormalConfirm,
  onOpenAnchor
}: ArgumentLensesProps): JSX.Element {
  const lenses = step.lenses;
  const formal = asRecord(lenses?.formal);
  const pragma = asRecord(lenses?.pragma);
  const dialectical = asRecord(lenses?.dialecticalLogic);
  const conflicts = Array.isArray(lenses?.lensConflicts) ? lenses?.lensConflicts ?? [] : [];
  const formalReview = step.lensReview?.formal;
  const formalConfirmed = formalReview?.confirmed === true;
  const premises = Array.isArray(formal?.premises) ? formal.premises : [];
  const criticalQuestions = stringList(pragma?.criticalQuestions);
  const confirmedAt = text(formalReview?.confirmedAt);

  return (
    <details className="kr-argument__lenses">
      <summary>
        三副镜片（形式逻辑 / 语用辩证法 / 辩证逻辑）
        {formal ? (
          <span className={`kr-argument__badge is-${formalConfirmed ? 'reviewed' : 'candidate'}`}>
            {formalConfirmed ? '形式逻辑已人工确认' : '形式逻辑待人工确认'}
          </span>
        ) : null}
      </summary>
      <p className="kr-argument__hint">
        镜片是阅读与追问视角：模型初标/整理不等于事实或定论；不自动判定真值、有效或谬误；三副镜片分列，不合成总评。
      </p>

      <section className="kr-argument__lens" aria-label={`${step.id} 形式逻辑`}>
        <h5>形式逻辑</h5>
        {!formal ? (
          <p className="kr-argument__hint">未标注形式逻辑整理。</p>
        ) : (
          <>
            {premises.length > 0 ? (
              <ul className="kr-argument__lens-list">
                {premises.map((rawPremise, index) => {
                  const premise = asRecord(rawPremise) ?? {};
                  const source = text(premise.source);
                  const premiseText = text(premise.text);
                  const rationale = text(premise.rationale);
                  const anchor = asRecord(premise.anchor);
                  const quote = text(anchor?.quote);
                  const page = typeof anchor?.page === 'number' ? anchor.page : undefined;
                  return (
                    <li key={index}>
                      <span className={`kr-argument__badge is-${source === 'stated' ? 'reviewed' : 'candidate'}`}>
                        {source === 'stated' ? '原文前提' : source === 'reconstructed' ? '还原前提（非原文）' : '前提来源未标'}
                      </span>{' '}
                      {premiseText || '（未写前提）'}
                      {rationale ? <span className="kr-argument__hint"> · 理由：{rationale}</span> : null}
                      {quote ? (
                        <div className="kr-argument__quote">
                          <blockquote>{quote}</blockquote>
                          <div className="kr-argument__quote-meta">
                            <span>原文 · p{page ?? '?'}{anchor?.blockId ? ` · ${String(anchor.blockId)}` : ''}</span>
                            {onOpenAnchor ? (
                              <button type="button" className="kr-structure__link kr-argument__linkish" onClick={() => onOpenAnchor(page)}>
                                在原文中查看
                              </button>
                            ) : null}
                          </div>
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="kr-argument__hint">未记录前提。</p>
            )}
            <p className="kr-argument__hint">
              结论：{text(formal.conclusion) || '（未写）'} · 推理形式：{text(formal.rule) || '（未写）'} · 有效性（模型整理）：
              {VALIDITY_LABEL[text(formal.validity)] || text(formal.validity) || '未标'}
            </p>
            {text(formal.notes) ? <p className="kr-argument__hint">备注：{text(formal.notes)}</p> : null}
            <div className="kr-argument__lens-review">
              <span>
                人工确认：{formalConfirmed ? `已确认${confirmedAt ? `（${new Date(confirmedAt).toLocaleString('zh-CN')}）` : ''}` : '尚未确认'}
              </span>
              {onToggleFormalConfirm ? (
                <button
                  type="button"
                  className="kr-structure__btn"
                  disabled={locked}
                  title="确认的是“形式逻辑整理/还原前提已由人查看”，不是自动证明前提为真或结论成立"
                  onClick={() => onToggleFormalConfirm(!formalConfirmed)}
                >
                  {formalConfirmed ? '撤销确认' : '确认形式逻辑整理（人工）'}
                </button>
              ) : null}
            </div>
            {formalConfirmed && formalReview?.note ? <p className="kr-argument__hint">确认备注：{formalReview.note}</p> : null}
          </>
        )}
      </section>

      <section className="kr-argument__lens" aria-label={`${step.id} 语用辩证法`}>
        <h5>语用辩证法</h5>
        {!pragma ? (
          <p className="kr-argument__hint">未标注语用镜片。</p>
        ) : (
          <>
            {text(pragma.commitment) ? <p className="kr-argument__hint">立场承诺：{text(pragma.commitment)}</p> : null}
            {text(pragma.burden) ? <p className="kr-argument__hint">举证责任：{text(pragma.burden)}</p> : null}
            {text(pragma.expectedChallenge) ? <p className="kr-argument__hint">预期质疑：{text(pragma.expectedChallenge)}</p> : null}
            {criticalQuestions.length > 0 ? (
              <>
                <p className="kr-argument__hint">批评性问题（追问，不自动判谬误）：</p>
                <ul className="kr-argument__lens-list">
                  {criticalQuestions.map((question, index) => (
                    <li key={index}>{question}</li>
                  ))}
                </ul>
              </>
            ) : null}
            {text(pragma.notes) ? <p className="kr-argument__hint">备注：{text(pragma.notes)}</p> : null}
            {!text(pragma.commitment) && !text(pragma.burden) && !text(pragma.expectedChallenge) && criticalQuestions.length === 0 && !text(pragma.notes) ? (
              <p className="kr-argument__hint">已标注语用镜片（无可显示字段）。</p>
            ) : null}
          </>
        )}
      </section>

      <section className="kr-argument__lens" aria-label={`${step.id} 辩证逻辑`}>
        <h5>辩证逻辑（可选方法论视角）</h5>
        {!dialectical ? (
          <p className="kr-argument__hint">未标注（可选；正常缺失，不作真值或有效性判定）。</p>
        ) : (
          <>
            {text(dialectical.strategy) ? <p className="kr-argument__hint">策略视角：{text(dialectical.strategy)}</p> : null}
            {text(dialectical.basisText) ? <p className="kr-argument__hint">原文依据：{text(dialectical.basisText)}</p> : null}
            {text(dialectical.note) ? <p className="kr-argument__hint">说明：{text(dialectical.note)}</p> : null}
            {!text(dialectical.strategy) && !text(dialectical.basisText) && !text(dialectical.note) ? (
              <p className="kr-argument__hint">已标注辩证视角（无可显示字段）。</p>
            ) : null}
          </>
        )}
      </section>

      {conflicts.length > 0 ? (
        <section className="kr-argument__lens" aria-label={`${step.id} 镜片冲突`}>
          <h5>镜片冲突 / 多读法（并列展示，不合成总评）</h5>
          <ul className="kr-argument__lens-list">
            {conflicts.map((item, index) => (
              <li key={index}>{typeof item === 'string' ? item : JSON.stringify(item)}</li>
            ))}
          </ul>
        </section>
      ) : null}
    </details>
  );
}
