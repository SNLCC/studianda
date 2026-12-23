import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ArgumentTaskStatus, DocumentBlocks } from '@studianda/shared';
import { Store } from '../src/store.js';
import { createArgumentService } from '../src/argument-model/service.js';
import { planArgumentChunks } from '../src/argument-model/chunking.js';
import { validateRecordAgainstBlocks } from '../src/argument-model/sanitize.js';

/** 长文分段抽取检查点/重启续跑（全部合成文本；不输出检查点原文到公开 task 状态）。 */

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const BLOCK_TEXTS = {
  b1: 'TESTRES_B1 TESTB1_ALPHA_0001_BRAVO_0002',
  b2: 'TESTRES_B2 TESTB2_DELTA_0011_ECHO_0012',
  b3: 'TESTRES_B3 TESTB3_GOLF_0021_HOTEL_0022'
} as const;

function makeBlocks(documentId: string): DocumentBlocks {
  return {
    documentId,
    revision: 'rev-resume',
    parserVersion: 'blocks/test',
    sections: [],
    blocks: [
      { id: 'b1', page: 1, kind: 'paragraph', hash: 'hash-b1', text: BLOCK_TEXTS.b1 },
      { id: 'b2', page: 2, kind: 'paragraph', hash: 'hash-b2', text: BLOCK_TEXTS.b2 },
      { id: 'b3', page: 3, kind: 'paragraph', hash: 'hash-b3', text: BLOCK_TEXTS.b3 }
    ]
  } as unknown as DocumentBlocks;
}

function rawStep(summary: string, blockId: string, quote: string): string {
  return JSON.stringify({
    steps: [
      {
        id: 's-local',
        anchors: [{ blockId, hash: `hash-${blockId}`, quote }],
        summary,
        targets: []
      }
    ]
  });
}

function prepareStore(root: string, documentId: string): { store: Store; blocks: DocumentBlocks } {
  const store = new Store(root);
  const blocks = makeBlocks(documentId);
  Object.assign(store, {
    getDocument: (id: string) =>
      id === documentId ? { id, name: 'TEST_RESUME_DOCUMENT', docCategory: 'paper', pages: 3 } : null,
    getDocumentBlocks: async () => blocks
  });
  return { store, blocks };
}

async function waitFor<T>(read: () => T | null | undefined | false, label: string, attempts = 200): Promise<T> {
  for (let i = 0; i < attempts; i += 1) {
    const value = read();
    if (value) return value;
    await sleep(10);
  }
  throw new Error(`等待超时：${label}`);
}

