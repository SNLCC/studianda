// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ApiClient } from '@studianda/api-client';
import { ProjectsView } from '../src/ProjectsView.js';

afterEach(cleanup);

function note(id: string, content: string, projectId = '') {
  return {
    id,
    documentId: '',
    page: 0,
    quote: '',
    content,
    kind: 'note' as const,
    created: '2026-12-22T00:00:00.000Z',
    ...(projectId ? { projectId, projectName: '项目甲' } : {})
  };
}

function idea(id: string, content: string, projectId = '') {
  return {
    ...note(id, content, projectId),
    kind: 'idea' as const,
    ideaStatus: 'inbox' as const
  };
}

function writing(id: string, title: string, projectId = '') {
  return {
    id,
    title,
    styleId: 'apa',
    templateId: null,
    revision: 1,
    created: '2026-12-22T00:00:00.000Z',
    updated: '2026-12-22T01:00:00.000Z',
    migrated: false,
    ...(projectId ? { projectId } : {})
  };
}

function externalWriting(
  id: string,
  title: string,
  projectId = '',
  extra: Record<string, unknown> = {}
) {
  return {
    id,
    title,
    filePath: `C:/documents/${title}.docx`,
    ...(projectId ? { projectId } : {}),
    folderPath: '',
    projectFolderPath: '',
    projectPinned: false,
    created: '2026-12-22T00:00:00.000Z',
    updated: '2026-12-22T01:00:00.000Z',
    ...extra
  };
}

function makeApi(overrides: Record<string, unknown> = {}) {
  const project = {
    id: 'p1',
    name: '项目甲',
    description: '',
    archivedAt: '',
    createdAt: '2026-12-22T00:00:00.000Z',
    updatedAt: '2026-12-22T00:00:00.000Z',
    documentCount: 0
  };
  const notes = [note('n1', '可关联笔记一'), note('n2', '已关联笔记', 'p1')];
  const ideas = [idea('i1', '可关联灵感一'), idea('i2', '已关联灵感', 'p1')];
  const writings = [writing('w1', '可关联稿件一'), writing('w2', '已关联稿件', 'p1')];
  const api = {
    listProjects: vi.fn(async () => [project]),
    listProjectDocuments: vi.fn(async () => []),
    listProjectFolders: vi.fn(async () => []),
    listProjectWritings: vi.fn(async () => [writings[1]]),
    listIdeas: vi.fn(async (_status: string, _limit: number, projectId?: string) => {
      const items = projectId ? ideas.filter((item) => item.projectId === projectId) : ideas;
      return { items, counts: { inbox: items.length, developing: 0, adopted: 0, shelved: 0 } };
    }),
    listStandaloneNotes: vi.fn(async (_trash: boolean, projectId?: string) =>
      projectId ? notes.filter((item) => item.projectId === projectId) : notes
    ),
    listWritings: vi.fn(async () => writings),
    listExternalWritings: vi.fn(async () => []),
    updateNote: vi.fn(async () => ({ ok: true })),
    setWritingProject: vi.fn(async () => ({ ok: true })),
    setExternalWritingProject: vi.fn(async () => ({ ok: true })),
    updateProjectItem: vi.fn(async () => ({ ok: true })),
    createProjectFolder: vi.fn(async (_projectId: string, path: string) => ({
      path,
      name: path.split('/').pop(),
      itemCount: 0,
      createdAt: '2026-12-22T00:00:00.000Z'
    })),
    ...overrides
  } as unknown as ApiClient;
  return { api, notes, ideas, writings };
}

function renderView(api: ApiClient) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ProjectsView
        api={api}
        documents={[]}
        onOpenDocument={vi.fn()}
        onSearchInProject={vi.fn()}
        onOpenIdea={vi.fn()}
        onOpenNote={vi.fn()}
        onOpenWriting={vi.fn()}
      />
    </QueryClientProvider>
  );
}

