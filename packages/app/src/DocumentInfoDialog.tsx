/**
 * 文献信息弹窗：阅读页直接改当前文献的标题、责任者、标签、类型与文件夹。
 *
 * 与文献库里的「重命名 / 编辑作者 / 编辑标签 / 编辑分类」是同一批字段，
 * 只是合并到一处，避免只为改一个标签先退回文献库。字段的落库由调用方拆分调用
 * Core 接口（见 `StudiandaApp` 的 `documentInfoMutation`）。
 *
 * 责任者采用 Zotero 式的多值列表（角色 + 姓/名或团体名），不再只有一个
 * 作者输入框：作者顺序即引用渲染顺序，`author` 文本只是作者角色的去规范化副本。
 */
import {
  CREATOR_ROLES,
  CREATOR_ROLE_LABELS,
  DOCUMENT_TYPE_OPTIONS,
  creatorDisplayName,
  creatorsToAuthorText,
  normalizeCreators,
  parseAuthorTextToCreators,
  type CreatorRole,
  type DocumentCreator,
  type DocumentDetail,
  type DocumentSummary,
  type FolderSummary
} from '@studianda/shared';
import { useEffect, useRef, useState, type JSX } from 'react';
import { onHostKeyDown } from '@studianda/ui';
import { appDialogs } from './dialogs.js';


/** 弹窗提交的草稿：全部是清洗后的最终值，调用方不再二次加工。 */
export interface DocumentInfoDraft {
  name: string;
  /**
   * 作者角色的展示文本（顿号分隔），由 `creators` 派生。
   *
   * 保留它是为了兼容仍只读 `author` 的旧调用方与列表展示；真源是 `creators`。
   */
  author: string;
  /** 题录责任者（作者/编辑/贡献者/审稿人/译者）；顺序即引用渲染顺序。 */
  creators: DocumentCreator[];
  /** 题录语言：'' = 未设置（自动识别）/ zh-CN / en-US。 */
  language: string;
  /** 发表年份（4 位数字文本）。 */
  year: string;
  /** 卷号（如 12 / Vol. 12）。 */
  volume: string;
  /** 期数（如 3 / 2024-3）。 */
  issue: string;
  /** 文献页码/起止页（如 123-145）。 */
  pageRange: string;
  /** 期刊 / 会议 / 出版社；空串 = 未知。 */
  publication: string;
  /** 图书出版地（GB/T 7714「出版地: 出版社」；期刊论文不用）；空串 = 未知。 */
  publisherPlace: string;
  /** DOI 或稳定标识；空串 = 未知。 */
  doi: string;
  /** 版本标注（如「中译本」「第 2 版」）；空串 = 未标注。 */
  versionLabel: string;
  tags: string[];
  docType: string;
  folderId: string;
}

export interface DocumentInfoDialogProps {
  document: DocumentSummary;
  folders: FolderSummary[];
  /** 调用方正在保存：按钮禁用，避免重复提交。 */
  saving: boolean;
  /** 调用方保存失败的原因；本地校验错误单独显示。 */
  error: string;
  onClose(): void;
  onSave(draft: DocumentInfoDraft): void;
  /**
   * 按 DOI 从 Crossref 补全题录（只补空/覆盖更低优先级来源，不覆盖手改/Zotero 值）。
   * 由调用方请求 Core 并刷新缓存；返回合并后的文献供弹窗刷新草稿字段。
   */
  onEnrichDoi?(doi: string): Promise<{
    ok: boolean;
    document?: DocumentDetail;
    appliedFields?: string[];
    message?: string;
  }>;
  /** 在系统文件管理器中定位这份 PDF（宿主不支持时传 undefined）。 */
  onRevealFile?(): void;
  /** 同一著作分组的全部成员（含当前文献）；未分组传空数组或省略。 */
  workMembers?: DocumentSummary[];
  /** 文献库全部文献：未分组时作为「合并为同一著作」的候选来源。 */
  allDocuments?: DocumentSummary[];
  /** 分组操作进行中：禁用建组/换主版本/移出/解散等按钮。 */
  workBusy?: boolean;
  /** 把组内某条文献设为主版本（组行展示的题录来自它）。 */
  onSetWorkPrimary?(documentId: string): void;
  /** 把组内某条文献移出著作分组（省略参数时由调用方按当前文献处理）。 */
  onRemoveFromWork?(documentId?: string): void;
  /** 解散整个著作分组（只清归属，不删文献）。 */
  onDissolveWork?(): void;
  /** 把当前文献与另一条文献合并为同一著作。 */
  onMergeIntoWork?(otherDocumentId: string): void;
}

