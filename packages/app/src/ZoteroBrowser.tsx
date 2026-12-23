import { appDialogs } from './dialogs.js';
import { ApiRequestError, type ApiClient } from '@studianda/api-client';
import {
  API_ERROR_CODES,
  type DocumentDetail,
  type ZoteroItem,
  type ZoteroPdfAttachment
} from '@studianda/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent, type JSX } from 'react';
import type { ImportDuplicateCandidate, ImportDuplicateChoice } from './ImportDuplicateDialog.js';

/** 每页 25 条。 */
const PAGE_SIZE = 25;

/** 附件大小文案：MB 保留一位小数；不足 1 MB 用字节；未知时如实说明。 */
function formatAttachmentSize(sizeBytes: number): string {
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) return '大小未知';
  if (sizeBytes >= 1024 * 1024) return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${sizeBytes} 字节`;
}

/** 附件显示名：标题 → 文件名 → item key，依次回退。 */
function attachmentLabel(attachment: ZoteroPdfAttachment): string {
  return attachment.title.trim() || attachment.filename.trim() || attachment.key;
}

/**
 * 单个 Zotero 条目卡片：默认导入第一份 PDF，也可展开列出该条目的全部 PDF 附件。
 *
 * 附件列表懒加载（只有展开时才请求 listZoteroAttachments）；顺序即 Zotero 顺序，
 * 第一份是默认附件。点击卡片本身 / 「导入文献」按钮都导入第一份。
 */
function ZoteroItemCard({
  api,
  item,
  openPending,
  importingKey,
  onImport
}: {
  api: ApiClient;
  item: ZoteroItem;
  /** 是否有导入请求进行中（所有条目共用同一个 mutation）。 */
  openPending: boolean;
  /** 正在导入的条目/附件 key；用于按钮文案「导入中…」。 */
  importingKey: string | undefined;
  onImport(itemKey: string): void;
}): JSX.Element {
  const [expanded, setExpanded] = useState(false);
  const attachmentsQuery = useQuery({
    queryKey: ['zotero-attachments', item.key],
    queryFn: () => api.listZoteroAttachments(item.key),
    // 懒加载：只有用户展开该条目时才请求附件列表。
    enabled: expanded
  });
  const attachments = attachmentsQuery.data ?? [];
  const importing = openPending && importingKey === item.key;
  // 附件列表未加载时显示入口文案，加载后换成数量，避免让用户先点才知道有几份。
  const toggleLabel = attachmentsQuery.data
    ? `${attachments.length} 份 PDF`
    : '查看 PDF 附件';
  return (
    <article
      className="kr-doc-card"
      title="点击导入该条目的第一份（默认）PDF 附件"
      onClick={(event) => {
        // 卡片本身 = 导入第一份；按钮与附件列表各自处理自己的点击。
        if (event.target instanceof Element && event.target.closest('button, .kr-zotero-attachments')) {
          return;
        }
        onImport(item.key);
      }}
    >
      <h3>{item.title}</h3>
      <p>{item.creators}</p>
      {item.publication ? <p className="kr-muted">{item.publication}</p> : null}
      <p className="kr-muted">{item.date}</p>
      <div className="kr-zotero-card__actions">
        <button type="button" onClick={() => onImport(item.key)} disabled={openPending}>
          {importing ? '导入中…' : '导入文献'}
        </button>
        <button
          type="button"
          className="kr-secondary"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? '收起 PDF 附件' : toggleLabel}
        </button>
      </div>
      {expanded ? (
        <div className="kr-zotero-attachments" role="group" aria-label="PDF 附件列表">
          {attachmentsQuery.isLoading ? (
            <p className="kr-muted">正在读取 PDF 附件…</p>
          ) : null}
          {attachmentsQuery.isError ? (
            <p className="kr-page-error">
              读取 PDF 附件失败：{attachmentsQuery.error.message}
            </p>
          ) : null}
          {attachmentsQuery.data && attachments.length === 0 ? (
            <p className="kr-muted">该条目没有 PDF 附件。</p>
          ) : null}
          {attachments.length > 0 ? (
            <>
              {attachments.length > 1 ? (
                <p className="kr-zotero-attachments__hint">
                  同一 Zotero 条目的多份 PDF；导入时若文献库已有同一著作，会询问是否作为新版本归入分组。
                </p>
              ) : null}
              <ul className="kr-zotero-attachments__list">
                {attachments.map((attachment, index) => (
                  <li className="kr-zotero-attachment" key={attachment.key}>
                    <span className="kr-zotero-attachment__index">{index + 1}</span>
                    <span
                      className="kr-zotero-attachment__title"
                      title={attachmentLabel(attachment)}
                    >
                      {attachmentLabel(attachment)}
                    </span>
                    {index === 0 ? (
                      <span className="kr-zotero-attachment__default">默认</span>
                    ) : null}
                    <span className="kr-zotero-attachment__size">
                      {formatAttachmentSize(attachment.sizeBytes)}
                    </span>
                    <button
                      type="button"
                      className="kr-secondary"
                      disabled={openPending}
                      title="导入这份 PDF 附件"
                      onClick={() => onImport(attachment.key)}
                    >
                      {openPending && importingKey === attachment.key ? '导入中…' : '导入'}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}

export function ZoteroBrowser({
  api,
  onOpen,
  askDuplicateChoice
}: {
  api: ApiClient;
  onOpen(document: DocumentDetail): void;
  /** 导入查重三选一（新版本归组 / 独立文献 / 取消），由 Workspace 提供弹窗。 */
  askDuplicateChoice(candidates: ImportDuplicateCandidate[]): Promise<ImportDuplicateChoice>;
}): JSX.Element {
  const queryClient = useQueryClient();
  const configQuery = useQuery({ queryKey: ['zotero-config'], queryFn: () => api.getZoteroConfig() });
  const collectionsQuery = useQuery({
    queryKey: ['zotero-collections'],
    queryFn: () => api.listZoteroCollections(),
    enabled: Boolean(configQuery.data)
  });
  const [collection, setCollection] = useState('');
  const [searchInput, setSearchInput] = useState('');
  // 真正发给服务端的 Zotero 快速搜索词（qmode=titleCreatorYear：标题/作者/年份）。
  const [query, setQuery] = useState('');
  const [start, setStart] = useState(0);
  const [loaded, setLoaded] = useState<ZoteroItem[]>([]);
  useEffect(() => {
    setStart(0);
    setLoaded([]);
  }, [collection, query]);
  const itemsQuery = useQuery({
    queryKey: ['zotero-items', collection, query, start],
    queryFn: () =>
      api.listZoteroItems(collection || undefined, start, query || undefined),
    enabled: Boolean(configQuery.data)
  });
  useEffect(() => {
    if (!itemsQuery.data) return;
    setLoaded((current) => (start === 0 ? itemsQuery.data : [...current, ...itemsQuery.data]));
  }, [itemsQuery.data, start]);
  const diagnose = useMutation({ mutationFn: () => api.diagnoseZotero() });
  const applySearch = (value: string): void => {
    setStart(0);
    setLoaded([]);
    setQuery(value.trim());
  };
  const submitSearch = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    applySearch(searchInput);
  };
  const open = useMutation({
    mutationFn: async (itemKey: string) => {
      let confirmDuplicate = false;
      let groupAsVersion = false;
      for (;;) {
        try {
          return await api.openZoteroItem(itemKey, confirmDuplicate, groupAsVersion);
        } catch (error) {
          if (
            error instanceof ApiRequestError &&
            error.status === 409 &&
            error.code === API_ERROR_CODES.duplicateRequired
          ) {
            const details = error.details as
              | {
                  candidates?: Array<{ id: string; name: string; reasons?: string[] }>;
                  canOverride?: boolean;
                }
              | undefined;
            const candidates = details?.candidates ?? [];
            const lines = candidates.map(
              (candidate) => `《${candidate.name}》（${(candidate.reasons ?? []).join('、')}）`
            );
            if (details?.canOverride) {
              // canOverride = 题录相似但文件不同：三选一，分组不默认开启。
              const choice = await askDuplicateChoice(
                candidates.map((candidate) => ({
                  id: candidate.id,
                  name: candidate.name,
                  reasons: candidate.reasons
                }))
              );
              if (choice === 'cancel') throw new Error('已取消导入');
              confirmDuplicate = true;
              groupAsVersion = choice === 'version';
              continue;
            }
            if (appDialogs.confirm(`文献库中已有同一文件：\n\n${lines.join('\n')}\n\n打开已有文献？`)) {
              const existing = candidates[0];
              if (existing) return await api.getDocument(existing.id);
            }
            throw new Error('已取消导入');
          }
          throw error;
        }
      }
    },
    onSuccess: (document) => {
      // 导入完成后文献库列表可能仍在旧缓存里；先刷新再打开，返回列表时无需重启。
      void queryClient.invalidateQueries({ queryKey: ['documents'] });
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      // 作为同一著作的新版本导入时，明确告知归入的分组与主版本（Zotero 页没有文献库提示条，
      // 这里用应用弹窗等价提示）。
      const workId = (document.workId ?? '').trim();
      if (workId && (document.workDocumentCount ?? 0) >= 2) {
        void api
          .getWork(workId)
          .then((work) => {
            const primary = work.documents.find((item) => item.id === work.primaryDocumentId);
            appDialogs.alert(
              `已作为《${primary?.name ?? document.name}》的新版本导入，已归入同一著作分组。`
            );
          })
          .catch(() => undefined);
      }
      if (document.sizeBytes > 100 * 1024 * 1024) {
        const mb = Math.round(document.sizeBytes / (1024 * 1024));
        appDialogs.alert(
          `这本 PDF 约有 ${mb} MB。导入本身不受大小限制，导入后即可在本机阅读与检索。`
        );
      }
      onOpen(document);
    }
  });
  const items = loaded;
  return (
    <section className="kr-library kr-zotero">
      <header className="kr-library__head">
        <div>
          <h2>从 Zotero 导入</h2>
          <p className="kr-muted">
            这里的条目来自 Zotero；是否复制 PDF 取决于下面的导入方式。
          </p>
        </div>
      </header>
      <div className="kr-zotero__import-note" role="note">
        <strong>{configQuery.data?.mode === 'local' ? '导入方式' : '说明'}</strong>
        {configQuery.data?.mode === 'local' ? (
          <p>
            本机 Zotero 导入只保存只读链接，不复制源文件；请勿删除或移动 Zotero
            里的条目或 PDF，否则将无法打开。
          </p>
        ) : null}
        <p>批注和笔记只保存在本应用，不会写回 Zotero。</p>
      </div>
      {!configQuery.data ? (
        <p className="kr-muted">正在读取 Zotero 配置…</p>
      ) : (
        <>
          <div className="kr-library__filters">
            <label>
              分类
              <select value={collection} onChange={(event) => setCollection(event.target.value)}>
                <option value="">全部文献</option>
                {(collectionsQuery.data ?? []).map((item) => (
                  <option key={item.key} value={item.key}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
            <form className="kr-zotero-search" onSubmit={submitSearch}>
              <input
                value={searchInput}
                maxLength={500}
                placeholder="搜索标题、作者、年份（Zotero 快速搜索）"
                aria-label="Zotero 快速搜索"
                onChange={(event) => {
                  const value = event.target.value;
                  setSearchInput(value);
                  // 清空输入即恢复全部条目，不需要再点搜索。
                  if (!value.trim() && query) applySearch('');
                }}
              />
              <button type="submit" className="kr-secondary">
                搜索
              </button>
            </form>
            <button
              type="button"
              className="kr-secondary"
              onClick={() => diagnose.mutate()}
              disabled={diagnose.isPending}
            >
              {diagnose.isPending ? '诊断中…' : '诊断连接'}
            </button>
          </div>
          <p className="kr-muted">
            搜索由 Zotero 快速搜索完成：匹配标题、作者与年份（不是只匹配标题）。
          </p>
          {diagnose.data ? (
            <div className="kr-zotero-diagnose" role="status">
              <p>
                <strong>
                  诊断：{diagnose.data.mode_name} · {diagnose.data.ok ? '可用' : '不可用'}
                </strong>
              </p>
              <p className={diagnose.data.ok ? 'kr-muted' : 'kr-page-error'}>
                {diagnose.data.message}
              </p>
              {diagnose.data.suggested_library_id ? (
                <p className="kr-muted">
                  建议填写的数字资料库 ID：{diagnose.data.suggested_library_id}
                  （当前填写的 ID 与这把密钥所属账户不一致；云端按数字 ID 取库，读不到分类时要先改这里）
                </p>
              ) : null}
              {diagnose.data.detail.length > 0 ? (
                <details>
                  <summary>诊断细节（{diagnose.data.detail.length} 条）</summary>
                  <ul>
                    {diagnose.data.detail.map((line, index) => (
                      <li key={`${index}-${line.slice(0, 12)}`}>{line}</li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </div>
          ) : null}
          {diagnose.isError ? (
            <p className="kr-page-error">诊断失败：{diagnose.error.message}</p>
          ) : null}
          {itemsQuery.isLoading ? <p className="kr-muted">正在读取 Zotero 文献…</p> : null}
          {itemsQuery.isError ? (
            <p className="kr-page-error">读取 Zotero 失败：{itemsQuery.error.message}</p>
          ) : null}
          {open.isError ? (
            <p className="kr-page-error">导入失败：{open.error.message}</p>
          ) : null}
          {open.isPending ? (
            <p className="kr-muted">
              正在从 Zotero/WebDAV 导入附件并解析；大文件可能需要几十秒，请稍候…
            </p>
          ) : null}
          <div className="kr-library__grid">
            {items.map((item) => (
              <ZoteroItemCard
                key={item.key}
                api={api}
                item={item}
                openPending={open.isPending}
                importingKey={open.isPending ? open.variables : undefined}
                onImport={(itemKey) => open.mutate(itemKey)}
              />
            ))}
            {!itemsQuery.isLoading && items.length === 0 ? (
              <p className="kr-muted">没有找到 Zotero 文献。</p>
            ) : null}
          </div>
          <p className="kr-muted">
            已显示 {items.length} 条 Zotero 文献{query ? `（搜索：${query}）` : ''}。
          </p>
          {itemsQuery.data?.length === PAGE_SIZE ? (
            <button
              type="button"
              className="kr-secondary"
              onClick={() => setStart((value) => value + PAGE_SIZE)}
              disabled={itemsQuery.isFetching}
            >
              {itemsQuery.isFetching ? '加载中…' : '加载更多'}
            </button>
          ) : null}
        </>
      )}
    </section>
  );
}
