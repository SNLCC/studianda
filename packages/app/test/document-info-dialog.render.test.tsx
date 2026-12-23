// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { DocumentSummary } from '@studianda/shared';
import {
  DocumentInfoDialog,
  type DocumentInfoDraft
} from '../src/DocumentInfoDialog.js';
import { creatorCitationShape } from '../src/DocumentInfoDialog.js';
import type { DocumentDetail } from '@studianda/shared';

afterEach(cleanup);

/** 一份带三种角色的既有题录：作者 / 编辑 / 译者。 */
function makeDocument(overrides: Partial<DocumentSummary> = {}): DocumentSummary {
  return {
    id: 'doc-1',
    name: '示例文献.pdf',
    pages: 12,
    currentPage: 1,
    created: '2026-12-15T00:00:00.000Z',
    author: '王丙',
    creators: [
      { family: '王丙', role: 'author' },
      { family: 'Example', given: 'Alex', role: 'editor' },
      { family: '赵丁', role: 'translator' }
    ],
    publication: '示例学刊',
    year: '2024',
    sizeBytes: 1024,
    tags: ['标签'],
    deleted: false,
    fileState: { state: 'ok', detail: '', storageKind: 'copy' },
    ...overrides
  } as DocumentSummary;
}

function renderDialog(
  document: DocumentSummary,
  onSave: (draft: DocumentInfoDraft) => void = vi.fn()
): void {
  render(
    <DocumentInfoDialog
      document={document}
      folders={[]}
      saving={false}
      error=""
      onClose={vi.fn()}
      onSave={onSave}
    />
  );
}

function roleValue(index: number): string {
  return (screen.getByLabelText(`第 ${index} 位责任者角色`) as HTMLSelectElement).value;
}

function textValue(label: string): string {
  return (screen.getByLabelText(label) as HTMLInputElement).value;
}

function allFamilyValues(): string[] {
  return screen
    .getAllByLabelText(/位责任者姓$/)
    .map((element) => (element as HTMLInputElement).value);
}

describe('DocumentInfoDialog 责任者编辑（Zotero 式）', () => {
  it('打开时按角色分组显示既有 creators，行顺序与库里一致', () => {
    renderDialog(makeDocument());

    // 角色分组摘要：打开弹窗就能看清谁是什么角色，不必逐行看下拉。
    expect(screen.getByTestId('creators-summary').textContent).toBe('作者 1 · 编辑 1 · 译者 1');

    const rows = screen.getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    // 顺序即引用顺序：作者 → 编辑 → 译者，与库里一致。
    expect(allFamilyValues()).toEqual(['王丙', 'Example', '赵丁']);
    expect(roleValue(1)).toBe('author');
    expect(roleValue(2)).toBe('editor');
    expect(roleValue(3)).toBe('translator');
    expect(textValue('第 2 位责任者名')).toBe('Alex');
    // 下拉选项来自 shared 的 CREATOR_ROLE_LABELS，不是各处自造文案。
    expect(within(rows[0] as HTMLElement).getByRole('option', { name: '作者' })).toBeTruthy();
    expect(within(rows[0] as HTMLElement).getByRole('option', { name: '审稿人' })).toBeTruthy();
  });

  it('可以添加与删除责任者，行数不限；新行默认作者角色', () => {
    renderDialog(makeDocument());

    fireEvent.click(screen.getByRole('button', { name: '添加责任者' }));
    fireEvent.click(screen.getByRole('button', { name: '添加责任者' }));
    expect(screen.getAllByLabelText(/位责任者角色$/)).toHaveLength(5);
    expect(roleValue(5)).toBe('author');

    fireEvent.change(screen.getByLabelText('第 4 位责任者姓'), { target: { value: '赵六' } });
    expect(screen.getByTestId('creators-summary').textContent).toBe('作者 3 · 编辑 1 · 译者 1');

    fireEvent.click(screen.getByRole('button', { name: '删除第 2 位责任者' }));
    expect(screen.getAllByLabelText(/位责任者角色$/)).toHaveLength(4);
    // 删除后剩下的行按原顺序收拢：赵丁顶到第 2 行。
    expect(textValue('第 2 位责任者姓')).toBe('赵丁');
  });

  it('上移/下移改变引用顺序，保存时提交规范化 creators 与派生 author', () => {
    const onSave = vi.fn();
    renderDialog(makeDocument(), onSave);

    // 新增一位作者并把它移到编辑前面：作者顺序就是引用顺序。
    fireEvent.click(screen.getByRole('button', { name: '添加责任者' }));
    fireEvent.change(screen.getByLabelText('第 4 位责任者姓'), { target: { value: '钱戊' } });
    fireEvent.click(screen.getByRole('button', { name: '第 4 位责任者上移' }));
    expect(allFamilyValues()).toEqual(['王丙', 'Example', '钱戊', '赵丁']);
    // 已在最上面的行不能再上移。
    expect(
      (screen.getByRole('button', { name: '第 1 位责任者上移' }) as HTMLButtonElement).disabled
    ).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    expect(onSave).toHaveBeenCalledTimes(1);
    const draft = onSave.mock.calls[0]?.[0] as DocumentInfoDraft;
    expect(draft.creators).toEqual([
      { family: '王丙', role: 'author' },
      { family: 'Example', given: 'Alex', role: 'editor' },
      { family: '钱戊', role: 'author' },
      { family: '赵丁', role: 'translator' }
    ]);
    // author 只是作者角色的展示副本（顿号分隔），编辑/译者不进 author。
    expect(draft.author).toBe('王丙、钱戊');
  });

  it('团体/机构名写入 literal：忽略姓/名，author 文本也按字面名派生', () => {
    const onSave = vi.fn();
    // 旧库没有 creators：打开时按 author 文本回填成作者。
    renderDialog(makeDocument({ author: '钱戊、李四', creators: undefined }), onSave);
    expect(allFamilyValues()).toEqual(['钱戊', '李四']);

    fireEvent.click(screen.getByRole('button', { name: '添加责任者' }));
    fireEvent.change(screen.getByLabelText('第 3 位责任者姓'), { target: { value: '会被忽略' } });
    fireEvent.change(screen.getByLabelText('第 3 位责任者团体/机构名'), {
      target: { value: '单位' }
    });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    const draft = onSave.mock.calls[0]?.[0] as DocumentInfoDraft;
    expect(draft.creators[2]).toEqual({
      family: '单位',
      literal: '单位',
      role: 'author'
    });
    expect(draft.author).toBe('钱戊、李四、单位');
  });

  it('兼容入口：把旧「作者」文本一次性导入为作者，已有条目不会重复', () => {
    renderDialog(
      makeDocument({
        author: '钱戊、李四',
        creators: [{ family: '钱戊', role: 'author' }]
      })
    );
    expect(allFamilyValues()).toEqual(['钱戊']);

    fireEvent.click(screen.getByRole('button', { name: '从旧「作者」文本导入' }));
    expect(allFamilyValues()).toEqual(['钱戊', '李四']);
    expect(roleValue(2)).toBe('author');

    // 再点一次不会重复导入。
    fireEvent.click(screen.getByRole('button', { name: '从旧「作者」文本导入' }));
    expect(allFamilyValues()).toEqual(['钱戊', '李四']);
  });
});

