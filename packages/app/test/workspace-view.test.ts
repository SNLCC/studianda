import { describe, expect, it } from 'vitest';
import {
  WRITING_STUDIO_VIEWS,
  WORKSPACE_VIEWS,
  deriveWorkspaceFlags,
  isLibraryView,
  isWritingStudioDocked,
  isWritingStudioView,
  isWorkspaceView,
  resolveReaderHomeView,
  type WorkspaceView,
  type WorkspaceViewFlags
} from '../src/workspace-view.js';

const FLAG_NAMES: (keyof WorkspaceViewFlags)[] = [
  'showDashboard',
  'showTrash',
  'showZotero',
  'showStandaloneNotes',
  'showIdeas',
  'showReferenceGraph',
  'showProjects',
  'showSubmissions',
  'showAgent',
  'showWriting',
  'showStructure'
];

function expectedFlags(view: WorkspaceView): WorkspaceViewFlags {
  const flags = Object.fromEntries(
    FLAG_NAMES.map((name) => [name, false])
  ) as unknown as WorkspaceViewFlags;
  switch (view) {
    case 'dashboard':
      flags.showDashboard = true;
      break;
    case 'library':
      break;
    case 'trash':
      flags.showTrash = true;
      break;
    case 'zotero':
      flags.showZotero = true;
      break;
    case 'notes':
      flags.showStandaloneNotes = true;
      break;
    case 'ideas':
      flags.showIdeas = true;
      break;
    case 'graph':
      flags.showReferenceGraph = true;
      break;
    case 'projects':
      flags.showProjects = true;
      break;
    case 'submissions':
      flags.showSubmissions = true;
      break;
    case 'agent':
      flags.showAgent = true;
      break;
    case 'writing':
      flags.showWriting = true;
      break;
    case 'structure':
      flags.showStructure = true;
      break;
  }
  return flags;
}

describe('deriveWorkspaceFlags', () => {
  it('covers every workspace view', () => {
    expect(WORKSPACE_VIEWS).toHaveLength(12);
    expect(new Set(WORKSPACE_VIEWS).size).toBe(WORKSPACE_VIEWS.length);
  });

  it.each(WORKSPACE_VIEWS)('derives the documented flags for %s', (view) => {
    expect(deriveWorkspaceFlags(view)).toEqual(expectedFlags(view));
  });

  it('keeps exactly one flag true for every non-library view', () => {
    for (const view of WORKSPACE_VIEWS) {
      if (view === 'library') continue;
      const truthy = FLAG_NAMES.filter((name) => deriveWorkspaceFlags(view)[name]);
      expect(truthy, `view=${view}`).toHaveLength(1);
    }
  });

  it('has no view flags for the library view', () => {
    const flags = deriveWorkspaceFlags('library');
    expect(FLAG_NAMES.filter((name) => flags[name])).toEqual([]);
  });

  it('marks only the dashboard as the dashboard view', () => {
    for (const view of WORKSPACE_VIEWS) {
      expect(deriveWorkspaceFlags(view).showDashboard, `view=${view}`).toBe(
        view === 'dashboard'
      );
    }
  });

  it('returns a fresh object so callers cannot mutate the internal table', () => {
    const first = deriveWorkspaceFlags('dashboard');
    first.showDashboard = false;
    expect(deriveWorkspaceFlags('dashboard').showDashboard).toBe(true);
  });
});

describe('isLibraryView', () => {
  it('is true only for the library view', () => {
    for (const view of WORKSPACE_VIEWS) {
      expect(isLibraryView(view), `view=${view}`).toBe(view === 'library');
    }
  });
});

describe('写作台聚合视图', () => {
  it('写作 / 知识库 / 独立笔记 归入写作台；灵感等其它视图不在其中', () => {
    expect(WRITING_STUDIO_VIEWS).toEqual(['writing', 'structure', 'notes']);
    for (const view of WORKSPACE_VIEWS) {
      expect(isWritingStudioView(view), `view=${view}`).toBe(
        view === 'writing' || view === 'structure' || view === 'notes'
      );
    }
    expect(isWritingStudioView('ideas')).toBe(false);
  });

  it('顶栏锁定布局只在打开稿件或切到知识库/独立笔记时启用，稿件列表为常规布局', () => {
    expect(isWritingStudioDocked('writing', false)).toBe(false);
    expect(isWritingStudioDocked('writing', true)).toBe(true);
    expect(isWritingStudioDocked('structure', false)).toBe(true);
    expect(isWritingStudioDocked('structure', true)).toBe(true);
    expect(isWritingStudioDocked('notes', false)).toBe(true);
    expect(isWritingStudioDocked('dashboard', true)).toBe(false);
    expect(isWritingStudioDocked('ideas', false)).toBe(false);
  });
});

describe('resolveReaderHomeView', () => {
  it('returns to the view the reader was opened from', () => {
    for (const view of WORKSPACE_VIEWS) {
      expect(resolveReaderHomeView(view, true), `view=${view}`).toBe(view);
      expect(resolveReaderHomeView(view, false), `view=${view}`).toBe(view);
    }
  });

  it('falls back to the library once documents have been opened', () => {
    expect(resolveReaderHomeView(null, true)).toBe('library');
    expect(resolveReaderHomeView(undefined, true)).toBe('library');
  });

  it('only goes back to the dashboard when no document was ever opened', () => {
    expect(resolveReaderHomeView(null, false)).toBe('dashboard');
  });
});

describe('isWorkspaceView', () => {
  it('accepts every known view', () => {
    for (const view of WORKSPACE_VIEWS) expect(isWorkspaceView(view)).toBe(true);
  });

  it('rejects unknown values', () => {
    expect(isWorkspaceView('settings')).toBe(false);
    expect(isWorkspaceView('')).toBe(false);
    expect(isWorkspaceView(null)).toBe(false);
    expect(isWorkspaceView(undefined)).toBe(false);
    expect(isWorkspaceView(3)).toBe(false);
    expect(isWorkspaceView({ view: 'library' })).toBe(false);
  });
});