describe('长文分段抽取检查点与重启续跑', () => {
  const roots: string[] = [];
  afterEach(() => {
    while (roots.length > 0) {
      const root = roots.pop()!;
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('新服务从已完成第 1 段的检查点继续第 2 段（不重跑第 1 段），合并后统一落库并清理检查点', async () => {
    const root = mkdtempSync(join(tmpdir(), 'studianda-argument-resume-'));
    roots.push(root);
    const documentId = 'doc-resume';
    const { store, blocks } = prepareStore(root, documentId);
    const plan = planArgumentChunks(blocks.blocks, { maxChars: 110 });
    expect(plan.chunks.map((chunk) => chunk.blockIds)).toEqual([['b1', 'b2'], ['b3']]);
    expect(plan.chunks).toHaveLength(2);

    let firstChunkCalls = 0;
    let hangingSecondCalls = 0;
    // 第 2 段调用挂起，模拟进程在完成第 1 段后中断（旧服务实例不再继续）。
    const never = new Promise<string>(() => undefined);
    const service1 = createArgumentService({
      store,
      maxInputChars: 110,
      promptVersion: 'resume-test',
      infer: async (_system, user) => {
        if (user.includes('[[b1|hash-b1]]')) {
          firstChunkCalls += 1;
          return rawStep('TEST_RESUME_SEGMENT_1', 'b1', 'TESTB1_ALPHA_0001');
        }
        hangingSecondCalls += 1;
        return await never;
      }
    });
    const { taskId } = service1.startExtract(documentId);
    await waitFor(
      () => (store.getArgumentExtractCheckpoint(taskId)?.segments.length === 1 ? true : null),
      '第 1 段检查点落库'
    );
    expect(firstChunkCalls).toBe(1);
    expect(hangingSecondCalls).toBe(1);
    const interruptedTask = store.getArgumentTask(taskId);
    expect(interruptedTask).toMatchObject({ status: 'running', done: 1, total: 2 });
    // 公开 task 状态不得包含检查点中的原文/摘要。
    expect(JSON.stringify(interruptedTask)).not.toContain('TEST_RESUME_SEGMENT_1');
    expect(JSON.stringify(interruptedTask)).not.toContain('TESTB1_ALPHA_0001');
    expect(store.getArgumentExtractCheckpoint(taskId)).toMatchObject({
      documentId,
      replaceExisting: false,
      maxInputChars: 110,
      promptVersion: 'resume-test',
      segments: [{ record: { steps: [{ summary: 'TEST_RESUME_SEGMENT_1' }] } }]
    });

    // 模拟 Core 重建：新的 service 实例读同一 Store，在启动后异步恢复带 checkpoint 的 running 抽取。
    const resumedCalls: Array<{ system: string; user: string }> = [];
    const service2 = createArgumentService({
      store,
      maxInputChars: 110,
      promptVersion: 'resume-test',
      infer: async (system, user) => {
        resumedCalls.push({ system, user });
        if (user.includes('[[b3|hash-b3]]')) {
          return rawStep('TEST_RESUME_SEGMENT_2', 'b3', 'TESTB3_GOLF_0021');
        }
        throw new Error('不应重跑已完成分段');
      }
    });
    const finished = await waitFor(
      () => {
        const status = service2.getTask(taskId);
        return status && status.status !== 'running' ? status : null;
      },
      '恢复后续跑完成'
    );
    expect(finished).toMatchObject({ status: 'done', stage: 'done', done: 2, total: 2 });
    expect(resumedCalls).toHaveLength(1);
    expect(resumedCalls[0]!.system).toContain('分段抽取说明（本次只读第 2/2 段）');
    expect(resumedCalls[0]!.user).toContain('原文分段 2/2');
    expect(resumedCalls[0]!.user).toContain('[[b3|hash-b3]]');
    expect(resumedCalls[0]!.user).not.toContain('[[b1|hash-b1]]');
    expect(resumedCalls[0]!.user).not.toContain('[[b2|hash-b2]]');
    // 恢复段的 user 仍带上一段末尾摘要提示（来自检查点里的已完成段，而不是重跑旧段）。
    expect(resumedCalls[0]!.user).toContain('上一段末尾步骤摘要');
    expect(resumedCalls[0]!.user).toContain('TEST_RESUME_SEGMENT_1');

    const saved = store.getArgumentRecord(documentId)!;
    expect(saved.steps.map((step) => step.id)).toEqual(['s01', 's02']);
    expect(saved.steps.map((step) => step.summary)).toEqual(['TEST_RESUME_SEGMENT_1', 'TEST_RESUME_SEGMENT_2']);
    expect(saved.promptVersion).toBe('resume-test');
    expect(saved.extractionCoverage).toMatchObject({
      version: 'argument-coverage-v1',
      chunkCount: 2,
      completedChunks: 2,
      totalBlocks: 3,
      coveredBlocks: 3,
      fullCoverage: true
    });
    expect(validateRecordAgainstBlocks(saved, blocks)).toEqual([]);
    expect(store.getArgumentExtractCheckpoint(taskId)).toBeNull();
    store.close();
  });

  it('重启后无 checkpoint 的旧 running 任务仍标 failed；有 checkpoint 但原文/计划已变化的续跑安全失败且不写候选', async () => {
    const root = mkdtempSync(join(tmpdir(), 'studianda-argument-resume-legacy-'));
    roots.push(root);
    const documentId = 'doc-legacy';
    const { store, blocks } = prepareStore(root, documentId);
    const oldTask: ArgumentTaskStatus = {
      taskId: 'argument-old-running',
      documentId,
      status: 'running',
      stage: 'infer',
      done: 1,
      total: 2
    };
    store.saveArgumentTask(oldTask);
    // 先验证有 checkpoint 的任务不会被启动中断标记：
    const checkpointTask: ArgumentTaskStatus = {
      taskId: 'argument-stale-checkpoint',
      documentId: 'doc-stale',
      status: 'running',
      stage: 'infer',
      done: 1,
      total: 2
    };
    store.saveArgumentTask(checkpointTask);
    const plan = planArgumentChunks(blocks.blocks, { maxChars: 110 });
    store.saveArgumentExtractCheckpoint({
      taskId: checkpointTask.taskId,
      documentId: 'doc-stale',
      revision: 'rev-old-different',
      parserVersion: 'blocks/test',
      maxInputChars: 110,
      promptVersion: 'resume-test',
      replaceExisting: false,
      plan,
      segments: []
    });
    let staleCalls = 0;
    const service = createArgumentService({
      store,
      maxInputChars: 110,
      promptVersion: 'resume-test',
      infer: async () => {
        staleCalls += 1;
        throw new Error('不应在失效 checkpoint 下调模型');
      }
    });
    // interruptRunningTasks 为同步启动步骤：无 checkpoint 的旧任务已被如实标 failed。
    expect(store.getArgumentTask(oldTask.taskId)).toMatchObject({ status: 'failed', stage: 'failed' });
    expect(store.getArgumentTask(oldTask.taskId)?.error).toContain('中断');
    const staleFinal = await waitFor(
      () => {
        const status = service.getTask(checkpointTask.taskId);
        return status && status.status !== 'running' ? status : null;
      },
      '失效检查点任务失败'
    );
    expect(staleFinal.status).toBe('failed');
    expect(staleFinal.error).toContain('不能从检查点续跑');
    expect(staleCalls).toBe(0);
    expect(store.getArgumentRecord('doc-stale')).toBeNull();
    expect(store.getArgumentExtractCheckpoint(checkpointTask.taskId)).toBeNull();
    store.close();
  });
});
