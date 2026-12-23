import { useEffect, useRef, useState, type JSX } from 'react';
import type { ApiClient } from '@studianda/api-client';
import type { TypesetPreset, WordAddinPickRequest, WordAddinTypesetSettings } from '@studianda/shared';

const DEFAULT_POLL_MS = 400;
const TWIPS_PER_CM = 567;

const LINE_RULE_OPTIONS = [
  { value: 0, label: '单倍行距' },
  { value: 1, label: '1.5 倍行距' },
  { value: 2, label: '两倍行距' }
];

interface FormState {
  topCm: number;
  bottomCm: number;
  leftCm: number;
  rightCm: number;
  bodyPt: number;
  lineRule: number;
  indentChars: number;
  h1Pt: number;
  h2Pt: number;
  h3Pt: number;
  bibPt: number;
}

function fromSettings(settings: WordAddinTypesetSettings | undefined): FormState {
  const fallback: FormState = {
    topCm: 2.54,
    bottomCm: 2.54,
    leftCm: 3,
    rightCm: 2.5,
    bodyPt: 12,
    lineRule: 1,
    indentChars: 2,
    h1Pt: 16,
    h2Pt: 14,
    h3Pt: 12,
    bibPt: 10.5
  };
  if (!settings) return fallback;
  return {
    topCm: Math.round((settings.topMarginTw / TWIPS_PER_CM) * 100) / 100,
    bottomCm: Math.round((settings.bottomMarginTw / TWIPS_PER_CM) * 100) / 100,
    leftCm: Math.round((settings.leftMarginTw / TWIPS_PER_CM) * 100) / 100,
    rightCm: Math.round((settings.rightMarginTw / TWIPS_PER_CM) * 100) / 100,
    bodyPt: settings.bodySizeHalfPts / 2,
    lineRule: settings.bodyLineRule,
    indentChars: settings.bodyIndentChars,
    h1Pt: settings.heading1HalfPts / 2,
    h2Pt: settings.heading2HalfPts / 2,
    h3Pt: settings.heading3HalfPts / 2,
    bibPt: settings.bibliographyHalfPts / 2
  };
}

function toSettings(form: FormState): WordAddinTypesetSettings {
  return {
    topMarginTw: Math.round(form.topCm * TWIPS_PER_CM),
    bottomMarginTw: Math.round(form.bottomCm * TWIPS_PER_CM),
    leftMarginTw: Math.round(form.leftCm * TWIPS_PER_CM),
    rightMarginTw: Math.round(form.rightCm * TWIPS_PER_CM),
    bodySizeHalfPts: Math.round(form.bodyPt * 2),
    bodyLineRule: form.lineRule,
    bodyIndentChars: Math.round(form.indentChars),
    heading1HalfPts: Math.round(form.h1Pt * 2),
    heading2HalfPts: Math.round(form.h2Pt * 2),
    heading3HalfPts: Math.round(form.h3Pt * 2),
    bibliographyHalfPts: Math.round(form.bibPt * 2)
  };
}

/** 把「说明文档识别结果」里识别到的字段合并进当前表单，未识别到的保持用户输入。 */
function mergePartial(form: FormState, partial: Partial<WordAddinTypesetSettings>): FormState {
  const next = { ...form };
  if (partial.topMarginTw !== undefined) next.topCm = Math.round((partial.topMarginTw / TWIPS_PER_CM) * 100) / 100;
  if (partial.bottomMarginTw !== undefined) next.bottomCm = Math.round((partial.bottomMarginTw / TWIPS_PER_CM) * 100) / 100;
  if (partial.leftMarginTw !== undefined) next.leftCm = Math.round((partial.leftMarginTw / TWIPS_PER_CM) * 100) / 100;
  if (partial.rightMarginTw !== undefined) next.rightCm = Math.round((partial.rightMarginTw / TWIPS_PER_CM) * 100) / 100;
  if (partial.bodySizeHalfPts !== undefined) next.bodyPt = partial.bodySizeHalfPts / 2;
  if (partial.bodyLineRule !== undefined) next.lineRule = partial.bodyLineRule;
  if (partial.bodyIndentChars !== undefined) next.indentChars = partial.bodyIndentChars;
  if (partial.heading1HalfPts !== undefined) next.h1Pt = partial.heading1HalfPts / 2;
  if (partial.heading2HalfPts !== undefined) next.h2Pt = partial.heading2HalfPts / 2;
  if (partial.heading3HalfPts !== undefined) next.h3Pt = partial.heading3HalfPts / 2;
  if (partial.bibliographyHalfPts !== undefined) next.bibPt = partial.bibliographyHalfPts / 2;
  return next;
}

