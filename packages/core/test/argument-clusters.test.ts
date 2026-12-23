import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { ArgumentClusterRecord, ArgumentRecord } from '@studianda/shared';
import { Store } from '../src/store.js';
import { createArgumentService } from '../src/argument-model/service.js';

/** 论证 P2 类型簇：存储状态机、合并/拆分、已审环节清单与归纳服务（全部合成数据）。 */

const root = mkdtempSync(join(tmpdir(), 'studianda-argument-clusters-'));
const store = new Store(root);
afterAll(() => {
  store.close?.();
  rmSync(root, { recursive: true, force: true });
});

function step(id: string, status: 'candidate' | 'reviewed', summary: string) {
  return {
    id,
    anchors: [{ blockId: 'b1', hash: 'h', page: 1, quote: '这是一段用于测试的合成引文，长度足够。' }],
    summary,
    targets: [],
    facets: {
      dialecticalFunction: ['给出理由或依据'],
      inferenceForm: ['因果推断'],
      materialKind: ['其他'],
      targetKind: ['规范或评价主张']
    },
    status
  };
}

function record(documentId: string, title: string, steps: ArgumentRecord['steps']): ArgumentRecord {
  return { documentId, title, status: 'candidate', questions: [], propositions: [], materials: [], steps };
}

describe('类型簇存储（schema 56）', () => {
  it('只从已审阅环节归纳输入；创建→通过→编辑回到候选；合并与拆分保留可追溯状态', () => {
    store.saveArgumentRecord(record('doc-a', '合成甲', [step('s01', 'reviewed', '甲的第一条已审'), step('s02', 'reviewed', '甲的第二条已审')]));
    store.saveArgumentRecord(record('doc-b', '合成乙', [step('s01', 'reviewed', '乙的已审'), step('s02', 'candidate', '乙未审不可用')]));
    store.saveArgumentRecord(record('doc-c', '合成丙', [step('s01', 'reviewed', '丙的已审')]));
    const reviewed = store.listReviewedArgumentSteps();
    expect(reviewed.map((item) => `${item.documentId}.${item.stepId}`).sort()).toEqual([
      'doc-a.s01',
      'doc-a.s02',
      'doc-b.s01',
      'doc-c.s01'
    ]);

    const c1 = store.createArgumentCluster({
      name: '给出理由或依据',
      definition: '用理由支持主张',
      inclusion: '有明确理由',
      members: [
        { documentId: 'doc-a', stepId: 's01' },
        { documentId: 'doc-b', stepId: 's01' },
        { documentId: 'doc-c', stepId: 's01' }
      ]
    });
    expect(c1.status).toBe('candidate');
    expect(c1.version).toBe(1);
    expect(Object.keys(c1)).toEqual(expect.arrayContaining(['id', 'name', 'definition', 'members', 'status', 'version']));

    const approved = store.updateArgumentCluster(c1.id, { status: 'reviewed' });
    expect(approved.status).toBe('reviewed');
    expect(approved.version).toBe(2);

    // 受控簇语义编辑 → 回到候选 + 新版本
    const edited = store.updateArgumentCluster(c1.id, { definition: '修订后的定义' });
    expect(edited.status).toBe('candidate');
    expect(edited.version).toBe(3);
    expect(edited.definition).toBe('修订后的定义');

    // 重新通过后与另一簇合并
    const c1Again = store.updateArgumentCluster(c1.id, { status: 'reviewed' });
    const c2 = store.createArgumentCluster({
      name: '另一候选簇',
      definition: '另一功能',
      members: [{ documentId: 'doc-a', stepId: 's02' }]
    });
    const merged = store.mergeArgumentClusters(c2.id, c1.id);
    expect(merged.id).toBe(c1.id);
    expect(merged.status).toBe('candidate');
    expect(merged.members.map((m) => `${m.documentId}.${m.stepId}`).sort()).toEqual([
      'doc-a.s01',
      'doc-a.s02',
      'doc-b.s01',
      'doc-c.s01'
    ]);
    expect(merged.aliases).toContain('另一候选簇');
    expect(store.listArgumentClusters().find((item) => item.id === c2.id)?.status).toBe('merged');
    expect(() => store.mergeArgumentClusters(c2.id, c1.id)).toThrow('已合并');

    const split = store.splitArgumentCluster(c1.id, {
      name: '拆出的新簇',
      definition: '只含甲第一条',
      members: [{ documentId: 'doc-a', stepId: 's01' }]
    });
    expect(split.status).toBe('candidate');
    expect(split.members).toHaveLength(1);
    expect(store.getArgumentCluster(c1.id)?.members).toHaveLength(3);
    expect(store.getArgumentCluster(c1.id)?.status).toBe('candidate');

    // 通过门槛：无定义/无成员不能通过
    const empty = store.createArgumentCluster({ name: '空簇', profile: { criticalQuestions: ['该理由有反例吗？'] } });
    expect(store.getArgumentCluster(empty.id)?.profile?.criticalQuestions).toEqual(['该理由有反例吗？']);
    expect(() => store.updateArgumentCluster(empty.id, { status: 'reviewed' })).toThrow('定义');
    expect(() => store.createArgumentCluster({ name: '坏成员', members: [{ documentId: 'doc-a', stepId: 's99' }] })).toThrow('不存在');
  });
});

