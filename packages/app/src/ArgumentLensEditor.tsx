import { useState } from 'react';
import type { JSX } from 'react';
import type { ArgumentLensSet, ArgumentStep } from '@studianda/shared';

/**
 * P4 镜片人工编辑（探索性）：让审阅者修订模型整理的三副镜片。
 * - 只编辑文字与标签；不伪造原文锚点（已有前提锚点随前提保留；新加的还原前提没有原文锚点）。
 * - 保存会把该步骤重置为待审阅并清除形式逻辑人工确认（由父组件处理），须重新确认/通过。
 * - 三副镜片仍分列，不合成总评；形式有效性只是人工标签，不做自动证明。
 */

interface LensEditorProps {
  step: ArgumentStep;
  saving: boolean;
  onCancel: () => void;
  onSave: (lenses: ArgumentLensSet) => void;
}

type PremiseDraft = {
  text: string;
  source: '' | 'stated' | 'reconstructed';
  rationale: string;
  anchor?: Record<string, unknown>;
};

type Draft = {
  premises: PremiseDraft[];
  conclusion: string;
  rule: string;
  validity: string;
  formalNotes: string;
  commitment: string;
  burden: string;
  expectedChallenge: string;
  criticalQuestions: string;
  pragmaNotes: string;
  strategy: string;
  basisText: string;
  dialecticalNote: string;
  lensConflicts: string;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}
function txt(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}
function listText(value: unknown): string {
  if (Array.isArray(value)) return value.map((item) => txt(item)).filter(Boolean).join('\n');
  return txt(value);
}
function initialDraft(step: ArgumentStep): Draft {
  const lenses = step.lenses ?? {};
  const formal = asRecord(lenses.formal);
  const pragma = asRecord(lenses.pragma);
  const dialectical = asRecord(lenses.dialecticalLogic);
  const premises: PremiseDraft[] = Array.isArray(formal?.premises)
    ? formal.premises.map((raw) => {
        const item = asRecord(raw) ?? {};
        const source = txt(item.source);
        const anchor = asRecord(item.anchor);
        return {
          text: txt(item.text),
          source: source === 'stated' ? 'stated' : source === 'reconstructed' ? 'reconstructed' : '',
          rationale: txt(item.rationale),
          ...(anchor ? { anchor } : {})
        };
      })
    : [];
  return {
    premises,
    conclusion: txt(formal?.conclusion),
    rule: txt(formal?.rule),
    validity: txt(formal?.validity),
    formalNotes: txt(formal?.notes),
    commitment: txt(pragma?.commitment),
    burden: txt(pragma?.burden),
    expectedChallenge: txt(pragma?.expectedChallenge),
    criticalQuestions: listText(pragma?.criticalQuestions),
    pragmaNotes: txt(pragma?.notes),
    strategy: txt(dialectical?.strategy),
    basisText: txt(dialectical?.basisText),
    dialecticalNote: txt(dialectical?.note),
    lensConflicts: Array.isArray(step.lenses?.lensConflicts)
      ? step.lenses.lensConflicts
          .map((item) => (typeof item === 'string' ? item : JSON.stringify(item)))
          .join('\n')
      : ''
  };
}