describe('DocumentInfoDialog 出版地与姓名体验', () => {
  it('「填写说明」内联在责任者标题行，不再单独占一行；展开/收起仍可用', () => {
    renderDialog(makeDocument());
    const head = screen.getByTestId('creators-summary').parentElement as HTMLElement;
    const toggle = screen.getByRole('button', { name: /填写说明/ });
    expect(head.contains(toggle)).toBe(true);
    expect(toggle.parentElement?.className).toBe('kr-doc-info__creators-title');
    expect(document.querySelector('.kr-doc-info__creators-hintline')).toBeNull();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(toggle.textContent).toContain('收起填写说明');
    expect(head.contains(toggle)).toBe(true);
    expect(screen.getByText(/每行下方的「参考文献形态」可核对是否填反/)).toBeTruthy();
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText(/每行下方的「参考文献形态」可核对是否填反/)).toBeNull();
  });

  it('出版地作为独立字段显示并按草稿提交', () => {
    const onSave = vi.fn();
    renderDialog(makeDocument({ publication: '示例出版社', publisherPlace: '示例城' }), onSave);
    const placeInput = screen.getByLabelText(/出版地/) as HTMLInputElement;
    expect(placeInput.value).toBe('示例城');
    fireEvent.change(placeInput, { target: { value: ' 示例市 ' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    const draft = onSave.mock.calls[0]?.[0] as DocumentInfoDraft;
    expect(draft.publisherPlace).toBe('示例市');
    expect(draft.publication).toBe('示例出版社');
  });

  it('显示近似参考文献形态；「⇄」互换姓与名以纠正填反', () => {
    const onSave = vi.fn();
    renderDialog(
      makeDocument({
        author: 'Alex Example',
        creators: [{ family: 'Example', given: 'Alex', role: 'author' }]
      }),
      onSave
    );
    expect(screen.getByText(/参考文献形态（近似）：Example A · APA：Example, A\./)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '第 1 位责任者互换姓与名' }));
    expect(textValue('第 1 位责任者姓')).toBe('Alex');
    expect(textValue('第 1 位责任者名')).toBe('Example');
    // 填反后预览立刻显示成「Alex E」，能看出不对。
    expect(screen.getByText(/参考文献形态（近似）：Alex E · APA：Alex, E\./)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    const draft = onSave.mock.calls[0]?.[0] as DocumentInfoDraft;
    expect(draft.creators[0]).toMatchObject({ family: 'Alex', given: 'Example', role: 'author' });
  });

  it('creatorCitationShape：团体名/中文/西文各自形态', () => {
    expect(creatorCitationShape({ family: '示例研究学会', literal: '示例研究学会', role: 'author' })).toBe('示例研究学会');
    expect(creatorCitationShape({ family: '欧阳', given: '测试', role: 'author' })).toBe('欧阳测试');
    expect(creatorCitationShape({ family: 'Example', given: 'Alex', role: 'author' })).toBe('Example A · APA：Example, A.');
    expect(creatorCitationShape({ family: '', given: 'Alex', role: 'author' })).toBe('');
  });

  it('按 DOI 补全：调用回调并用返回的文献刷新草稿字段', async () => {
    const onSave = vi.fn();
    const enriched = {
      ...makeDocument(),
      sha256: 'abc',
      name: '示例补全著作',
      author: 'Alex Example',
      creators: [{ family: 'Example', given: 'Alex', role: 'author' as const }],
      publication: '示例出版社',
      publisherPlace: '示例城',
      year: '2020',
      volume: '',
      issue: '',
      pageRange: '',
      docType: 'book',
      doi: '10.5555/example.2020',
      language: 'zh-CN' as const
    } as unknown as DocumentDetail;
    const onEnrichDoi = vi.fn(async () => ({
      ok: true,
      document: enriched,
      appliedFields: ['name', 'creators', 'author', 'publication', 'publisherPlace', 'year', 'docType']
    }));
    render(
      <DocumentInfoDialog
        document={makeDocument({ doi: '10.5555/example.2020' })}
        folders={[]}
        saving={false}
        error=""
        onClose={vi.fn()}
        onSave={onSave}
        onEnrichDoi={onEnrichDoi}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: '按 DOI 从 Crossref 补全题录' }));
    await screen.findByText(/已从 Crossref 补全并写入文献库/);
    expect(onEnrichDoi).toHaveBeenCalledWith('10.5555/example.2020');
    expect(screen.getByDisplayValue('示例补全著作')).toBeTruthy();
    expect((screen.getByLabelText(/出版地/) as HTMLInputElement).value).toBe('示例城');
    expect(textValue('第 1 位责任者姓')).toBe('Example');
    expect(textValue('第 1 位责任者名')).toBe('Alex');
    expect(screen.getByDisplayValue('示例出版社')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    const draft = onSave.mock.calls[0]?.[0] as DocumentInfoDraft;
    expect(draft).toMatchObject({
      name: '示例补全著作',
      publication: '示例出版社',
      publisherPlace: '示例城',
      year: '2020',
      docType: 'book'
    });
    expect(draft.creators[0]).toEqual({ family: 'Example', given: 'Alex', role: 'author' });
  });

  it('DOI 补全不显示联系邮箱输入，只以 DOI 单参数触发一次查询', async () => {
    const onEnrichDoi = vi.fn(async () => ({ ok: false, message: '测试停止' }));
    render(
      <DocumentInfoDialog
        document={makeDocument({ doi: '10.5555/example.2020' })}
        folders={[]}
        saving={false}
        error=""
        onClose={vi.fn()}
        onSave={vi.fn()}
        onEnrichDoi={onEnrichDoi}
      />
    );
    expect(screen.queryByLabelText(/联系邮箱/)).toBeNull();
    expect(screen.queryByPlaceholderText('name@example.com')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '按 DOI 从 Crossref 补全题录' }));
    await screen.findByText(/补全失败：测试停止/);
    expect(onEnrichDoi).toHaveBeenCalledTimes(1);
    expect(onEnrichDoi).toHaveBeenCalledWith('10.5555/example.2020');
  });

  it('按 DOI 补全失败时显示失败原因且不改草稿', async () => {
    const onEnrichDoi = vi.fn(async () => ({ ok: false, message: 'Crossref 没有收录这个 DOI' }));
    render(
      <DocumentInfoDialog
        document={makeDocument({ doi: '10.5555/missing' })}
        folders={[]}
        saving={false}
        error=""
        onClose={vi.fn()}
        onSave={vi.fn()}
        onEnrichDoi={onEnrichDoi}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: '按 DOI 从 Crossref 补全题录' }));
    await screen.findByText(/补全失败：Crossref 没有收录这个 DOI/);
    expect((screen.getByLabelText(/出版地/) as HTMLInputElement).value).toBe('');
  });
});
