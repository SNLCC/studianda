import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { DocumentBlocks } from '@studianda/shared';
import { Store } from '../src/store.js';
import { createArgumentService } from '../src/argument-model/service.js';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitDone(service: ReturnType<typeof createArgumentService>, taskId: string) {
  for (let i = 0; i < 300; i += 1) {
    const task = service.getTask(taskId);
    if (task && task.status !== 'running') return task;
    await sleep(10);
  }
  throw new Error('TEST_ADAPTIVE_TIMEOUT');
}

function rawStep(summary: string, blockId: string, quote: string): string {
  return JSON.stringify({
    steps: [
      {
        id: `TEST_STEP_${blockId}`,
        anchors: [{ blockId, hash: `hash-${blockId}`, quote }],
        summary,
        targets: []
      }
    ]
  });
}

describe('超时自适应再切分（明显占位文本）', () => {
  const roots: string[] = [];
  afterEach(() => {
    while (roots.length > 0) rmSync(roots.pop()!, { recursive: true, force: true });
  });

  it('大段两次超时后自动二分并完成，不重跑已完成首段，不丢覆盖/锚点', async () => {
    const root = mkdtempSync(join(tmpdir(), 'studianda-argument-adaptive-'));
    roots.push(root);
    const store = new Store(root);
    const documentId = 'doc-adaptive';
    const b1 = `TEST_B1_ALPHA_0001_${'X'.repeat(70)}`;
    const b2 = `TEST_B2_ALPHA_0002_${'Y'.repeat(10)}`;
    const b3 = `TEST_B3_ALPHA_0003_${'Z'.repeat(10)}`;
    const blocks: DocumentBlocks = {
      documentId,
      revision: 'rev-adaptive',
      parserVersion: 'blocks/test',
      sections: [],
      blocks: [
        { id: 'b1', page: 1, kind: 'paragraph', hash: 'hash-b1', text: b1 },
        { id: 'b2', page: 2, kind: 'paragraph', hash: 'hash-b2', text: b2 },
        { id: 'b3', page: 3, kind: 'paragraph', hash: 'hash-b3', text: b3 }
      ]
    } as unknown as DocumentBlocks;
    Object.assign(store, {
      getDocument: (id: string) =>
        id === documentId ? { id, name: 'TEST_ADAPTIVE_DOCUMENT', docCategory: 'paper', pages: 3 } : null,
      getDocumentBlocks: async () => blocks
    });
    const calls: string[] = [];
    const service = createArgumentService({
      store,
      maxInputChars: 120,
      minAdaptiveBudget: 40,
      maxAdaptiveDepth: 2,
      maxAdaptiveSplits: 4,
      promptVersion: 'adaptive-test',
      infer: async (_system: string, user: string) => {
        if (user.includes('[[b1|hash-b1]]')) {
          calls.push('b1');
          return rawStep('TEST_ADAPTIVE_SUMMARY_1', 'b1', 'TEST_B1_ALPHA_0001');
        }
        if (user.includes('[[b2|hash-b2]]') && user.includes('[[b3|hash-b3]]')) {
          calls.push('big');
          throw new Error('模型请求超时（360 秒没有响应）');
        }
        if (user.includes('[[b2|hash-b2]]')) {
          calls.push('b2');
          return rawStep('TEST_ADAPTIVE_SUMMARY_2', 'b2', 'TEST_B2_ALPHA_0002');
        }
        if (user.includes('[[b3|hash-b3]]')) {
          calls.push('b3');
          return rawStep('TEST_ADAPTIVE_SUMMARY_3', 'b3', 'TEST_B3_ALPHA_0003');
        }
        throw new Error('TEST_ADAPTIVE_UNEXPECTED_INPUT');
      }
    });
    const { taskId } = service.startExtract(documentId);
    const finished = await waitDone(service, taskId);
    expect(finished).toMatchObject({ status: 'done', stage: 'done', done: 3, total: 3, adaptiveSplits: 1 });
    expect(calls).toEqual(['b1', 'big', 'big', 'b2', 'b3']);
    const record = store.getArgumentRecord(documentId)!;
    expect(record.steps.map((step) => step.summary)).toEqual([
      'TEST_ADAPTIVE_SUMMARY_1',
      'TEST_ADAPTIVE_SUMMARY_2',
      'TEST_ADAPTIVE_SUMMARY_3'
    ]);
    expect(record.extractionCoverage).toMatchObject({
      chunkCount: 3,
      completedChunks: 3,
      totalBlocks: 3,
      coveredBlocks: 3,
      fullCoverage: true,
      adaptiveSplits: 1,
      maxAdaptiveDepth: 1
    });
    expect(record.extractionCoverage?.chunks.map((chunk) => chunk.adaptivePath ?? null)).toEqual([
      null,
      '2.1',
      '2.2'
    ]);
    expect(record.extractionCoverage?.adaptiveEvents?.[0]).toMatchObject({
      parentPath: '2',
      reason: 'timeout',
      childPaths: ['2.1', '2.2'],
      childBlockIds: [['b2'], ['b3']]
    });
    store.close();
  });
});