/** 标签上限与 Core 的 setDocumentTags 校验保持一致：50 字、无控制字符。 */
const TAG_MAX_LENGTH = 50;
const CONTROL_CHARACTERS = /[\u0000-\u001f]/;
/**
 * 弹窗里的一行责任者：多带一个稳定 key。
 *
 * 删除/上移下移时如果直接用数组下标做 key，React 会把输入框的焦点与受控值
 * 错配到相邻行；`normalizeCreators` 只读取已知字段，保存时多余的 key 会被丢掉。
 */
type CreatorRow = DocumentCreator & { key: string };

let creatorRowSeq = 0;
function makeCreatorRow(creator: DocumentCreator): CreatorRow {
  creatorRowSeq += 1;
  return { ...creator, key: `creator-${creatorRowSeq}` };
}

/**
 * 导入旧文本时判断「这个人是否已在列表里」。
 *
 * 旧文本解析出来的是 literal + family 同值的条目，手工填写的是 family/given；
 * 两者在 `normalizeCreators` 里是不同键，所以这里按「角色 + 展示名」比较，
 * 否则点两次导入会得到「张三、张三」。
 */
function creatorIdentityKey(creator: DocumentCreator): string {
  return `${creator.role}\u0000${creatorDisplayName(creator).trim()}`;
}

/**
 * 责任者按常见引用样式大致会渲染成的姓名形态，给正在填写的行一个即时反馈。
 *
 * - 团体名：原样输出；
 * - 中文姓名：姓 + 名；
 * - 西文姓名：「姓 名首字母」，「姓, 名首字母.」。
 * 只是近似提示，实际排版以所选引用样式为准。
 */
export function creatorCitationShape(creator: DocumentCreator): string {
  const literal = (creator.literal ?? '').trim();
  if (literal) return literal;
  const family = (creator.family ?? '').trim();
  const given = (creator.given ?? '').trim();
  if (!family) return '';
  if (!given) return family;
  const cjk =
    /[\u3400-\u9fff\uf900-\ufaff]/.test(family) || /[\u3400-\u9fff\uf900-\ufaff]/.test(given);
  if (cjk) return family + given;
  const initials = given
    .split(/[\s\-]+/)
    .filter(Boolean)
    .map((part) => part[0]!.toUpperCase());
  if (initials.length === 0) return family;
  return (
    family +
    ' ' +
    initials.join(' ') +
    ' · APA：' +
    family +
    ', ' +
    initials.map((part) => part + '.').join(' ')
  );
}

