import { useEffect, useMemo, useRef, useState, type JSX } from 'react';
import type { ApiClient } from '@studianda/api-client';
import { WORD_ADDIN_TEMPLATE_AGENT_PROMPT } from '@studianda/shared';
import type {
  TypesetProfileDetail,
  TypesetProfileSummary,
  TypesetTemplateCapabilities,
  TypesetTemplateCoverField,
  TypesetTemplateDetail,
  TypesetTemplateSummary,
  WordAddinPickRequest,
  WordAddinTypesetApplyFlags
} from '@studianda/shared';
import { profileDiffRows } from './typeset-profile-diff.js';

const DEFAULT_POLL_MS = 400;
const HEADING_LEVELS = [1, 2, 3, 4, 5] as const;

const DEFAULT_APPLY: WordAddinTypesetApplyFlags = {
  pageSetup: true,
  body: true,
  heading1: true,
  heading2: true,
  heading3: true,
  heading4: true,
  heading5: true,
  caption: true,
  bibliography: true,
  headersOdd: false,
  headersEven: false,
  headersFirst: false,
  footersOdd: false,
  footersEven: false,
  footersFirst: false,
  pageNumbers: true,
  bibliographyFormat: true,
  cover: true
};

const CAPABILITY_KEYS: Array<keyof WordAddinTypesetApplyFlags> = [
  'pageSetup',
  'body',
  'heading1',
  'heading2',
  'heading3',
  'heading4',
  'heading5',
  'caption',
  'bibliography',
  'headersOdd',
  'headersEven',
  'headersFirst',
  'footersOdd',
  'footersEven',
  'footersFirst',
  'pageNumbers',
  'bibliographyFormat',
  'cover'
];

/** 模板能力 → 扁平勾选可用性（模板没有的字段直接置灰）。 */
function enabledFlags(capabilities: TypesetTemplateCapabilities | null): Record<string, boolean> {
  if (!capabilities) {
    const all: Record<string, boolean> = {};
    for (const key of CAPABILITY_KEYS) all[key] = true;
    return all;
  }
  const levels = new Set(capabilities.headingLevels);
  return {
    pageSetup: capabilities.pageSetup,
    body: capabilities.body,
    heading1: levels.has(1),
    heading2: levels.has(2),
    heading3: levels.has(3),
    heading4: levels.has(4),
    heading5: levels.has(5),
    caption: capabilities.caption,
    bibliography: capabilities.bibliography,
    headersOdd: capabilities.headersOdd,
    headersEven: capabilities.headersEven,
    headersFirst: capabilities.headersFirst,
    footersOdd: capabilities.footersOdd,
    footersEven: capabilities.footersEven,
    footersFirst: capabilities.footersFirst,
    pageNumbers: capabilities.pageNumbers,
    bibliographyFormat: capabilities.bibliographyFormat,
    cover: capabilities.cover
  };
}

/** 模板默认勾选：只勾模板真正提供的字段。 */
function flagsFromTemplate(detail: TypesetTemplateDetail | null): WordAddinTypesetApplyFlags {
  if (!detail) return { ...DEFAULT_APPLY };
  const levels = new Set(detail.capabilities.headingLevels);
  return {
    pageSetup: detail.capabilities.pageSetup,
    body: detail.capabilities.body,
    heading1: levels.has(1),
    heading2: levels.has(2),
    heading3: levels.has(3),
    heading4: levels.has(4),
    heading5: levels.has(5),
    caption: detail.capabilities.caption,
    bibliography: detail.capabilities.bibliography,
    headersOdd: detail.capabilities.headersOdd,
    headersEven: detail.capabilities.headersEven,
    headersFirst: detail.capabilities.headersFirst,
    footersOdd: detail.capabilities.footersOdd,
    footersEven: detail.capabilities.footersEven,
    footersFirst: detail.capabilities.footersFirst,
    pageNumbers: detail.capabilities.pageNumbers,
    bibliographyFormat: detail.capabilities.bibliographyFormat,
    cover: detail.capabilities.cover
  };
}

function flagsToApply(
  detail: TypesetTemplateDetail,
  flags: WordAddinTypesetApplyFlags
): TypesetTemplateDetail['apply'] {
  return {
    ...detail.apply,
    pageSetup: flags.pageSetup,
    styles: {
      body: flags.body,
      headingLevels: HEADING_LEVELS.filter((level) => flags[`heading${level}` as 'heading1']),
      caption: flags.caption,
      bibliography: flags.bibliography
    },
    headers: { odd: flags.headersOdd, even: flags.headersEven, first: flags.headersFirst },
    footers: { odd: flags.footersOdd, even: flags.footersEven, first: flags.footersFirst },
    pageNumbers: flags.pageNumbers,
    bibliographyFormat: flags.bibliographyFormat,
    cover: flags.cover
  };
}