describe('候选簇归纳服务', () => {
  it('只接受已审阅且来自 ≥2 篇文献的候选，写入 candidate 且丢掉不达标者', async () => {
    const steps = [
      { documentId: 'doc-a', stepId: 's01', paperTitle: '甲', summary: '提出并回应异议', anchorQuote: '引文一', facets: { dialecticalFunction: ['回应反例或竞争解释'], inferenceForm: ['反例或归谬'], materialKind: ['案例'], targetKind: ['解释性主张'] } },
      { documentId: 'doc-b', stepId: 's01', paperTitle: '乙', summary: '同样回应异议', anchorQuote: '引文二', facets: { dialecticalFunction: ['回应反例或竞争解释'], inferenceForm: ['反例或归谬'], materialKind: ['案例'], targetKind: ['解释性主张'] } },
      { documentId: 'doc-c', stepId: 's01', paperTitle: '丙', summary: '孤立步骤', anchorQuote: '引文三', facets: { dialecticalFunction: ['其他'], inferenceForm: ['其他'], materialKind: ['其他'], targetKind: ['其他'] } }
    ];
    const created: Array<{
      name: string;
      members: Array<{ documentId: string; stepId: string }>;
      profile?: { criticalQuestions?: string[] };
    }> = [];
    const fake = {
      listReviewedArgumentSteps: () => steps,
      createArgumentCluster: (input: { name: string; members: Array<{ documentId: string; stepId: string }>; profile?: { criticalQuestions?: string[] } }) => {
        created.push(input);
        return { id: `c-${created.length}`, ...input, status: 'candidate', version: 1 } as unknown as ArgumentClusterRecord;
      }
    };
    const service = createArgumentService({
      store: fake as never,
      infer: async () =>
        JSON.stringify({
          clusters: [
            {
              name: '回应并反驳竞争解释',
              definition: '指出对立解释并给出反例',
              members: [
                { documentId: 'doc-a', stepId: 's01' },
                { documentId: 'doc-b', stepId: 's01' },
                { documentId: 'doc-a', stepId: 'not-reviewed' }
              ],
              profile: {
                dialecticalFunction: ['回应反例或竞争解释'],
                criticalQuestions: ['所回应的竞争解释是否被准确复述？', '反例是否足以支持结论？']
              }
            },
            { name: '孤立步骤簇', definition: '只来自一篇', members: [{ documentId: 'doc-c', stepId: 's01' }] }
          ]
        })
    });
    const { taskId } = service.startClusterInduct();
    let task = service.getTask(taskId);
    for (let i = 0; i < 60 && task && task.status === 'running'; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
      task = service.getTask(taskId);
    }
    expect(task?.status).toBe('done');
    expect(task?.createdClusterIds).toEqual(['c-1']);
    expect(created).toHaveLength(1);
    expect(created[0]?.name).toBe('回应并反驳竞争解释');
    expect(created[0]?.members).toHaveLength(2);
    expect(created[0]?.profile?.criticalQuestions).toEqual(['所回应的竞争解释是否被准确复述？', '反例是否足以支持结论？']);
  });

  it('候选簇归纳空正文/解析失败时自动重试 1 次；预算沿用真实试用后的 16000 约束', async () => {
    const steps = [
      {
        documentId: 'doc-a', stepId: 's01', paperTitle: '甲', summary: '回应并反驳', anchorQuote: '引文甲',
        facets: { dialecticalFunction: ['回应反例或竞争解释'], inferenceForm: ['反例或归谬'], materialKind: ['案例'], targetKind: ['解释性主张'] }
      },
      {
        documentId: 'doc-b', stepId: 's01', paperTitle: '乙', summary: '回应并反驳', anchorQuote: '引文乙',
        facets: { dialecticalFunction: ['回应反例或竞争解释'], inferenceForm: ['反例或归谬'], materialKind: ['案例'], targetKind: ['解释性主张'] }
      }
    ];
    let calls = 0;
    let savedInput: { name: string; members: Array<{ documentId: string; stepId: string }> } | null = null;
    const fake = {
      listReviewedArgumentSteps: () => steps,
      createArgumentCluster: (input: { name: string; members: Array<{ documentId: string; stepId: string }> }) => {
        savedInput = input;
        return { id: 'c-retry', ...input, status: 'candidate', version: 1 } as unknown as ArgumentClusterRecord;
      }
    };
    const service = createArgumentService({
      store: fake as never,
      infer: async (_system: string, _user: string, options?: { maxTokens?: number }) => {
        calls += 1;
        if (calls === 1) {
          expect(options?.maxTokens).toBe(16000);
          throw new Error('模型返回了空内容（finish_reason=length）');
        }
        return JSON.stringify({
          clusters: [
            {
              name: '回应并反驳竞争解释',
              definition: '用反例回应竞争解释',
              members: [{ documentId: 'doc-a', stepId: 's01' }, { documentId: 'doc-b', stepId: 's01' }],
              profile: { dialecticalFunction: ['回应反例或竞争解释'] }
            }
          ]
        });
      }
    });
    const { taskId } = service.startClusterInduct();
    let task = service.getTask(taskId);
    for (let i = 0; i < 80 && task && task.status === 'running'; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
      task = service.getTask(taskId);
    }
    expect(task?.status).toBe('done');
    expect(task?.createdClusterIds).toEqual(['c-retry']);
    expect(calls).toBe(2);
    expect((savedInput as { name?: string } | null)?.name).toBe('回应并反驳竞争解释');
  });
});