/**
 * Word「排版设置」面板：页边距 / 正文字号与行距 / 标题字号 / 参考文献字号。
 *
 * 加载项把文档当前值带上来（twips / half-points 整数），这里显示成 cm / pt，
 * 用户改完后一次性写回；Word 端只改样式与页面设置，不动正文、引文与参考文献文字。
 */
export function WordAddinTypesetOverlay({
  api,
  pollIntervalMs = DEFAULT_POLL_MS,
  onRequestActive
}: {
  api: ApiClient;
  pollIntervalMs?: number;
  onRequestActive?: (active: boolean) => void;
}): JSX.Element | null {
  const [request, setRequest] = useState<WordAddinPickRequest | null>(null);
  const [form, setForm] = useState<FormState>(fromSettings(undefined));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [presets, setPresets] = useState<TypesetPreset[]>([]);
  const [selectedPresetId, setSelectedPresetId] = useState('');
  const [presetName, setPresetName] = useState('');
  const [presetBusy, setPresetBusy] = useState(false);
  const [inspectPath, setInspectPath] = useState('');
  const [inspectBusy, setInspectBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const activeIdRef = useRef<string | null>(null);
  const requestActiveRef = useRef(onRequestActive);
  useEffect(() => {
    requestActiveRef.current = onRequestActive;
  }, [onRequestActive]);

  useEffect(() => {
    let cancelled = false;
    void api
      .listTypesetPresets()
      .then((result) => {
        if (!cancelled) setPresets(result.presets ?? []);
      })
      .catch(() => {
        // 预设接口不可用时面板仍可手动填写。
      });
    return () => {
      cancelled = true;
    };
  }, [api]);

  async function reloadPresets(): Promise<void> {
    try {
      const result = await api.listTypesetPresets();
      setPresets(result.presets ?? []);
    } catch {
      // 忽略：面板仍可手动填写。
    }
  }

  function clearRequest(): void {
    const wasActive = activeIdRef.current !== null;
    activeIdRef.current = null;
    if (wasActive) requestActiveRef.current?.(false);
    setRequest(null);
    setError('');
  }

  useEffect(() => {
    let cancelled = false;
    async function tick(): Promise<void> {
      try {
        const pending = await api.listWordAddinRequests('pending');
        if (cancelled) return;
        const next = pending.find((entry) => entry.kind === 'typeset-settings') ?? null;
        if (!next) {
          if (activeIdRef.current) clearRequest();
          return;
        }
        if (activeIdRef.current === next.id) return;
        activeIdRef.current = next.id;
        setRequest(next);
        setForm(fromSettings(next.typeset));
        requestActiveRef.current?.(true);
        setError('');
      } catch {
        // 轮询失败不打扰用户，下个 tick 再试。
      }
    }
    void tick();
    const timer = window.setInterval(() => void tick(), pollIntervalMs);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [api, pollIntervalMs]);

  if (!request) return null;

  function setNumber(key: keyof FormState, value: string): void {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return;
    setForm((prev) => ({ ...prev, [key]: parsed }));
    setError('');
  }

  async function submit(): Promise<void> {
    if (!request || busy) return;
    if (form.topCm < 0.5 || form.bottomCm < 0.5 || form.leftCm < 0.5 || form.rightCm < 0.5) {
      setError('页边距不能小于 0.5cm。');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api.completeWordAddinRequest(request.id, { typeset: toSettings(form) });
      clearRequest();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : '应用失败，请重试');
    } finally {
      setBusy(false);
    }
  }

  async function cancel(): Promise<void> {
    if (!request || busy) return;
    setBusy(true);
    try {
      await api.cancelWordAddinRequest(request.id);
    } catch {
      // 请求已过期/核心重启时取消也会失败，直接关掉面板即可。
    } finally {
      setBusy(false);
      clearRequest();
    }
  }

  function applyPreset(id: string): void {
    setSelectedPresetId(id);
    const preset = presets.find((entry) => entry.id === id);
    if (!preset) return;
    setForm(mergePartial(form, preset.settings));
    setNotice(`已套用预设：${preset.name}`);
    setError('');
  }

  async function savePreset(): Promise<void> {
    const name = presetName.trim();
    if (!name) {
      setError('先给预设起个名字（例如「XX大学硕士论文」）。');
      return;
    }
    setPresetBusy(true);
    setError('');
    try {
      const saved = await api.saveTypesetPreset({ name, settings: toSettings(form) });
      setPresetName('');
      await reloadPresets();
      setSelectedPresetId(saved.id);
      setNotice(`已保存预设：${saved.name}`);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : '保存预设失败，请重试');
    } finally {
      setPresetBusy(false);
    }
  }

  async function removePreset(): Promise<void> {
    if (!selectedPresetId) return;
    setPresetBusy(true);
    setError('');
    try {
      await api.deleteTypesetPreset(selectedPresetId);
      setSelectedPresetId('');
      await reloadPresets();
      setNotice('已删除预设');
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : '删除预设失败，请重试');
    } finally {
      setPresetBusy(false);
    }
  }

  async function inspectInstructions(): Promise<void> {
    const path = inspectPath.trim();
    if (!path) {
      setError('先填写格式说明文档的路径（.docx/.txt）。');
      return;
    }
    setInspectBusy(true);
    setError('');
    try {
      const result = await api.inspectTypesetInstructions(path);
      const found = Object.keys(result.settings ?? {}).length;
      if (found === 0) {
        setNotice('没有从这份说明里识别到排版参数，请手动填写或换一份 Word 版说明。');
        return;
      }
      setForm((prev) => mergePartial(prev, result.settings));
      setNotice(`已识别 ${found} 项参数：${(result.hints ?? []).slice(0, 3).join('；')}`);
    } catch (inspectError) {
      setError(inspectError instanceof Error ? inspectError.message : '读取说明文档失败');
    } finally {
      setInspectBusy(false);
    }
  }

  return (
    <div className="kr-modal-backdrop">
      <div
        className="kr-modal kr-word-pick kr-word-typeset"
        role="dialog"
        aria-modal="true"
        aria-label="Word 排版设置"
      >
        <p className="kr-muted">
          Word 里点了「排版设置」：调整页边距、正文/标题字号与行距、参考文献字号。只改样式与页面设置，
          不动正文、引文与参考文献文字。
        </p>

        <fieldset className="kr-word-typeset__group">
          <legend>预设</legend>
          <div className="kr-word-typeset__grid">
            <label>
              <span>套用已保存的预设</span>
              <select value={selectedPresetId} onChange={(event) => applyPreset(event.target.value)} disabled={presetBusy}>
                <option value="">（不套用）</option>
                {presets.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>保存当前参数为预设</span>
              <input
                value={presetName}
                onChange={(event) => setPresetName(event.target.value)}
                placeholder="例如 XX大学硕士论文"
                maxLength={60}
                disabled={presetBusy}
              />
            </label>
            <label>
              <span>&nbsp;</span>
              <button type="button" onClick={() => void savePreset()} disabled={presetBusy}>
                保存预设
              </button>
            </label>
            <label>
              <span>&nbsp;</span>
              <button type="button" onClick={() => void removePreset()} disabled={presetBusy || !selectedPresetId}>
                删除所选预设
              </button>
            </label>
          </div>
        </fieldset>

        <fieldset className="kr-word-typeset__group">
          <legend>从格式说明文档预填（.docx / .txt）</legend>
          <div className="kr-word-typeset__grid">
            <label>
              <span>说明文档路径</span>
              <input
                value={inspectPath}
                onChange={(event) => setInspectPath(event.target.value)}
                placeholder="例如 D:\学校格式说明.docx"
                spellCheck={false}
                disabled={inspectBusy}
              />
            </label>
            <label>
              <span>&nbsp;</span>
              <button type="button" onClick={() => void inspectInstructions()} disabled={inspectBusy}>
                {inspectBusy ? '读取中…' : '读取说明并预填'}
              </button>
            </label>
          </div>
          <p className="kr-word-typeset__hint">
            只做「尽力而为」的键值识别（页边距/字号/行距/首行缩进/标题/参考文献），识别到的字段会覆盖表单，
            没识别到的保留你当前填的值；PDF/.doc 说明请手动填写。
          </p>
        </fieldset>

        <fieldset className="kr-word-typeset__group">
          <legend>页边距（cm）</legend>
          <div className="kr-word-typeset__grid">
            <label>
              <span>上</span>
              <input type="number" min={0.5} max={5} step={0.1} value={form.topCm} onChange={(event) => setNumber('topCm', event.target.value)} />
            </label>
            <label>
              <span>下</span>
              <input type="number" min={0.5} max={5} step={0.1} value={form.bottomCm} onChange={(event) => setNumber('bottomCm', event.target.value)} />
            </label>
            <label>
              <span>左</span>
              <input type="number" min={0.5} max={7} step={0.1} value={form.leftCm} onChange={(event) => setNumber('leftCm', event.target.value)} />
            </label>
            <label>
              <span>右</span>
              <input type="number" min={0.5} max={5} step={0.1} value={form.rightCm} onChange={(event) => setNumber('rightCm', event.target.value)} />
            </label>
          </div>
        </fieldset>

        <fieldset className="kr-word-typeset__group">
          <legend>正文</legend>
          <div className="kr-word-typeset__grid">
            <label>
              <span>字号（pt）</span>
              <input type="number" min={8} max={48} step={0.5} value={form.bodyPt} onChange={(event) => setNumber('bodyPt', event.target.value)} />
            </label>
            <label>
              <span>行距</span>
              <select value={form.lineRule} onChange={(event) => setNumber('lineRule', event.target.value)}>
                {LINE_RULE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>首行缩进（字符）</span>
              <input type="number" min={0} max={4} step={1} value={form.indentChars} onChange={(event) => setNumber('indentChars', event.target.value)} />
            </label>
          </div>
        </fieldset>

        <fieldset className="kr-word-typeset__group">
          <legend>标题字号（pt）</legend>
          <div className="kr-word-typeset__grid">
            <label>
              <span>一级标题</span>
              <input type="number" min={8} max={48} step={0.5} value={form.h1Pt} onChange={(event) => setNumber('h1Pt', event.target.value)} />
            </label>
            <label>
              <span>二级标题</span>
              <input type="number" min={8} max={48} step={0.5} value={form.h2Pt} onChange={(event) => setNumber('h2Pt', event.target.value)} />
            </label>
            <label>
              <span>三级标题</span>
              <input type="number" min={8} max={48} step={0.5} value={form.h3Pt} onChange={(event) => setNumber('h3Pt', event.target.value)} />
            </label>
          </div>
        </fieldset>

        <fieldset className="kr-word-typeset__group">
          <legend>参考文献</legend>
          <div className="kr-word-typeset__grid">
            <label>
              <span>字号（pt）</span>
              <input type="number" min={7} max={48} step={0.5} value={form.bibPt} onChange={(event) => setNumber('bibPt', event.target.value)} />
            </label>
          </div>
        </fieldset>

        {notice ? <p className="kr-word-typeset__notice">{notice}</p> : null}
        {error ? <p className="kr-modal__error">{error}</p> : null}

        <div className="kr-modal__actions">
          <button type="button" onClick={() => void cancel()} disabled={busy}>
            取消
          </button>
          <button type="button" onClick={() => void submit()} disabled={busy}>
            应用到当前文档
          </button>
        </div>
      </div>
    </div>
  );
}