export function ArgumentLensEditor({ step, saving, onCancel, onSave }: LensEditorProps): JSX.Element {
  const [draft, setDraft] = useState<Draft>(() => initialDraft(step));

  const updatePremise = (index: number, patch: Partial<PremiseDraft>): void => {
    setDraft((prev) => ({ ...prev, premises: prev.premises.map((item, i) => (i === index ? { ...item, ...patch } : item)) }));
  };
  const save = (): void => {
    const premises = draft.premises
      .filter((item) => item.text.trim())
      .map((item) => ({
        text: item.text.trim(),
        ...(item.source ? { source: item.source } : {}),
        ...(item.rationale.trim() ? { rationale: item.rationale.trim() } : {}),
        // 已有前提的原文锚点保留；新前提没有锚点（不允许为人工文字伪造原文锚点）。
        ...(item.anchor ? { anchor: item.anchor } : {})
      }));
    const hasFormal =
      premises.length > 0 ||
      Boolean(draft.conclusion.trim() || draft.rule.trim() || draft.validity || draft.formalNotes.trim());
    const questions = draft.criticalQuestions
      .split(/\n+/)
      .map((item) => item.trim())
      .filter(Boolean);
    const hasPragma =
      Boolean(draft.commitment.trim() || draft.burden.trim() || draft.expectedChallenge.trim() || draft.pragmaNotes.trim()) ||
      questions.length > 0;
    const hasDialectical = Boolean(draft.strategy.trim() || draft.basisText.trim() || draft.dialecticalNote.trim());
    const conflictItems = draft.lensConflicts
      .split(/\n+/)
      .map((item) => item.trim())
      .filter(Boolean)
      .map((line) => {
        // 纯文本行保留为字符串；以 JSON 对象/数组开头的行解析为结构（解析失败按文本保留）。
        if (line.startsWith('{') || line.startsWith('[')) {
          try {
            return JSON.parse(line) as unknown;
          } catch {
            return line;
          }
        }
        return line;
      });
    const conflicts = conflictItems.length > 0 ? { lensConflicts: conflictItems } : {};
    const next: ArgumentLensSet = {
      formal: hasFormal
        ? {
            premises,
            conclusion: draft.conclusion.trim(),
            rule: draft.rule.trim(),
            validity: draft.validity || '',
            notes: draft.formalNotes.trim()
          }
        : null,
      pragma: hasPragma
        ? {
            commitment: draft.commitment.trim(),
            burden: draft.burden.trim(),
            expectedChallenge: draft.expectedChallenge.trim(),
            criticalQuestions: questions,
            notes: draft.pragmaNotes.trim()
          }
        : null,
      dialecticalLogic: hasDialectical
        ? {
            strategy: draft.strategy.trim(),
            basisText: draft.basisText.trim(),
            note: draft.dialecticalNote.trim()
          }
        : null,
      ...conflicts
    };
    onSave(next);
  };

  return (
    <div className="kr-argument__editor" aria-label={`编辑镜片 ${step.id}`}>
      <p className="kr-argument__hint">
        正在编辑 <b>{step.id}</b> 的三副镜片。只填写有依据的内容；原文中没有明说的前提必须标为“还原前提（非原文）”。
        保存后该步骤会重置为待审阅，并清除形式逻辑人工确认。
      </p>

      <fieldset className="kr-argument__lens-edit-group">
        <legend>形式逻辑</legend>
        {draft.premises.length === 0 ? <p className="kr-argument__hint">尚未列前提；可添加原文前提或还原前提。</p> : null}
        {draft.premises.map((premise, index) => (
          <div key={index} className="kr-argument__premise-edit">
            <div className="kr-argument__grid2">
              <label className="kr-argument__field">
                <span>前提 {index + 1} 文本</span>
                <input value={premise.text} onChange={(event) => updatePremise(index, { text: event.target.value })} aria-label={`前提 ${index + 1} 文本`} />
              </label>
              <label className="kr-argument__field">
                <span>前提 {index + 1} 来源</span>
                <select
                  aria-label={`前提 ${index + 1} 来源`}
                  value={premise.source}
                  onChange={(event) => updatePremise(index, { source: event.target.value as PremiseDraft['source'] })}
                >
                  <option value="">未标</option>
                  <option value="stated">原文明说（stated）</option>
                  <option value="reconstructed">还原前提（reconstructed，非原文）</option>
                </select>
              </label>
              <label className="kr-argument__field">
                <span>前提 {index + 1} 还原理由/备注</span>
                <input value={premise.rationale} onChange={(event) => updatePremise(index, { rationale: event.target.value })} aria-label={`前提 ${index + 1} 理由`} />
              </label>
              <div className="kr-argument__field">
                <span>前提 {index + 1} 原文锚点</span>
                <span className="kr-argument__hint">{premise.anchor ? '保留原锚点（不随文字改写）' : '无原文锚点'}</span>
                <button
                  type="button"
                  className="kr-structure__btn is-quiet"
                  onClick={() => setDraft((prev) => ({ ...prev, premises: prev.premises.filter((_, i) => i !== index) }))}
                >
                  删除前提 {index + 1}
                </button>
              </div>
            </div>
          </div>
        ))}
        <div className="kr-argument__editor-actions">
          <button
            type="button"
            className="kr-structure__btn"
            onClick={() =>
              setDraft((prev) => ({
                ...prev,
                premises: [...prev.premises, { text: '', source: 'reconstructed', rationale: '' }]
              }))
            }
          >
            添加前提
          </button>
        </div>
        <div className="kr-argument__grid2">
          <label className="kr-argument__field">
            <span>结论</span>
            <input value={draft.conclusion} onChange={(event) => setDraft({ ...draft, conclusion: event.target.value })} aria-label="形式逻辑结论" />
          </label>
          <label className="kr-argument__field">
            <span>推理形式</span>
            <input value={draft.rule} onChange={(event) => setDraft({ ...draft, rule: event.target.value })} aria-label="形式逻辑推理形式" />
          </label>
          <label className="kr-argument__field">
            <span>有效性（人工标签，不做自动判定）</span>
            <select
              aria-label="形式逻辑有效性"
              value={draft.validity}
              onChange={(event) => setDraft({ ...draft, validity: event.target.value })}
            >
              <option value="">未标</option>
              <option value="valid">按形式规则有效（valid）</option>
              <option value="invalid">按形式规则无效（invalid）</option>
              <option value="indeterminate">不确定（indeterminate）</option>
              <option value="notFormalizable">难以形式化（notFormalizable）</option>
            </select>
          </label>
          <label className="kr-argument__field">
            <span>形式逻辑备注</span>
            <input value={draft.formalNotes} onChange={(event) => setDraft({ ...draft, formalNotes: event.target.value })} aria-label="形式逻辑备注" />
          </label>
        </div>
      </fieldset>

      <fieldset className="kr-argument__lens-edit-group">
        <legend>语用辩证法</legend>
        <div className="kr-argument__grid2">
          <label className="kr-argument__field">
            <span>立场承诺</span>
            <input value={draft.commitment} onChange={(event) => setDraft({ ...draft, commitment: event.target.value })} aria-label="语用立场承诺" />
          </label>
          <label className="kr-argument__field">
            <span>举证责任</span>
            <input value={draft.burden} onChange={(event) => setDraft({ ...draft, burden: event.target.value })} aria-label="语用举证责任" />
          </label>
          <label className="kr-argument__field">
            <span>预期质疑</span>
            <input
              value={draft.expectedChallenge}
              onChange={(event) => setDraft({ ...draft, expectedChallenge: event.target.value })}
              aria-label="语用预期质疑"
            />
          </label>
          <label className="kr-argument__field">
            <span>语用备注</span>
            <input value={draft.pragmaNotes} onChange={(event) => setDraft({ ...draft, pragmaNotes: event.target.value })} aria-label="语用备注" />
          </label>
        </div>
        <label className="kr-argument__field">
          <span>批评性问题（每行一条；追问视角，不自动判谬误）</span>
          <textarea
            rows={3}
            value={draft.criticalQuestions}
            onChange={(event) => setDraft({ ...draft, criticalQuestions: event.target.value })}
            aria-label="语用批评性问题"
          />
        </label>
      </fieldset>

      <fieldset className="kr-argument__lens-edit-group">
        <legend>辩证逻辑（可选）</legend>
        <div className="kr-argument__grid2">
          <label className="kr-argument__field">
            <span>策略视角</span>
            <input value={draft.strategy} onChange={(event) => setDraft({ ...draft, strategy: event.target.value })} aria-label="辩证策略视角" />
          </label>
          <label className="kr-argument__field">
            <span>原文依据</span>
            <input value={draft.basisText} onChange={(event) => setDraft({ ...draft, basisText: event.target.value })} aria-label="辩证原文依据" />
          </label>
          <label className="kr-argument__field">
            <span>说明</span>
            <input
              value={draft.dialecticalNote}
              onChange={(event) => setDraft({ ...draft, dialecticalNote: event.target.value })}
              aria-label="辩证说明"
            />
          </label>
        </div>
        <p className="kr-argument__hint">辩证逻辑仅作可选方法论视角记录，不作为真值或有效性判定；留空即不标注。</p>
      </fieldset>

      <fieldset className="kr-argument__lens-edit-group">
        <legend>镜片冲突 / 多读法（可选）</legend>
        <label className="kr-argument__field">
          <span>每行一条；以 JSON 对象/数组开头的行会保留结构，其余按文本记录</span>
          <textarea
            rows={2}
            value={draft.lensConflicts}
            onChange={(event) => setDraft({ ...draft, lensConflicts: event.target.value })}
            aria-label="镜片冲突"
          />
        </label>
        <p className="kr-argument__hint">并列记录不同镜片/解释之间的张力，不合成总评、不自动判真伪或谬误；留空即不记录。</p>
      </fieldset>

      <div className="kr-argument__editor-actions">
        <button type="button" className="kr-structure__btn is-primary" disabled={saving} onClick={save}>
          保存镜片修改
        </button>
        <button type="button" className="kr-structure__btn" disabled={saving} onClick={onCancel}>
          取消
        </button>
      </div>
    </div>
  );
}