/**
 * Word「排版库」面板：
 * - 左侧：导入（模板 .dotx/.dotm/.dot 或样例论文 .docx/.doc，一次导入长期使用）+ 模板卡片列表；
 * - 右侧：模板摘要、套用模式、封面（整页保留 + 识别到的文字字段）、分节映射、
 *   按模板实际能力勾选字段（没有的字段置灰）、实时预览用不到的预览省略。
 *
 * 应用由加载项完成（复制节 / 保真合并）；这里只负责选择、映射与回传。
 */
export function WordAddinTypesetLibraryOverlay({
  api,
  pollIntervalMs = DEFAULT_POLL_MS,
  onRequestActive
}: {
  api: ApiClient;
  pollIntervalMs?: number;
  onRequestActive?: (active: boolean) => void;
}): JSX.Element | null {
  const [request, setRequest] = useState<WordAddinPickRequest | null>(null);
  const [templates, setTemplates] = useState<TypesetTemplateSummary[]>([]);
  const [profiles, setProfiles] = useState<TypesetProfileSummary[]>([]);
  const [applyingProfileId, setApplyingProfileId] = useState('');
  const [profileDetailId, setProfileDetailId] = useState('');
  const [profileDetail, setProfileDetail] = useState<TypesetProfileDetail | null>(null);
  const [profileDiffBusy, setProfileDiffBusy] = useState(false);
  const [selectedId, setSelectedId] = useState('');
  const [detail, setDetail] = useState<TypesetTemplateDetail | null>(null);
  const [flags, setFlags] = useState<WordAddinTypesetApplyFlags>({ ...DEFAULT_APPLY });
  const [mode, setMode] = useState<'copy-sections' | 'merge'>('copy-sections');
  const [coverMode, setCoverMode] = useState<'none' | 'keep' | 'fill'>('none');
  const [coverValues, setCoverValues] = useState<Record<string, string>>({});
  const [sectionMap, setSectionMap] = useState<Record<number, number>>({});
  const [importPath, setImportPath] = useState('');
  const [nameDraft, setNameDraft] = useState('');
  const [notesDraft, setNotesDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [promptCopied, setPromptCopied] = useState(false);
  const activeIdRef = useRef<string | null>(null);
  const selectedIdRef = useRef('');
  const requestActiveRef = useRef(onRequestActive);
  useEffect(() => {
    requestActiveRef.current = onRequestActive;
  }, [onRequestActive]);

  function clearRequest(): void {
    const wasActive = activeIdRef.current !== null;
    activeIdRef.current = null;
    if (wasActive) requestActiveRef.current?.(false);
    setRequest(null);
    setError('');
    setNotice('');
  }

  async function reloadTemplates(): Promise<TypesetTemplateSummary[]> {
    try {
      const result = await api.listTypesetTemplates();
      const list = result.templates ?? [];
      setTemplates(list);
      return list;
    } catch {
      return [];
    }
  }

  /** 排版规格（P0 存下来的「文件 → 规格」结果）：按规格排版时物化成临时模板再套用。 */
  async function reloadProfiles(): Promise<void> {
    try {
      const result = await api.listTypesetProfiles();
      setProfiles(result.profiles ?? []);
    } catch {
      setProfiles([]);
    }
  }

  function defaultSectionMap(next: TypesetTemplateDetail, docSections: number[]): Record<number, number> {
    const templateCount = Math.max(next.sections.length, 1);
    const map: Record<number, number> = {};
    for (const [offset, index] of docSections.entries()) {
      map[index] = Math.min(offset + 1, templateCount);
    }
    return map;
  }

  async function selectTemplate(id: string): Promise<void> {
    setSelectedId(id);
    setDetail(null);
    setError('');
    if (!id) return;
    try {
      const next = await api.getTypesetTemplate(id);
      setDetail(next);
      setFlags(flagsFromTemplate(next));
      setCoverMode(
        next.capabilities.cover ? (mode === 'merge' ? 'keep' : 'none') : 'none'
      );
      setCoverValues((prev) => {
        const nextValues: Record<string, string> = {};
        const fields = [...next.cover.fields, ...(next.cover.textFields ?? [])];
        for (const field of fields) nextValues[field.key] = prev[field.key] ?? '';
        return nextValues;
      });
      const docSections = (request?.sections ?? []).map((section) => section.index);
      setSectionMap(defaultSectionMap(next, docSections.length > 0 ? docSections : [1]));
      setNameDraft(next.name);
      setNotesDraft(next.notes ?? '');
    } catch (selectError) {
      setError(selectError instanceof Error ? selectError.message : '读取模板失败');
    }
  }

  useEffect(() => {
    let cancelled = false;
    async function tick(): Promise<void> {
      try {
        const pending = await api.listWordAddinRequests('pending');
        if (cancelled) return;
        const next = pending.find((entry) => entry.kind === 'typeset-library') ?? null;
        if (!next) {
          if (activeIdRef.current) clearRequest();
          return;
        }
        if (activeIdRef.current === next.id) return;
        activeIdRef.current = next.id;
        setRequest(next);
        setMode('copy-sections');
        setCoverMode('none');
        setFlags({ ...DEFAULT_APPLY });
        setDetail(null);
        setSelectedId('');
        setError('');
        setNotice('');
        requestActiveRef.current?.(true);
        const list = await reloadTemplates();
        void reloadProfiles();
        const first = list[0];
        if (!cancelled && first) void selectTemplate(first.id);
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

  // AI 通过勘读 MCP 导入模板后，打开着的排版库自动刷新列表（无需手动重开窗口）。
  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);
  useEffect(() => {
    if (!request) return;
    const timer = window.setInterval(() => {
      void reloadTemplates().then((list) => {
        if (!selectedIdRef.current && list[0]) void selectTemplate(list[0].id);
      });
    }, 4000);
    return () => window.clearInterval(timer);
  }, [request?.id]);

  async function copyAgentPrompt(): Promise<void> {
    try {
      await navigator.clipboard.writeText(WORD_ADDIN_TEMPLATE_AGENT_PROMPT);
      setPromptCopied(true);
      setNotice('提示词已复制：发给支持勘读 MCP 的 AI 即可生成并导入模板。');
    } catch {
      setError('复制失败：请直接选中提示词文本框手动复制。');
    }
  }

  const enabled = useMemo(() => enabledFlags(detail?.capabilities ?? null), [detail]);
  const docSections = request?.sections ?? [];
  const templateSections = detail?.sections.length ?? 0;

  if (!request) return null;

  function toggle(key: keyof WordAddinTypesetApplyFlags): void {
    if (!enabled[key]) return;
    setFlags((prev) => ({ ...prev, [key]: !prev[key] }));
    setError('');
  }

  const headingValues = HEADING_LEVELS.map(
    (level) => flags[`heading${level}` as 'heading1']
  );
  const allHeadings = headingValues.every(Boolean);

  function toggleAllHeadings(next: boolean): void {
    setFlags((prev) => {
      const updated = { ...prev };
      for (const level of HEADING_LEVELS) {
        if (enabled[`heading${level}`]) updated[`heading${level}` as 'heading1'] = next;
      }
      return updated;
    });
  }

  async function importTemplate(): Promise<void> {
    const path = importPath.trim();
    if (!path) {
      setError('先填写模板或样例论文的本机路径（.dotx/.dotm/.dot/.docx/.doc）。');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const imported = await api.importTypesetTemplate({ path });
      await reloadTemplates();
      await selectTemplate(imported.id);
      setImportPath('');
      setNotice(`已导入：${imported.name}（只提取页面设置/样式/页眉页脚，原件只读保存）`);
    } catch (importError) {
      setError(importError instanceof Error ? importError.message : '导入模板失败');
    } finally {
      setBusy(false);
    }
  }

  async function saveMeta(): Promise<void> {
    if (!detail) return;
    setBusy(true);
    setError('');
    try {
      const updated = await api.updateTypesetTemplate(detail.id, {
        name: nameDraft.trim() || detail.name,
        notes: notesDraft,
        apply: flagsToApply(detail, flags)
      });
      setDetail({ ...detail, ...updated } as TypesetTemplateDetail);
      await reloadTemplates();
      setNotice('已保存名称/备注与默认勾选');
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : '保存模板失败');
    } finally {
      setBusy(false);
    }
  }

  async function removeTemplate(): Promise<void> {
    if (!detail) return;
    if (!window.confirm(`删除模板「${detail.name}」？库里的源文件副本会一起删除。`)) return;
    setBusy(true);
    setError('');
    try {
      await api.deleteTypesetTemplate(detail.id);
      setDetail(null);
      setSelectedId('');
      const list = await reloadTemplates();
      const first = list[0];
      if (first) await selectTemplate(first.id);
      setNotice('已删除模板');
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : '删除模板失败');
    } finally {
      setBusy(false);
    }
  }

  function coverReplacementList(): string[] {
    if (!detail || coverMode !== 'fill') return [];
    const replacements: string[] = [];
    for (const field of detail.cover.fields) {
      const value = (coverValues[field.key] ?? '').trim();
      if (value) replacements.push(`{{${field.key}}}=${value}`);
    }
    for (const field of detail.cover.textFields ?? []) {
      const value = (coverValues[field.key] ?? '').trim();
      if (value && field.current) replacements.push(`${field.current}=${value}`);
    }
    return replacements;
  }

  async function applyTemplate(): Promise<void> {
    if (!request || busy || !detail) {
      if (!detail) setError('先选择一个模板。');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const effectiveFlags = { ...flags };
      for (const key of CAPABILITY_KEYS) {
        if (!enabled[key]) effectiveFlags[key] = false;
      }
      const mappedShare =
        mode === 'copy-sections' && docSections.length > 0
          ? docSections.map((section) => sectionMap[section.index] ?? 0)
          : undefined;
      await api.completeWordAddinRequest(request.id, {
        templateId: detail.id,
        mode,
        apply: effectiveFlags,
        ...(coverMode !== 'none' ? { coverMode } : {}),
        ...(coverMode === 'fill' ? { coverReplacements: coverReplacementList() } : {}),
        ...(mappedShare ? { sectionMap: mappedShare } : {})
      });
      clearRequest();
    } catch (applyError) {
      setError(applyError instanceof Error ? applyError.message : '应用模板失败');
    } finally {
      setBusy(false);
    }
  }

  /** 差异预览：读取规格详情，与加载项带上来的「文档当前格式」逐项对比。 */
  async function toggleProfileDiff(profileId: string): Promise<void> {
    if (profileDetailId === profileId) {
      setProfileDetailId('');
      setProfileDetail(null);
      return;
    }
    setProfileDiffBusy(true);
    setError('');
    try {
      const detail = await api.getTypesetProfile(profileId);
      setProfileDetail(detail);
      setProfileDetailId(profileId);
    } catch (diffError) {
      setError(diffError instanceof Error ? diffError.message : '读取规格失败');
    } finally {
      setProfileDiffBusy(false);
    }
  }

  /**
   * 「按规格排版」：把规格物化成模板库条目，然后走和普通模板完全相同的完成通道
   * （Word 端复制节/复制样式 + 快照撤销）。用的是刚取回的 detail/capabilities，避免依赖异步 state。
   */
  async function applyProfile(profileId: string): Promise<void> {
    if (!request || busy) return;
    setBusy(true);
    setApplyingProfileId(profileId);
    setError('');
    setNotice('');
    try {
      const materialized = await api.materializeTypesetProfile(profileId);
      const next = await api.getTypesetTemplate(materialized.templateId);
      await reloadTemplates();
      setSelectedId(next.id);
      setDetail(next);
      const capabilityEnabled = enabledFlags(next.capabilities);
      const effectiveFlags = flagsFromTemplate(next);
      for (const key of CAPABILITY_KEYS) {
        if (!capabilityEnabled[key]) effectiveFlags[key] = false;
      }
      const sections = request.sections ?? [];
      const templateCount = Math.max(next.sections.length, 1);
      const mappedShare =
        sections.length > 0
          ? sections.map((_section, offset) => Math.min(offset + 1, templateCount))
          : undefined;
      await api.completeWordAddinRequest(request.id, {
        templateId: next.id,
        mode: 'copy-sections',
        apply: effectiveFlags,
        ...(mappedShare ? { sectionMap: mappedShare } : {})
      });
      clearRequest();
    } catch (applyError) {
      setError(applyError instanceof Error ? applyError.message : '按规格排版失败');
    } finally {
      setBusy(false);
      setApplyingProfileId('');
    }
  }

  async function cancel(): Promise<void> {    if (!request || busy) return;
    setBusy(true);
    try {
      await api.cancelWordAddinRequest(request.id);
    } catch {
      // 已过期/核心重启时忽略。
    } finally {
      setBusy(false);
      clearRequest();
    }
  }

  const coverFields: TypesetTemplateCoverField[] = detail
    ? [...detail.cover.fields, ...(detail.cover.textFields ?? [])]
    : [];
  const diffRows = profileDetail ? profileDiffRows(request?.currentFormat, profileDetail.profile) : [];
  const coverDetected = detail?.cover.detected === true || coverFields.length > 0;
  const coverModes: Array<{ value: 'none' | 'keep' | 'fill'; label: string; hint: string }> =
    mode === 'merge'
      ? [
          { value: 'keep', label: '保留模板整页封面', hint: '保真合并以模板为底稿，封面（含图片/表格）原样保留。' },
          { value: 'fill', label: '保留整页封面，并替换识别到的文字', hint: '只替换封面范围内识别到的文字，不影响正文。' }
        ]
      : [
          { value: 'none', label: '不处理封面', hint: '保留当前文档封面；只套用节与样式。' },
          { value: 'keep', label: '用模板第 1 节替换当前文档第 1 节', hint: '整页复制模板封面（含图片）；当前文档需要有 2 节以上。' },
          { value: 'fill', label: '整页替换 + 替换识别到的文字', hint: '先整页复制，再替换封面文字。' }
        ];

  return (
    <div className="kr-modal-backdrop">
      <div
        className="kr-modal kr-word-pick kr-word-library"
        role="dialog"
        aria-modal="true"
        aria-label="Word 排版库"
      >
        <header className="kr-tl__head">
          <div>
            <h2>排版库</h2>
            <p className="kr-muted">
              模板导入一次后长期复用：勾选要应用的字段、选分节映射与封面处理，再套用。源模板只读，不会被修改。
            </p>
          </div>
        </header>

        <div className="kr-tl__layout">
          <aside className="kr-tl__sidebar">
            <div className="kr-tl__import-card">
              <span className="kr-tl__label">导入模板 / 样例论文</span>
              <input
                value={importPath}
                onChange={(event) => setImportPath(event.target.value)}
                placeholder="例如 D:\学校模板.dotx 或 学校样例论文.docx"
                spellCheck={false}
              />
              <button type="button" onClick={() => void importTemplate()} disabled={busy}>
                导入到模板库
              </button>
              <p className="kr-tl__hint">
                支持 .dotx/.dotm/.dot 模板与 .docx/.doc 样例论文：只提取页面设置、样式与页眉页脚，
                不改动原文；原件只读保存。
              </p>
            </div>

            <details className="kr-tl__import-card kr-tl__agent-card">
              <summary>用 AI 生成模板（复制提示词给外部 AI）</summary>
              <p className="kr-tl__hint">
                把学校格式说明/模板/范文一起发给支持「勘读 MCP」的 AI，它会生成 .docx
                并直接导入这里；导入后列表会自动刷新。没有 MCP 的 AI 只能把提示词当参考。
              </p>
              <textarea
                className="kr-tl__prompt"
                readOnly
                rows={7}
                value={WORD_ADDIN_TEMPLATE_AGENT_PROMPT}
                onFocus={(event) => event.currentTarget.select()}
                spellCheck={false}
              />
              <div className="kr-tl__agent-actions">
                <button type="button" onClick={() => void copyAgentPrompt()} disabled={busy}>
                  {promptCopied ? '已复制，再复制' : '复制提示词'}
                </button>
                <button type="button" onClick={() => void reloadTemplates()} disabled={busy}>
                  刷新列表
                </button>
              </div>
            </details>

            <details className="kr-tl__import-card">
              <summary>按规格排版（来自排版规格库）</summary>
              <p className="kr-tl__hint">
                规格是「文件 → 参数」的结果：AI 用 MCP 的 typeset 工具从学校模板/范文/格式说明生成，
                或你在排版设置里保存的参数。这里把它物化成临时模板再套用当前文档
                （页面设置/正文/标题/页眉页脚/页码），套完可以用「撤销上次排版」还原。
              </p>
              {profiles.length === 0 ? (
                <p className="kr-tl__hint">
                  还没有排版规格。让支持「勘读 MCP」的 AI 对学校模板/说明调用 typeset 的
                  extract_profile / import_profile，规格就会出现在这里。
                </p>
              ) : (
                <ul className="kr-tl__profiles">
                  {profiles.map((profile) => (
                    <li key={profile.id} className="kr-tl__profile">
                      <button
                        type="button"
                        className={`kr-tl__profile-main${profileDetailId === profile.id ? ' is-active' : ''}`}
                        onClick={() => void toggleProfileDiff(profile.id)}
                        title="对比当前文档格式（差异预览）"
                        disabled={profileDiffBusy}
                      >
                        <span className="kr-tl__item-title">{profile.name}</span>
                        <span className="kr-tl__item-meta">
                          {profile.bodySizeHalfPt
                            ? `正文 ${profile.bodySizeHalfPt / 2}pt`
                            : '正文未识别'}
                          {profile.headingLevels.length > 0
                            ? ` · 标题 ${profile.headingLevels.length} 级`
                            : ' · 无标题'}
                          {profile.warningCount > 0 ? ` · ${profile.warningCount} 条提示` : ''}
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void applyProfile(profile.id)}
                      >
                        {applyingProfileId === profile.id ? '应用…' : '按规格排版'}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {profileDetail ? (
                <div className="kr-tl__diff">
                  <div className="kr-tl__diff-head">
                    <strong>差异预览：{profileDetail.name}</strong>
                    <button
                      type="button"
                      onClick={() => {
                        setProfileDetailId('');
                        setProfileDetail(null);
                      }}
                    >
                      关闭
                    </button>
                  </div>
                  {request?.currentFormat ? (
                    diffRows.length > 0 ? (
                      <table className="kr-tl__diff-table">
                        <thead>
                          <tr>
                            <th>项目</th>
                            <th>当前文档</th>
                            <th>套用后</th>
                          </tr>
                        </thead>
                        <tbody>
                          {diffRows.map((row) => (
                            <tr key={row.label} className={row.changed ? 'is-changed' : ''}>
                              <td>{row.label}</td>
                              <td>{row.current}</td>
                              <td>{row.target}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    ) : (
                      <p className="kr-tl__hint">规格里没有可对比的参数。</p>
                    )
                  ) : (
                    <p className="kr-tl__hint">
                      当前 Word 加载项没有带上文档格式快照（旧版加载项）：无法显示「当前 vs 规格」，
                      可以直接按规格排版；更新加载项后这里会显示差异。
                    </p>
                  )}
                  {profileDetail.profile.warnings.length > 0 ? (
                    <p className="kr-tl__hint">
                      未解析/不套用：{profileDetail.profile.warnings.join('；')}
                    </p>
                  ) : null}
                </div>
              ) : null}
              <button type="button" onClick={() => void reloadProfiles()} disabled={busy}>
                刷新规格
              </button>
            </details>

            <div className="kr-tl__list" role="listbox" aria-label="模板库">
              {templates.map((template) => (
                <button
                  key={template.id}
                  type="button"
                  role="option"
                  aria-selected={selectedId === template.id}
                  className={`kr-tl__item${selectedId === template.id ? ' is-active' : ''}`}
                  onClick={() => void selectTemplate(template.id)}
                >
                  <span className="kr-tl__item-title">{template.name}</span>
                  <span className="kr-tl__item-meta">
                    {template.sectionCount} 节 · 封面 {template.coverFieldCount} 项 ·{' '}
                    {template.hasPageNumbers ? '有页码' : '无页码'}
                  </span>
                  <span className="kr-tl__item-file">{template.sourceFileName}</span>
                </button>
              ))}
              {templates.length === 0 ? (
                <p className="kr-tl__hint">模板库还是空的：先在上面的输入框填写本机路径并导入。</p>
              ) : null}
            </div>
          </aside>

          <main className="kr-tl__main">
            {detail ? (
              <>
                <section className="kr-tl__card kr-tl__summary">
                  <div className="kr-tl__summary-main">
                    <h3>{detail.name}</h3>
                    <p className="kr-tl__meta">
                      来源：{detail.source.fileName} · 导入 {new Date(detail.source.importedAt).toLocaleString()} ·{' '}
                      {detail.sections.length} 节 · {detail.styles.length} 个段落样式
                      {detail.headingStyles.length > 0
                        ? ` · 标题样式：${detail.headingStyles.join('、')}`
                        : ' · 未识别到标题样式'}
                    </p>
                  </div>
                  <div className="kr-tl__summary-actions">
                    <button type="button" onClick={() => void saveMeta()} disabled={busy}>
                      保存名称/备注
                    </button>
                    <button type="button" onClick={() => void removeTemplate()} disabled={busy}>
                      删除模板
                    </button>
                  </div>
                </section>

                <section className="kr-tl__card">
                  <h4 className="kr-tl__card-title">① 套用模式</h4>
                  <div className="kr-tl__modes">
                    <label className={`kr-tl__mode${mode === 'copy-sections' ? ' is-active' : ''}`}>
                      <input
                        type="radio"
                        checked={mode === 'copy-sections'}
                        onChange={() => {
                          setMode('copy-sections');
                          if (coverMode === 'keep' || coverMode === 'fill') setCoverMode('none');
                        }}
                      />
                      <span>
                        <strong>复制节到当前文档</strong>
                        <small>把模板的页面设置/页眉页脚/样式复制到当前文档，正文文字不变。适合已有草稿。</small>
                      </span>
                    </label>
                    <label className={`kr-tl__mode${mode === 'merge' ? ' is-active' : ''}`}>
                      <input
                        type="radio"
                        checked={mode === 'merge'}
                        onChange={() => {
                          setMode('merge');
                          if (detail.capabilities.cover) setCoverMode('keep');
                        }}
                      />
                      <span>
                        <strong>以模板为底稿合并正文（保真）</strong>
                        <small>在模板副本上生成新文档：封面、分节、页眉页脚原样保留，当前正文插入模板的 {'{{正文}}'} 位置。源文件不改。</small>
                      </span>
                    </label>
                  </div>
                  {mode === 'merge' ? (
                    <p className="kr-tl__hint">
                      正文插入位置：
                      {detail.bodyPlaceholder.found
                        ? '模板里的 {{正文}} 占位符'
                        : '模板没有 {{正文}} 占位符，正文会追加到模板末尾（建议在模板正文起始处加一行 {{正文}}）'}
                    </p>
                  ) : null}
                </section>

                <section className="kr-tl__card">
                  <h4 className="kr-tl__card-title">② 封面</h4>
                  {coverDetected ? (
                    <>
                      <p className="kr-tl__meta">
                        识别到封面（第 1 节）：{detail.cover.fields.length} 个 {'{{占位符}}'}、
                        {(detail.cover.textFields ?? []).length} 个纯文本字段。
                      </p>
                      <div className="kr-tl__cover-modes">
                        {coverModes.map((option) => (
                          <label
                            key={option.value}
                            className={`kr-tl__mode${coverMode === option.value ? ' is-active' : ''}`}
                          >
                            <input
                              type="radio"
                              checked={coverMode === option.value}
                              onChange={() => setCoverMode(option.value)}
                            />
                            <span>
                              <strong>{option.label}</strong>
                              <small>{option.hint}</small>
                            </span>
                          </label>
                        ))}
                      </div>
                      {coverMode === 'fill' ? (
                        <div className="kr-tl__cover-fields">
                          {coverFields.map((field) => (
                            <label key={field.key} className="kr-tl__field">
                              <span>
                                {field.label}
                                {field.source === 'label' && field.current
                                  ? `（模板里是「${field.current}」）`
                                  : ''}
                              </span>
                              <input
                                value={coverValues[field.key] ?? ''}
                                onChange={(event) =>
                                  setCoverValues((prev) => ({
                                    ...prev,
                                    [field.key]: event.target.value
                                  }))
                                }
                                placeholder={
                                  field.source === 'label'
                                    ? `留空则保留「${field.current ?? ''}」`
                                    : '留空则保留占位符'
                                }
                                maxLength={120}
                              />
                            </label>
                          ))}
                        </div>
                      ) : null}
                      {detail.cover.previewText ? (
                        <details className="kr-tl__cover-preview">
                          <summary>查看识别到的封面文字</summary>
                          <pre>{detail.cover.previewText.slice(0, 600)}</pre>
                        </details>
                      ) : null}
                    </>
                  ) : (
                    <p className="kr-tl__hint">
                      没有识别到封面。模板首页可以写学校名称/姓名/学号等封面文字，或用 {'{{学校名称}}'}{' '}
                      占位符；保真合并时模板首页会整页保留。
                    </p>
                  )}
                </section>

                <section className="kr-tl__card">
                  <h4 className="kr-tl__card-title">③ 分节映射（当前文档 → 模板）</h4>
                  {mode === 'merge' ? (
                    <p className="kr-tl__hint">
                      保真合并使用模板自己的分节结构，不需要映射：正文统一插入 {'{{正文}}'} 位置。
                    </p>
                  ) : docSections.length === 0 ? (
                    <p className="kr-tl__hint">当前文档没有可读取的分节信息，将按顺序套用模板前几节。</p>
                  ) : (
                    <>
                      <p className="kr-tl__meta">
                        当前文档 {docSections.length} 节、模板 {templateSections} 节。给每一节选它要套用的模板节，
                        「不套用」表示这一节保持原样。
                      </p>
                      <div className="kr-tl__map-actions">
                        <button
                          type="button"
                          onClick={() =>
                            setSectionMap(defaultSectionMap(detail, docSections.map((section) => section.index)))
                          }
                        >
                          按顺序
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const map: Record<number, number> = {};
                            for (const section of docSections) map[section.index] = 1;
                            setSectionMap(map);
                          }}
                        >
                          全部用模板第 1 节
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const map: Record<number, number> = {};
                            for (const section of docSections) map[section.index] = 0;
                            setSectionMap(map);
                          }}
                        >
                          全部不套用
                        </button>
                      </div>
                      <div className="kr-tl__map">
                        {docSections.map((section) => (
                          <div className="kr-tl__map-row" key={section.index}>
                            <span className="kr-tl__map-doc">
                              <strong>第 {section.index} 节</strong>
                              {section.startPage ? ` · 第 ${section.startPage} 页起` : ''}
                              {section.previewText ? (
                                <small>
                                  {section.firstStyle ? `［${section.firstStyle}］` : ''}
                                  {section.previewText}
                                </small>
                              ) : null}
                            </span>
                            <select
                              value={sectionMap[section.index] ?? 0}
                              onChange={(event) =>
                                setSectionMap((prev) => ({
                                  ...prev,
                                  [section.index]: Number(event.target.value)
                                }))
                              }
                              aria-label={`第 ${section.index} 节套用的模板节`}
                            >
                              <option value={0}>不套用</option>
                              {Array.from({ length: templateSections }, (_, index) => index + 1).map(
                                (index) => (
                                  <option key={index} value={index}>
                                    模板第 {index} 节
                                  </option>
                                )
                              )}
                            </select>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </section>

                <section className="kr-tl__card">
                  <h4 className="kr-tl__card-title">④ 要应用的字段（模板没有的字段已置灰）</h4>
                  <div className="kr-tl__checks">
                    <label className={!enabled.pageSetup ? 'is-disabled' : undefined}>
                      <input
                        type="checkbox"
                        checked={flags.pageSetup}
                        disabled={!enabled.pageSetup}
                        onChange={() => toggle('pageSetup')}
                      />
                      <span>页面设置（纸张/页边距/装订线）</span>
                    </label>
                    <label className={!enabled.body ? 'is-disabled' : undefined}>
                      <input
                        type="checkbox"
                        checked={flags.body}
                        disabled={!enabled.body}
                        onChange={() => toggle('body')}
                      />
                      <span>正文样式（正文/Normal）</span>
                    </label>
                    <label className={!enabled.caption ? 'is-disabled' : undefined}>
                      <input
                        type="checkbox"
                        checked={flags.caption}
                        disabled={!enabled.caption}
                        onChange={() => toggle('caption')}
                      />
                      <span>题注样式</span>
                    </label>
                    <label className={!enabled.bibliography ? 'is-disabled' : undefined}>
                      <input
                        type="checkbox"
                        checked={flags.bibliography}
                        disabled={!enabled.bibliography}
                        onChange={() => toggle('bibliography')}
                      />
                      <span>参考文献样式</span>
                    </label>
                    <label className={!enabled.bibliographyFormat ? 'is-disabled' : undefined}>
                      <input
                        type="checkbox"
                        checked={flags.bibliographyFormat}
                        disabled={!enabled.bibliographyFormat}
                        onChange={() => toggle('bibliographyFormat')}
                      />
                      <span>参考文献格式（悬挂缩进等）</span>
                    </label>
                  </div>
                  <div className="kr-tl__heading-block">
                    <label className="kr-tl__heading-all">
                      <input
                        type="checkbox"
                        checked={allHeadings}
                        onChange={(event) => toggleAllHeadings(event.target.checked)}
                      />
                      <span>标题样式（全选 1–5 级）</span>
                    </label>
                    <div className="kr-tl__heading-levels">
                      {HEADING_LEVELS.map((level) => {
                        const available = enabled[`heading${level}`];
                        return (
                          <label key={level} className={!available ? 'is-disabled' : undefined}>
                            <input
                              type="checkbox"
                              checked={flags[`heading${level}` as 'heading1']}
                              disabled={!available}
                              onChange={() => toggle(`heading${level}` as 'heading1')}
                            />
                            <span>{level} 级标题</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                  <div className="kr-tl__checks">
                    {(
                      [
                        ['headersOdd', '页眉（奇数页）'],
                        ['headersEven', '页眉（偶数页）'],
                        ['headersFirst', '页眉（首页）'],
                        ['footersOdd', '页脚（奇数页）'],
                        ['footersEven', '页脚（偶数页）'],
                        ['footersFirst', '页脚（首页）'],
                        ['pageNumbers', '页码格式（样式/起始页）']
                      ] as Array<[keyof WordAddinTypesetApplyFlags, string]>
                    ).map(([key, label]) => (
                      <label key={key} className={!enabled[key] ? 'is-disabled' : undefined}>
                        <input
                          type="checkbox"
                          checked={flags[key]}
                          disabled={!enabled[key]}
                          onChange={() => toggle(key)}
                        />
                        <span>{label}</span>
                      </label>
                    ))}
                  </div>
                </section>

                <section className="kr-tl__card">
                  <h4 className="kr-tl__card-title">模板信息</h4>
                  <div className="kr-tl__grid">
                    <label className="kr-tl__field">
                      <span>名称</span>
                      <input value={nameDraft} onChange={(event) => setNameDraft(event.target.value)} maxLength={80} />
                    </label>
                    <label className="kr-tl__field">
                      <span>备注</span>
                      <input value={notesDraft} onChange={(event) => setNotesDraft(event.target.value)} maxLength={200} />
                    </label>
                  </div>
                  {detail.warnings.length > 0 ? (
                    <p className="kr-tl__hint">解析提示：{detail.warnings.join('；')}</p>
                  ) : null}
                </section>
              </>
            ) : (
              <p className="kr-tl__hint">从左侧选择一个模板。</p>
            )}
          </main>
        </div>

        {notice ? <p className="kr-word-typeset__notice">{notice}</p> : null}
        {error ? <p className="kr-modal__error">{error}</p> : null}

        <footer className="kr-tl__footer">
          <button type="button" onClick={() => void cancel()} disabled={busy}>
            取消
          </button>
          <button
            type="button"
            className="kr-tl__primary"
            onClick={() => void applyTemplate()}
            disabled={busy || !detail}
          >
            应用到当前文档
          </button>
        </footer>
      </div>
    </div>
  );
}