export function DocumentInfoDialog({
  document,
  folders,
  saving,
  error,
  onClose,
  onSave,
  onEnrichDoi,
  onRevealFile,
  workMembers = [],
  allDocuments = [],
  workBusy = false,
  onSetWorkPrimary,
  onRemoveFromWork,
  onDissolveWork,
  onMergeIntoWork
}: DocumentInfoDialogProps): JSX.Element {
  const [name, setName] = useState(document.name);
  // 责任者真源是 document.creators；旧库/旧接口没有该字段时按 author 文本回填。
  const [creators, setCreators] = useState<CreatorRow[]>(() => {
    const initial =
      document.creators && document.creators.length > 0
        ? normalizeCreators(document.creators)
        : parseAuthorTextToCreators(document.author);
    return initial.map((creator) => makeCreatorRow(creator));
  });
  const [language, setLanguage] = useState<string>(document.language ?? '');
  const [year, setYear] = useState(document.year ?? '');
  const [volume, setVolume] = useState(document.volume ?? '');
  const [issue, setIssue] = useState(document.issue ?? '');
  const [pageRange, setPageRange] = useState(document.pageRange ?? '');
  const [publication, setPublication] = useState(document.publication ?? '');
  const [publisherPlace, setPublisherPlace] = useState(document.publisherPlace ?? '');
  const [doi, setDoi] = useState(document.doi ?? '');
  const [enriching, setEnriching] = useState(false);
  const [enrichMessage, setEnrichMessage] = useState('');
  const [versionLabel, setVersionLabel] = useState(document.versionLabel ?? '');
  const [tags, setTags] = useState<string[]>(() => [...document.tags]);
  const [tagInput, setTagInput] = useState('');
  const [docType, setDocType] = useState(document.docType ?? '');
  const [folderId, setFolderId] = useState(document.folderId ?? '');
  const [localError, setLocalError] = useState('');
  /** 未分组时选中的合并候选文献 id。 */
  const [mergeTargetId, setMergeTargetId] = useState('');
  /** 合并候选用自绘下拉（原生 select 的弹出列表会被最长文献名撑得过宽）。 */
  const [mergePickerOpen, setMergePickerOpen] = useState(false);
  const [mergeQuery, setMergeQuery] = useState('');
  const mergePickerRef = useRef<HTMLDivElement | null>(null);
  /** 责任者填写说明默认收起，避免占满弹窗（需要时再展开）。 */
  const [creatorsHintOpen, setCreatorsHintOpen] = useState(false);

  // 同一著作分组：以当前文献的 workId 为准过滤成员；未分组（workId 为空）时为空数组。
  const workId = (document.workId ?? '').trim();
  const workMemberList =
    workId === ''
      ? []
      : workMembers.filter((member) => (member.workId ?? '').trim() === workId);
  const grouped = workMemberList.length >= 2;
  const workVersionCount = Math.max(document.workDocumentCount ?? 0, workMemberList.length);
  // 合并候选只列未分组文献：已属于其它分组的文献需要先移出，createWork 会拒绝重复分组。
  const mergeCandidates = allDocuments.filter(
    (candidate) => candidate.id !== document.id && (candidate.workId ?? '').trim() === ''
  );
  const mergeTarget = mergeCandidates.find((candidate) => candidate.id === mergeTargetId) ?? null;
  const mergeQueryKey = mergeQuery.trim().toLowerCase();
  const filteredMergeCandidates =
    mergeQueryKey === ''
      ? mergeCandidates
      : mergeCandidates.filter((candidate) => {
          const haystack = [candidate.name, candidate.author, candidate.publication, candidate.year]
            .join(' ')
            .toLowerCase();
          return haystack.includes(mergeQueryKey);
        });
  /** 操作进行中（保存或分组请求）时禁用分组按钮，避免重复提交。 */
  const busy = saving || workBusy;
  /** 「添加责任者」默认作者角色；作者顺序直接决定引用里的姓名顺序。 */
  const addCreator = (): void => {
    setCreators((current) => [...current, makeCreatorRow({ family: '', role: 'author' })]);
    setLocalError('');
  };

  const updateCreator = (index: number, patch: Partial<DocumentCreator>): void => {
    setCreators((current) =>
      current.map((creator, position) => (position === index ? { ...creator, ...patch } : creator))
    );
    setLocalError('');
  };

  const removeCreator = (index: number): void => {
    setCreators((current) => current.filter((_, position) => position !== index));
    setLocalError('');
  };

  /** 上移/下移一位：作者顺序就是引用渲染顺序，不提供拖动以免和输入框冲突。 */
  const moveCreator = (index: number, direction: -1 | 1): void => {
    setCreators((current) => {
      const target = index + direction;
      if (target < 0 || target >= current.length) return current;
      const next = [...current];
      const moving = next[index];
      const displaced = next[target];
      if (!moving || !displaced) return current;
      next[index] = displaced;
      next[target] = moving;
      return next;
    });
    setLocalError('');
  };

  /**
   * 兼容入口：旧版只有 `author` 自由文本，按 `、；;` 拆分后一次性导入为作者。
   *
   * 不是主输入：导入后同样可以在列表里改角色、补姓/名或删改。
   */
  const importLegacyAuthors = (): void => {
    const parsed = parseAuthorTextToCreators(document.author);
    if (parsed.length === 0) return;
    const existing = new Set(creators.map((creator) => creatorIdentityKey(creator)));
    const incoming = parsed.filter((creator) => !existing.has(creatorIdentityKey(creator)));
    if (incoming.length === 0) return;
    setCreators((current) => [...current, ...incoming.map((creator) => makeCreatorRow(creator))]);
    setLocalError('');
  };

  useEffect(() => {
    return onHostKeyDown((event) => {
      if (event.key === 'Escape') onClose();
    });
  }, [onClose]);

  // 打开候选面板时把它滚进视野（面板靠近弹窗底部）。
  useEffect(() => {
    if (!mergePickerOpen) return;
    mergePickerRef.current?.scrollIntoView({ block: 'nearest' });
  }, [mergePickerOpen]);

  // 候选下拉：点面板外关闭（面板在弹窗内部，不用 portal）。
  useEffect(() => {
    if (!mergePickerOpen) return undefined;
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target as Node | null;
      if (target && mergePickerRef.current?.contains(target)) return;
      setMergePickerOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => window.removeEventListener('pointerdown', onPointerDown, true);
  }, [mergePickerOpen]);


  /** 校验并追加输入框里的标签；返回是否已加进草稿。 */
  const addTag = (): boolean => {
    const tag = tagInput.trim();
    if (!tag) return false;
    if (CONTROL_CHARACTERS.test(tag)) {
      setLocalError('标签不能包含控制字符。');
      return false;
    }
    if (tag.length > TAG_MAX_LENGTH) {
      setLocalError(`单个标签最多 ${TAG_MAX_LENGTH} 个字符。`);
      return false;
    }
    if (!tags.includes(tag)) setTags([...tags, tag]);
    setTagInput('');
    setLocalError('');
    return true;
  };

  const submit = (): void => {
    if (saving) return;
    const nextName = name.trim();
    if (!nextName) {
      setLocalError('标题不能为空。');
      return;
    }
    // 只填了「名」的行会被 normalizeCreators 丢掉（它要求姓或团体名至少一个），
    // 用户却以为已经保存；先明确报错，而不是静默丢人。
    const incompleteIndex = creators.findIndex((creator) => {
      const family = (creator.family ?? '').trim();
      const literal = (creator.literal ?? '').trim();
      const given = (creator.given ?? '').trim();
      return given !== '' && family === '' && literal === '';
    });
    if (incompleteIndex >= 0) {
      setLocalError(
        `第 ${incompleteIndex + 1} 位责任者填了「名」但缺少「姓」或团体名，请补全后再保存。`
      );
      return;
    }
    // 团体名是整条字面名：填了 literal 就以它为准，不把顺手填的姓/名一起存进库，
    // 否则清空团体名后旧的姓/名会「复活」成另一个人。
    const creatorsForSave = creators.map((creator) => {
      const literal = (creator.literal ?? '').trim();
      return literal ? { ...creator, family: literal, given: '' } : creator;
    });
    // 规范化在这里统一做一次：空行、重复行、超长字段都由与 Core 共用的函数处理。
    // author 文本只是作者角色的展示副本，旧调用方仍可读。
    const nextCreators = normalizeCreators(creatorsForSave);
    // 输入框里还没按 Enter 的标签也一起保存：避免用户以为填了就丢。
    const pendingTag = tagInput.trim();
    const nextTags = [...tags];
    if (pendingTag && !nextTags.includes(pendingTag)) {
      if (CONTROL_CHARACTERS.test(pendingTag) || pendingTag.length > TAG_MAX_LENGTH) {
        setLocalError(`单个标签最多 ${TAG_MAX_LENGTH} 个字符，且不能包含控制字符。`);
        return;
      }
      nextTags.push(pendingTag);
    }
    onSave({
      name: nextName,
      author: creatorsToAuthorText(nextCreators),
      creators: nextCreators,
      language,
      year: year.trim(),
      volume: volume.trim(),
      issue: issue.trim(),
      pageRange: pageRange.trim(),
      publication: publication.trim(),
      publisherPlace: publisherPlace.trim(),
      doi: doi.trim(),
      // versionLabel 与 Core 的 50 字上限保持一致；空串表示未标注。
      versionLabel: versionLabel.trim().slice(0, 50),
      tags: nextTags,
      docType,
      folderId
    });
  };

  const enrichFieldLabels: Record<string, string> = {
    name: '标题',
    author: '作者',
    creators: '责任者',
    publication: '期刊 / 出版社',
    publisherPlace: '出版地',
    year: '年份',
    volume: '卷',
    issue: '期',
    pageRange: '页码',
    docType: '文献类型',
    doi: 'DOI'
  };

  /** 按 DOI 联网补全：先由调用方请求 Core 合并落库，再用返回的文献刷新草稿字段。 */
  const enrichFromDoi = async (): Promise<void> => {
    if (!onEnrichDoi || enriching) return;
    const value = doi.trim();
    if (!value) {
      setLocalError('请先填写 DOI，再按 DOI 补全题录。');
      return;
    }
    setEnriching(true);
    setEnrichMessage('');
    setLocalError('');
    try {
      // 只发送 DOI；不收集或随请求发送用户邮箱。请求方仍用可识别的 Studianda User-Agent。
      const result = await onEnrichDoi(value);
      if (!result.ok || !result.document) {
        setEnrichMessage('补全失败：' + (result.message ?? '未知原因'));
        return;
      }
      const next = result.document;
      setName(next.name);
      const nextCreators =
        next.creators && next.creators.length > 0
          ? normalizeCreators(next.creators)
          : parseAuthorTextToCreators(next.author ?? '');
      setCreators(nextCreators.map((creator) => makeCreatorRow(creator)));
      setLanguage(next.language ?? '');
      setYear(next.year ?? '');
      setVolume(next.volume ?? '');
      setIssue(next.issue ?? '');
      setPageRange(next.pageRange ?? '');
      setPublication(next.publication ?? '');
      setPublisherPlace(next.publisherPlace ?? '');
      // 用户刚输入的 DOI 就是本次查询用的 DOI：即使库里原来是别的值，草稿也保留它，
      // 后续点保存会把手动改过的 DOI 一并写回。
      setDoi(value);
      setDocType(next.docType ?? '');
      const applied = result.appliedFields ?? [];
      setEnrichMessage(
        applied.length > 0
          ? '已从 Crossref 补全并写入文献库：' +
              applied.map((field) => enrichFieldLabels[field] ?? field).join('、') +
              '。可继续修改后点保存。'
          : 'Crossref 题录已与当前文献一致，没有需要补全的字段。'
      );
    } catch (error) {
      setEnrichMessage('补全失败：' + (error instanceof Error ? error.message : String(error)));
    } finally {
      setEnriching(false);
    }
  };

  /** 成员行副标题：版本标注 → 年份 → 出版社，全部为空时如实显示「版本」。 */
  const memberMetaText = (member: DocumentSummary): string => {
    const parts = [
      (member.versionLabel ?? '').trim(),
      (member.year ?? '').trim(),
      (member.publication ?? '').trim()
    ].filter(Boolean);
    return parts.length > 0 ? parts.join(' · ') : '版本';
  };

  /** 移出成员前确认；组内只剩 2 条时提醒分组会自动解散。 */
  const confirmRemoveMember = (member: DocumentSummary): boolean => {
    const tail =
      workMemberList.length <= 2 ? '移出后分组只剩 1 条，分组会自动解散。' : '';
    return appDialogs.confirm(
      `把《${member.name}》移出「同一著作」分组？文献本身、题录、批注与译文都保留。${tail}`
    );
  };

  /** 解散分组前确认：只解除「同一著作」关系，不删除任何文献内容。 */
  const confirmDissolveWork = (): boolean =>
    appDialogs.confirm(
      '解散「同一著作」分组？文献本身、题录、批注与译文都会保留，只是不再并列为同一著作的版本。'
    );

  /** 角色分组摘要：让「打开弹窗就能看清谁是什么角色」不依赖逐行看下拉。 */
  const creatorSummary = CREATOR_ROLES.map((role) => ({
    role,
    count: creators.filter((creator) => creator.role === role).length
  }))
    .filter((entry) => entry.count > 0)
    .map((entry) => `${CREATOR_ROLE_LABELS[entry.role]} ${entry.count}`)
    .join(' · ');

  return (
    <div
      className="kr-modal-backdrop"
      role="presentation"
      onPointerDown={(event) => {
        // 只在「在遮罩上按下」时关闭：从输入框内按下再拖到遮罩上释放不算点击外部，
        // 否则在年份/卷号等输入框里按住左滑会把弹窗关掉。
        if (event.target !== event.currentTarget) return;
        onClose();
      }}
    >
      <div
        className="kr-modal kr-modal--doc-info"
        role="dialog"
        aria-modal="true"
        aria-label="文献信息"
        onClick={(event) => event.stopPropagation()}
      >
        <h2>文献信息</h2>
        <p className="kr-muted" title={document.name}>
          {document.name}
        </p>
        <div className="kr-doc-info__body">
        <div className="kr-doc-info">
          <section className="kr-doc-info__section" aria-label="题录">
            <h3 className="kr-doc-info__section-title">题录</h3>
            <label className="kr-modal__field">
              标题
              <input
                autoFocus
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                  setLocalError('');
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    submit();
                  }
                }}
              />
            </label>
            <div className="kr-modal__field kr-doc-info__creators">
              <div className="kr-doc-info__creators-head">
                <span className="kr-doc-info__creators-title">
                  责任者
                  <button
                    type="button"
                    className="kr-doc-info__creators-hinttoggle"
                    aria-expanded={creatorsHintOpen}
                    onClick={() => setCreatorsHintOpen((open) => !open)}
                  >
                    {creatorsHintOpen ? '▾ 收起填写说明' : '▸ 填写说明'}
                  </button>
                </span>
                <span className="kr-doc-info__creators-summary" data-testid="creators-summary">
                  {creatorSummary || '还没有责任者'}
                </span>
              </div>
              {creatorsHintOpen ? (
                <p className="kr-doc-info__creators-hint">
                  角色与顺序决定参考文献的渲染；团体作者把机构名填到「团体/机构名」，
                  会按字面名引用并忽略姓/名。西文原名：姓 = Smith、名 = John（不要整名塞进姓栏）；
                  中译名同理：姓 = 史密斯、名 = 约翰，渲染成「史密斯约翰」；
                  复姓请把复姓整个写在「姓」栏（如 姓「欧阳」、名「修」）；
                  实在分不清，可整名填进「团体/机构名」或只填「姓」，两处都按字面原样输出。
                  每行下方的「参考文献形态」可核对是否填反。系统不按内置表猜姓名。
                </p>
              ) : null}
              {creators.length === 0 ? (
                <p className="kr-doc-info__empty">还没有责任者，点下方「添加责任者」。</p>
              ) : null}
              <ul className="kr-doc-info__creator-list" aria-label="责任者列表">
                {creators.map((creator, index) => (
                  <li className="kr-doc-info__creator" key={creator.key}>
                    <select
                      className="kr-doc-info__creator-role"
                      aria-label={`第 ${index + 1} 位责任者角色`}
                      value={creator.role}
                      onChange={(event) =>
                        updateCreator(index, { role: event.target.value as CreatorRole })
                      }
                    >
                      {CREATOR_ROLES.map((role) => (
                        <option key={role} value={role}>
                          {CREATOR_ROLE_LABELS[role]}
                        </option>
                      ))}
                    </select>
                    <input
                      className="kr-doc-info__creator-family"
                      aria-label={`第 ${index + 1} 位责任者姓`}
                      value={creator.family}
                      placeholder="姓（复姓请写全，如 欧阳）"
                      onChange={(event) => updateCreator(index, { family: event.target.value })}
                    />
                    <input
                      className="kr-doc-info__creator-given"
                      aria-label={`第 ${index + 1} 位责任者名`}
                      value={creator.given ?? ''}
                      placeholder="名（中文可填单字或双字名）"
                      onChange={(event) => updateCreator(index, { given: event.target.value })}
                    />
                    <div className="kr-doc-info__creator-actions">
                      <button
                        type="button"
                        className="kr-ghost"
                        aria-label={`第 ${index + 1} 位责任者互换姓与名`}
                        title="互换姓与名（填反后点这里纠正）"
                        disabled={
                          Boolean((creator.literal ?? '').trim()) ||
                          !(creator.family ?? '').trim() ||
                          !(creator.given ?? '').trim()
                        }
                        onClick={() =>
                          updateCreator(index, {
                            family: creator.given ?? '',
                            given: creator.family
                          })
                        }
                      >
                        ⇄
                      </button>
                      <button
                        type="button"
                        className="kr-ghost"
                        aria-label={`第 ${index + 1} 位责任者上移`}
                        title="上移（更靠前的作者先引用）"
                        disabled={index === 0}
                        onClick={() => moveCreator(index, -1)}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        className="kr-ghost"
                        aria-label={`第 ${index + 1} 位责任者下移`}
                        title="下移（更靠后的作者后引用）"
                        disabled={index === creators.length - 1}
                        onClick={() => moveCreator(index, 1)}
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        className="kr-ghost is-danger"
                        aria-label={`删除第 ${index + 1} 位责任者`}
                        title="删除这位责任者"
                        onClick={() => removeCreator(index)}
                      >
                        ×
                      </button>
                    </div>
                    <input
                      className="kr-doc-info__creator-literal"
                      aria-label={`第 ${index + 1} 位责任者团体/机构名`}
                      value={creator.literal ?? ''}
                      placeholder="团体/机构名（可选，填写后忽略姓/名）"
                      onChange={(event) => updateCreator(index, { literal: event.target.value })}
                    />
                    {creatorCitationShape(creator) ? (
                      <span
                        className="kr-doc-info__creator-preview"
                        style={{ gridColumn: '1 / -1' }}
                        title="按常见 GB/T 7714 与 APA 样式大致会渲染成的姓名形态；实际以所选引用样式为准"
                      >
                        参考文献形态（近似）：{creatorCitationShape(creator)}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
              <div className="kr-doc-info__creators-actions">
                <button type="button" className="kr-ghost" onClick={addCreator}>
                  添加责任者
                </button>
                {(document.author ?? '').trim() !== '' ? (
                  <button
                    type="button"
                    className="kr-ghost"
                    title={`把旧作者文本「${document.author}」拆成作者导入`}
                    onClick={importLegacyAuthors}
                  >
                    从旧「作者」文本导入
                  </button>
                ) : null}
              </div>
            </div>
            <label className="kr-modal__field">
              期刊 / 出版社
              <input
                value={publication}
                placeholder="如《示例期刊》/ 示例出版社（可留空）"
                onChange={(event) => setPublication(event.target.value)}
              />
            </label>
            <label className="kr-modal__field">
              出版地（图书类；期刊论文可留空）
              <input
                value={publisherPlace}
                placeholder="如 示例城 / 示例市（GB/T 7714 渲染为「出版地: 出版社」）"
                onChange={(event) => setPublisherPlace(event.target.value)}
              />
            </label>
            <label className="kr-modal__field">
              题录语言（影响引用的中英文术语；留空按题录文字自动识别）
              <select value={language} onChange={(event) => setLanguage(event.target.value)}>
                <option value="">自动识别（未设置）</option>
                <option value="zh-CN">中文</option>
                <option value="en-US">English</option>
              </select>
            </label>
            <div className="kr-doc-info__row kr-doc-info__row--three">
              <label className="kr-modal__field">
                发表年份
                <input
                  value={year}
                  placeholder="如 2024"
                  onChange={(event) => setYear(event.target.value)}
                />
              </label>
              <label className="kr-modal__field">
                卷号
                <input
                  value={volume}
                  placeholder="如 12 / Vol. 12"
                  onChange={(event) => setVolume(event.target.value)}
                />
              </label>
              <label className="kr-modal__field">
                期数
                <input
                  value={issue}
                  placeholder="如 3 / 2024-3"
                  onChange={(event) => setIssue(event.target.value)}
                />
              </label>
            </div>
            <div className="kr-doc-info__row">
              <label className="kr-modal__field">
                文献页码
                <input
                  value={pageRange}
                  placeholder="如 123-145"
                  onChange={(event) => setPageRange(event.target.value)}
                />
              </label>
              <label className="kr-modal__field">
                DOI / 标识
                <input
                  value={doi}
                  placeholder="如 10.1000/xyz123（可留空）"
                  onChange={(event) => setDoi(event.target.value)}
                />
              </label>
            </div>
            {onEnrichDoi ? (
              <div className="kr-doc-info__enrich">
                <button
                  type="button"
                  className="kr-ghost"
                  disabled={enriching || saving}
                  onClick={() => void enrichFromDoi()}
                  title="按 DOI 向 Crossref 查询并补全题录：只补空或覆盖更低优先级来源，不覆盖已手改或 Zotero 导入的值；只读取题录字段，不取摘要"
                >
                  {enriching ? '正在查询 Crossref…' : '按 DOI 从 Crossref 补全题录'}
                </button>
                <span className="kr-doc-info__enrich-hint">
                  数据来自 Crossref 公开题录（只取作者、刊名/出版社、出版地、年卷期页等题录字段，不取摘要）；只补空缺，不覆盖已手动填写或 Zotero 导入的值。
                </span>
                {enrichMessage ? (
                  <span className="kr-doc-info__enrich-status" role="status">
                    {enrichMessage}
                  </span>
                ) : null}
              </div>
            ) : null}
          </section>
          <section className="kr-doc-info__section" aria-label="分类">
            <h3 className="kr-doc-info__section-title">分类</h3>
            <div className="kr-doc-info__row">
              <label className="kr-modal__field">
                文献类型
                <select value={docType} onChange={(event) => setDocType(event.target.value)}>
                  <option value="">未分类</option>
                  {DOCUMENT_TYPE_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="kr-modal__field">
                所在文件夹
                <select value={folderId} onChange={(event) => setFolderId(event.target.value)}>
                  <option value="">未分类</option>
                  {folders.map((folder) => (
                    <option key={folder.id} value={folder.id}>
                      {folder.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="kr-modal__field">
              标签
              <div className="kr-tag-editor">
                <div className="kr-tag-editor__chips">
                  {tags.length === 0 ? (
                    <span className="kr-doc-info__empty">还没有标签</span>
                  ) : null}
                  {tags.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      title={`移除标签「${tag}」`}
                      aria-label={`移除标签 ${tag}`}
                      onClick={() => setTags((current) => current.filter((item) => item !== tag))}
                    >
                      {tag} ×
                    </button>
                  ))}
                </div>
                <div className="kr-tag-editor__input">
                  <input
                    value={tagInput}
                    placeholder="输入标签，按 Enter 添加"
                    aria-label="添加标签"
                    onChange={(event) => setTagInput(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        addTag();
                      }
                    }}
                  />
                  <button type="button" onClick={() => void addTag()}>
                    添加
                  </button>
                </div>
              </div>
            </div>
          </section>
        </div>
        <div className="kr-work-panel">
          <h3>{grouped ? `同一著作（${workVersionCount} 个版本）` : '同一著作'}</h3>
          <label className="kr-modal__field kr-work-panel__version">
            版本标注
            <input
              value={versionLabel}
              maxLength={50}
              placeholder="如 中译本 / 第 2 版 / 文字版（可留空）"
              onChange={(event) => setVersionLabel(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  submit();
                }
              }}
            />
          </label>
          {grouped ? (
            <>
              <p className="kr-work-panel__note">
                分组只表示这些文献是同一著作的不同版本/译本；题录、批注与译文各自独立，
                不会改动任何一条文献的内容。
              </p>
              <ul className="kr-work-members">
                {workMemberList.map((member) => (
                  <li className="kr-work-member" key={member.id}>
                    <div className="kr-work-member__main">
                      <span className="kr-work-member__title" title={member.name}>
                        {member.name}
                      </span>
                      <span className="kr-work-member__meta">{memberMetaText(member)}</span>
                    </div>
                    <div className="kr-work-member__actions">
                      {member.workPrimary ? (
                        <span className="kr-work-badge kr-work-badge--primary">主版本</span>
                      ) : (
                        <button
                          type="button"
                          className="kr-ghost"
                          disabled={busy}
                          onClick={() => onSetWorkPrimary?.(member.id)}
                        >
                          设为主版本
                        </button>
                      )}
                      <button
                        type="button"
                        className="kr-ghost is-danger"
                        disabled={busy}
                        onClick={() => {
                          if (confirmRemoveMember(member)) onRemoveFromWork?.(member.id);
                        }}
                      >
                        移出该著作
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
              <div className="kr-work-panel__actions">
                <button
                  type="button"
                  className="kr-ghost is-danger"
                  disabled={busy}
                  onClick={() => {
                    if (confirmDissolveWork()) onDissolveWork?.();
                  }}
                >
                  解散分组
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="kr-work-panel__note">
                与库内另一条文献合并为同一著作；题录、批注与译文仍各自独立。
              </p>
              {mergeCandidates.length === 0 ? (
                <p className="kr-work-panel__empty">库里没有可合并的其它文献。</p>
              ) : (
                <div className="kr-work-panel__merge">
                  <div className="kr-merge-picker" ref={mergePickerRef}>
                    <button
                      type="button"
                      className="kr-merge-picker__trigger"
                      aria-haspopup="listbox"
                      aria-expanded={mergePickerOpen}
                      disabled={busy}
                      onClick={() => {
                        setMergePickerOpen((open) => !open);
                        setMergeQuery('');
                      }}
                    >
                      <span className="kr-merge-picker__value">
                        {mergeTarget ? mergeTarget.name : '选择另一条文献…'}
                      </span>
                      <span className="kr-merge-picker__caret" aria-hidden="true">
                        ▾
                      </span>
                    </button>
                    {mergePickerOpen ? (
                      <div className="kr-merge-picker__panel">
                        <input
                          className="kr-merge-picker__search"
                          value={mergeQuery}
                          autoFocus
                          placeholder="搜索标题 / 作者 / 年份 / 期刊"
                          aria-label="搜索候选文献"
                          onChange={(event) => setMergeQuery(event.target.value)}
                        />
                        <ul
                          className="kr-merge-picker__list"
                          role="listbox"
                          aria-label="选择要合并为同一著作的文献"
                        >
                          {filteredMergeCandidates.length === 0 ? (
                            <li className="kr-merge-picker__empty">没有匹配的文献。</li>
                          ) : null}
                          {filteredMergeCandidates.map((candidate) => (
                            <li
                              key={candidate.id}
                              role="option"
                              aria-selected={candidate.id === mergeTargetId}
                            >
                              <button
                                type="button"
                                className={candidate.id === mergeTargetId ? 'is-selected' : ''}
                                title={candidate.name}
                                onClick={() => {
                                  setMergeTargetId(candidate.id);
                                  setMergePickerOpen(false);
                                  setMergeQuery('');
                                }}
                              >
                                <span className="kr-merge-picker__title">{candidate.name}</span>
                                <span className="kr-merge-picker__meta">
                                  {[candidate.year, candidate.publication]
                                    .map((value) => (value ?? '').trim())
                                    .filter(Boolean)
                                    .join(' · ') || '未填年份 / 出版社'}
                                </span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    className="kr-primary"
                    disabled={busy || !mergeTargetId}
                    onClick={() => {
                      if (mergeTargetId) onMergeIntoWork?.(mergeTargetId);
                    }}
                  >
                    {busy ? '处理中…' : '合并'}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
        </div>
        <p className="kr-modal__hint">保存后会同步到文献库的分栏、文件夹计数与标签筛选。</p>
        {localError || error ? (
          <p className="kr-modal__error" role="alert">
            {localError || error}
          </p>
        ) : null}
        <div className="kr-modal__actions">
          {onRevealFile ? (
            <button
              type="button"
              className="kr-ghost"
              onClick={onRevealFile}
              disabled={saving}
            >
              打开本地文件位置 PDF
            </button>
          ) : null}
          <button
            type="button"
            className="kr-ghost"
            onClick={onClose}
            disabled={saving}
          >
            取消
          </button>
          <button
            type="button"
            className="kr-primary"
            onClick={submit}
            disabled={saving}
          >
            {saving ? '保存中…' : '保存'}
          </button>
        </div>
      </div>
    </div>
  );
}