describe('项目详情从独立笔记、灵感、稿件添加关联', () => {
  it('三个页签都能打开选择面板、多选并关联到当前项目', async () => {
    const { api } = makeApi();
    renderView(api);
    fireEvent.click(await screen.findByText('项目甲'));
    await screen.findByRole('navigation', { name: '项目内容' });

    fireEvent.click(screen.getByRole('button', { name: /^笔记/ }));
    fireEvent.click(await screen.findByRole('button', { name: '+ 添加关联笔记' }));
    await screen.findByText('可关联笔记一');
    const notePicker = screen.getByRole('region', { name: '从独立笔记添加' });
    expect(within(notePicker).queryByText('已关联笔记')).toBeNull();
    fireEvent.click(await within(notePicker).findByRole('checkbox', { name: /可关联笔记一/ }));
    fireEvent.click(within(notePicker).getByRole('button', { name: /加入所选（1）/ }));
    await waitFor(() =>
      expect(api.updateNote).toHaveBeenCalledWith('n1', { projectId: 'p1' })
    );

    fireEvent.click(screen.getByRole('button', { name: /^灵感/ }));
    fireEvent.click(await screen.findByRole('button', { name: '+ 添加关联灵感' }));
    await screen.findByText('可关联灵感一');
    const ideaPicker = screen.getByRole('region', { name: '从灵感添加' });
    fireEvent.click(await within(ideaPicker).findByRole('checkbox', { name: /可关联灵感一/ }));
    fireEvent.click(within(ideaPicker).getByRole('button', { name: /加入所选（1）/ }));
    await waitFor(() =>
      expect(api.updateNote).toHaveBeenCalledWith('i1', { projectId: 'p1' })
    );

    fireEvent.click(screen.getByRole('button', { name: /^稿件/ }));
    fireEvent.click(await screen.findByRole('button', { name: '+ 添加关联稿件' }));
    await screen.findByText('可关联稿件一');
    const writingPicker = screen.getByRole('region', { name: '从稿件添加' });
    fireEvent.click(await within(writingPicker).findByRole('checkbox', { name: /可关联稿件一/ }));
    fireEvent.click(within(writingPicker).getByRole('button', { name: /加入所选（1）/ }));
    await waitFor(() =>
      expect(api.setWritingProject).toHaveBeenCalledWith('w1', 'p1')
    );
  });

  it('项目内容是书架式图标视图：双击进入文件夹/打开条目，右键菜单和拖拽归类', async () => {
    const ideaInFolder = {
      ...idea('i-folder', '访谈灵感', 'p1'),
      projectFolderPath: '材料/访谈',
      projectPinned: false
    };
    const rootNote = {
      ...note('n-root', '根目录笔记', 'p1'),
      projectFolderPath: '',
      projectPinned: false
    };
    const { api } = makeApi({
      listProjectFolders: vi.fn(async () => [
        { path: '材料', name: '材料', itemCount: 1, createdAt: '2026-12-22T00:00:00.000Z' },
        { path: '材料/访谈', name: '访谈', itemCount: 1, createdAt: '2026-12-22T00:00:00.000Z' }
      ]),
      listIdeas: vi.fn(async (_status: string, _limit: number, projectId?: string) => ({
        items: projectId ? [ideaInFolder] : [ideaInFolder],
        counts: { inbox: 1, developing: 0, adopted: 0, shelved: 0 }
      })),
      listStandaloneNotes: vi.fn(async (_trash: boolean, projectId?: string) =>
        projectId ? [rootNote] : [rootNote]
      ),
      listProjectWritings: vi.fn(async () => []),
      updateProjectItem: vi.fn(async () => ({ ok: true })),
      renameProjectFolder: vi.fn(async () => ({ ok: true }))
    });
    const onOpenIdea = vi.fn();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ProjectsView
          api={api}
          documents={[]}
          onOpenDocument={vi.fn()}
          onSearchInProject={vi.fn()}
          onOpenIdea={onOpenIdea}
          onOpenNote={vi.fn()}
          onOpenWriting={vi.fn()}
        />
      </QueryClientProvider>
    );
    fireEvent.click(await screen.findByText('项目甲'));
    const materialFolder = await screen.findByRole('button', { name: '文件夹：材料' });
    expect(screen.getByRole('button', { name: '打开独立笔记：根目录笔记' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '打开灵感：访谈灵感' })).toBeNull();
    fireEvent.doubleClick(materialFolder);
    const interviewFolder = await screen.findByRole('button', { name: '文件夹：访谈' });
    fireEvent.doubleClick(interviewFolder);
    const ideaIcon = await screen.findByRole('button', { name: '打开灵感：访谈灵感' });
    fireEvent.doubleClick(ideaIcon);
    await waitFor(() => expect(onOpenIdea).toHaveBeenCalled());

    const dataTransfer = {
      effectAllowed: 'all',
      dropEffect: 'none',
      setData: vi.fn(),
      getData: vi.fn(() => '')
    };
    const rootCrumb = within(
      screen.getByRole('navigation', { name: '当前位置' })
    ).getByRole('button', { name: /项目甲/ });
    fireEvent.dragStart(ideaIcon, { dataTransfer });
    fireEvent.dragEnter(rootCrumb, { dataTransfer });
    fireEvent.dragOver(rootCrumb, { dataTransfer });
    fireEvent.drop(rootCrumb, { dataTransfer });
    await waitFor(() =>
      expect(api.updateProjectItem).toHaveBeenCalledWith('p1', 'idea', 'i-folder', {
        folderPath: ''
      })
    );

    fireEvent.contextMenu(ideaIcon);
    const menu = await screen.findByRole('menu', { name: '项目条目操作' });
    fireEvent.click(within(menu).getByRole('menuitem', { name: '移动到…' }));
    const dialog = await screen.findByRole('dialog', { name: '移动「访谈灵感」' });
    fireEvent.click(within(dialog).getByRole('option', { name: '项目甲' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '移动' }));
    await waitFor(() => expect(api.updateProjectItem).toHaveBeenCalled());

    fireEvent.click(rootCrumb);
    const materialFolderAgain = await screen.findByRole('button', { name: '文件夹：材料' });
    fireEvent.doubleClick(materialFolderAgain);
    const folderIcon = await screen.findByRole('button', { name: '文件夹：访谈' });
    fireEvent.dragStart(folderIcon, { dataTransfer });
    fireEvent.dragOver(rootCrumb, { dataTransfer });
    fireEvent.drop(rootCrumb, { dataTransfer });
    await waitFor(() =>
      expect(api.renameProjectFolder).toHaveBeenCalledWith('p1', '材料/访谈', '访谈')
    );
  });

  it('项目内新建文件夹使用应用内弹窗（不依赖 window.prompt）', async () => {
    const { api } = makeApi();
    renderView(api);
    fireEvent.click(await screen.findByText('项目甲'));
    await screen.findByRole('navigation', { name: '项目内容' });
    fireEvent.click(screen.getByTitle('在根目录新建文件夹'));
    const dialog = await screen.findByRole('dialog', { name: '新建项目文件夹' });
    expect(dialog).toBeTruthy();
    fireEvent.change(screen.getByLabelText('文件夹名称'), { target: { value: '材料/访谈' } });
    fireEvent.click(screen.getByRole('button', { name: '新建' }));
    await waitFor(() =>
      expect(api.createProjectFolder).toHaveBeenCalledWith('p1', '材料/访谈')
    );
  });

  it('在某个文件夹中添加关联文献 / 笔记 / 灵感 / 稿件时，直接落入该文件夹', async () => {
    const { api } = makeApi({
      listProjectFolders: vi.fn(async () => [
        { path: '材料', name: '材料', itemCount: 0, createdAt: '2026-12-22T00:00:00.000Z' },
        { path: '材料/访谈', name: '访谈', itemCount: 0, createdAt: '2026-12-22T00:00:00.000Z' }
      ]),
      addProjectDocument: vi.fn(async () => ({ ok: true })),
      updateProjectItem: vi.fn(async () => ({ ok: true }))
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ProjectsView
          api={api}
          documents={[{ id: 'd1', name: '可添加文献', author: '作者甲', pages: 3 } as never]}
          onOpenDocument={vi.fn()}
          onSearchInProject={vi.fn()}
          onOpenIdea={vi.fn()}
          onOpenNote={vi.fn()}
          onOpenWriting={vi.fn()}
        />
      </QueryClientProvider>
    );
    fireEvent.click(await screen.findByText('项目甲'));
    fireEvent.doubleClick(await screen.findByRole('button', { name: '文件夹：材料' }));
    fireEvent.doubleClick(await screen.findByRole('button', { name: '文件夹：访谈' }));
    const targetFolder = '材料/访谈';

    // 文献
    fireEvent.click(screen.getByRole('button', { name: /^文献/ }));
    fireEvent.click(screen.getByRole('button', { name: '+ 添加关联文献' }));
    const documentPicker = screen.getByRole('region', { name: '从文献库添加' });
    expect(within(documentPicker).getByText(`将直接加入当前文件夹「${targetFolder}」`)).toBeTruthy();
    fireEvent.click(within(documentPicker).getByRole('checkbox', { name: /可添加文献/ }));
    fireEvent.click(within(documentPicker).getByRole('button', { name: /加入所选（1）/ }));
    await waitFor(() => {
      expect(api.addProjectDocument).toHaveBeenCalledWith('p1', 'd1');
      expect(api.updateProjectItem).toHaveBeenCalledWith('p1', 'document', 'd1', {
        folderPath: targetFolder
      });
    });

    // 笔记
    fireEvent.click(screen.getByRole('button', { name: /^笔记/ }));
    fireEvent.click(await screen.findByRole('button', { name: '+ 添加关联笔记' }));
    const notePicker = await screen.findByRole('region', { name: '从独立笔记添加' });
    expect(within(notePicker).getByText(`将直接加入当前文件夹「${targetFolder}」`)).toBeTruthy();
    fireEvent.click(await within(notePicker).findByRole('checkbox', { name: /可关联笔记一/ }));
    fireEvent.click(within(notePicker).getByRole('button', { name: /加入所选（1）/ }));
    await waitFor(() => {
      expect(api.updateNote).toHaveBeenCalledWith('n1', { projectId: 'p1' });
      expect(api.updateProjectItem).toHaveBeenCalledWith('p1', 'note', 'n1', {
        folderPath: targetFolder
      });
    });

    // 灵感
    fireEvent.click(screen.getByRole('button', { name: /^灵感/ }));
    fireEvent.click(await screen.findByRole('button', { name: '+ 添加关联灵感' }));
    const ideaPicker = await screen.findByRole('region', { name: '从灵感添加' });
    expect(within(ideaPicker).getByText(`将直接加入当前文件夹「${targetFolder}」`)).toBeTruthy();
    fireEvent.click(await within(ideaPicker).findByRole('checkbox', { name: /可关联灵感一/ }));
    fireEvent.click(within(ideaPicker).getByRole('button', { name: /加入所选（1）/ }));
    await waitFor(() => {
      expect(api.updateNote).toHaveBeenCalledWith('i1', { projectId: 'p1' });
      expect(api.updateProjectItem).toHaveBeenCalledWith('p1', 'idea', 'i1', {
        folderPath: targetFolder
      });
    });

    // 稿件
    fireEvent.click(screen.getByRole('button', { name: /^稿件/ }));
    fireEvent.click(await screen.findByRole('button', { name: '+ 添加关联稿件' }));
    const writingPicker = await screen.findByRole('region', { name: '从稿件添加' });
    expect(within(writingPicker).getByText(`将直接加入当前文件夹「${targetFolder}」`)).toBeTruthy();
    fireEvent.click(await within(writingPicker).findByRole('checkbox', { name: /可关联稿件一/ }));
    fireEvent.click(within(writingPicker).getByRole('button', { name: /加入所选（1）/ }));
    await waitFor(() => {
      expect(api.setWritingProject).toHaveBeenCalledWith('w1', 'p1');
      expect(api.updateProjectItem).toHaveBeenCalledWith('p1', 'writing', 'w1', {
        folderPath: targetFolder
      });
    });
  });

  it('项目里显示并可添加外部 Word 稿件：从稿件列表关联、落入当前文件夹、双击打开本地文档', async () => {
    const associatedExternal = externalWriting('ew-associated', '项目内外部稿件', 'p1', {
      projectFolderPath: '材料/访谈',
      projectPinned: true
    });
    const candidateExternal = externalWriting('ew-candidate', '可添加外部稿件');
    const { api } = makeApi({
      listProjectFolders: vi.fn(async () => [
        { path: '材料', name: '材料', itemCount: 1, createdAt: '2026-12-22T00:00:00.000Z' },
        { path: '材料/访谈', name: '访谈', itemCount: 1, createdAt: '2026-12-22T00:00:00.000Z' }
      ]),
      listProjectWritings: vi.fn(async () => []),
      listIdeas: vi.fn(async () => ({
        items: [],
        counts: { inbox: 0, developing: 0, adopted: 0, shelved: 0 }
      })),
      listStandaloneNotes: vi.fn(async () => []),
      listExternalWritings: vi.fn(async () => [associatedExternal, candidateExternal]),
      setExternalWritingProject: vi.fn(async () => ({ ok: true })),
      updateProjectItem: vi.fn(async () => ({ ok: true }))
    });
    const onOpenExternalWriting = vi.fn();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ProjectsView
          api={api}
          documents={[]}
          onOpenDocument={vi.fn()}
          onSearchInProject={vi.fn()}
          onOpenIdea={vi.fn()}
          onOpenNote={vi.fn()}
          onOpenWriting={vi.fn()}
          onOpenExternalWriting={onOpenExternalWriting}
        />
      </QueryClientProvider>
    );
    fireEvent.click(await screen.findByText('项目甲'));
    await screen.findByRole('navigation', { name: '项目内容' });
    // 「全部」与「稿件」页签都把外部稿件计入总数。
    expect(await screen.findByRole('button', { name: '全部 1' })).toBeTruthy();
    expect(await screen.findByRole('button', { name: '稿件 1' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^稿件/ }));
    fireEvent.doubleClick(await screen.findByRole('button', { name: '文件夹：材料' }));
    fireEvent.doubleClick(await screen.findByRole('button', { name: '文件夹：访谈' }));
    const externalIcon = await screen.findByRole('button', {
      name: '打开 Word 文档：项目内外部稿件'
    });
    // 外部稿件用另一套冷色稿纸 + 青蓝毛笔图标。
    expect(externalIcon.querySelector('.kr-shelf-icon--writing-external')).toBeTruthy();
    fireEvent.doubleClick(externalIcon);
    await waitFor(() => expect(onOpenExternalWriting).toHaveBeenCalled());
    expect(onOpenExternalWriting.mock.calls[0]?.[0]).toMatchObject({
      id: 'ew-associated',
      filePath: 'C:/documents/项目内外部稿件.docx'
    });

    fireEvent.click(screen.getByRole('button', { name: '+ 添加关联稿件' }));
    const writingPicker = await screen.findByRole('region', { name: '从稿件添加' });
    expect(within(writingPicker).getByText(`将直接加入当前文件夹「材料/访谈」`)).toBeTruthy();
    const externalCandidate = await within(writingPicker).findByRole('checkbox', {
      name: /可添加外部稿件/
    });
    // 候选里同时列出外部稿件，并用文字标明类型。
    expect(externalCandidate.closest('label')?.textContent).toContain('外部稿件');
    fireEvent.click(externalCandidate);
    fireEvent.click(within(writingPicker).getByRole('button', { name: /加入所选（1）/ }));
    await waitFor(() => {
      expect(api.setExternalWritingProject).toHaveBeenCalledWith('ew-candidate', 'p1');
      expect(api.updateProjectItem).toHaveBeenCalledWith(
        'p1',
        'external-writing',
        'ew-candidate',
        { folderPath: '材料/访谈' }
      );
    });
  });
});
