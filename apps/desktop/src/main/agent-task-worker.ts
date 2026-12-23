/**
 * 内置助手后台长任务 worker：认领 Core 里排队任务，用独立的 PI 进程逐轮推进。
 *
 * 设计要点：
 * - 独立 agent-dir（`tasks/<taskId>/pi-home`）与会话 id（`bg-<taskId>`），不与前台 PI 抢
 *   models.json / sessions，也不会把后台内容写进用户当前对话；
 * - 工作区沿用任务所属会话的目录，后台写的草稿前台可见；
 * - 后台 bridge 带 `--background`：写/整理授权直接失败，不阻塞等待不在场的用户；
 * - 进度与日志写回 Core，页面关掉再打开仍能看到；进程退出时 Core 会把 running 改判 interrupted；
 * - 取消在轮次边界生效（在途 prompt 不强行打断，避免计费结果不明的内容被丢弃）。
 */
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { PiRpcClient, detectPiInstall, piRuntimeArgs, writePiRuntimeConfig } from '@studianda/agent-pi';

export interface AgentTaskRuntimeConfig {
  baseUrl: string;
  model: string;
  apiKey: string;
  apiType: 'openai' | 'anthropic' | 'openai-responses';
  authType: 'api_key' | 'plan';
  headers: Record<string, string>;
  supportsVision: boolean;
}

export interface AgentTaskRow {
  id: string;
  sessionId: string;
  surface: string;
  kind: string;
  status: string;
  prompt: string;
  rounds: number;
  maxRounds: number;
  progress: unknown;
  log: unknown;
  error: string;
}

export interface AgentTaskWorkerOptions {
  coreRequest(method: 'GET' | 'POST' | 'DELETE', route: string, body?: unknown): Promise<{ status: number; data: unknown }>;
  piRoot: string;
  dataDir: string;
  bridgePath: string;
  runtimeConfig(): Promise<AgentTaskRuntimeConfig | null>;
  log?(message: string): void;
}

const ROUND_TIMEOUT_MS = 15 * 60 * 1000;
const POLL_INTERVAL_MS = 3000;

function buildRoundPrompt(task: AgentTaskRow, round: number): string {
  const head = task.kind === 'goal'
    ? '这是一个后台 goal 循环任务：每轮你都会重新收到同一个目标，请继续推进。'
    : '这是一个后台长任务，可能在多轮里继续推进。';
  return [
    head,
    `任务目标：${task.prompt}`,
    `当前第 ${round}/${task.maxRounds} 轮。工作区在当前目录，可用 files 工具读写草稿；会话附件用 files 的 root=attachments 读取。`,
    '约束：后台任务没有用户在场，写入/整理授权会直接失败；只做读取、检索与工作区草稿。',
    '完成标准达成后，请在回答最后单独一行输出 [TASK_DONE]；未完成则继续推进，不要输出该标记。',
    '每轮尽量只做必要工具调用，避免重复读取同一内容。'
  ].join('\n');
}

export function startAgentTaskWorker(options: AgentTaskWorkerOptions): { stop(): void } {
  const log = options.log ?? (() => undefined);
  let stopped = false;
  let running = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const finish = async (taskId: string, body: Record<string, unknown>): Promise<void> => {
    await options.coreRequest('POST', `/agent/tasks/${encodeURIComponent(taskId)}/finish`, body).catch(() => undefined);
  };

  const runTask = async (task: AgentTaskRow): Promise<void> => {
    const runtimeConfig = await options.runtimeConfig().catch(() => null);
    if (!runtimeConfig) {
      await finish(task.id, { status: 'failed', error: '未配置对话模型，后台任务无法运行。' });
      return;
    }
    const info = detectPiInstall(options.piRoot);
    if (!info) {
      await finish(task.id, { status: 'failed', error: '内置助手尚未安装。' });
      return;
    }
    const sessionKey = task.sessionId || 'task-' + task.id;
    const workspace = task.surface === 'workspace'
      ? path.join(options.piRoot, 'agent-workspace', 'sessions', sessionKey)
      : path.join(options.piRoot, 'agent-workspace', 'reader', 'sessions', sessionKey);
    const agentDir = path.join(options.piRoot, 'tasks', task.id, 'pi-home');
    mkdirSync(workspace, { recursive: true });
    mkdirSync(agentDir, { recursive: true });
    const config = writePiRuntimeConfig({
      agentDir,
      piExecutablePath: info.executablePath,
      baseUrl: runtimeConfig.baseUrl,
      model: runtimeConfig.model,
      apiType: runtimeConfig.apiType,
      authType: runtimeConfig.authType,
      headers: runtimeConfig.headers,
      bridgeCommand: process.execPath,
      bridgeArgs: [
        options.bridgePath,
        '--data-dir', options.dataDir,
        '--agent-name', task.surface === 'workspace' ? 'pi-workspace' : 'pi',
        '--internal',
        '--background',
        '--workspace', workspace,
        '--session-id', sessionKey
      ],
      bridgeEnv: { ELECTRON_RUN_AS_NODE: '1' },
      supportsVision: runtimeConfig.supportsVision
    });
    const runtime = new PiRpcClient({
      executablePath: info.executablePath,
      nodePath: process.execPath,
      cwd: workspace,
      env: { ELECTRON_RUN_AS_NODE: '1', STUDIANDA_PI_API_KEY: runtimeConfig.apiKey || 'studianda-local' },
      args: piRuntimeArgs(config, { sessionId: 'bg-' + task.id })
    });
    let rounds = Number.isFinite(task.rounds) ? task.rounds : 0;
    const logs: string[] = Array.isArray(task.log) ? (task.log as string[]).slice(-100) : [];
    try {
      await runtime.start();
      for (let round = rounds + 1; round <= task.maxRounds; round += 1) {
        // 每轮开始前看一次状态：用户在界面上点了停止就收尾。
        const current = await options.coreRequest('GET', `/agent/tasks/${encodeURIComponent(task.id)}`).catch(() => null);
        const status = (current?.data as { task?: { status?: string } } | null)?.task?.status;
        if (status === 'cancelling' || status === 'cancelled') {
          await finish(task.id, { status: 'cancelled', rounds, log: logs });
          return;
        }
        const result = await runtime.prompt(buildRoundPrompt(task, round), ROUND_TIMEOUT_MS);
        rounds = round;
        const text = (result.text ?? '').trim();
        logs.push(`[第 ${round} 轮] ${text.slice(-1200)}`);
        const done = /\[TASK_DONE\]/.test(text);
        await options.coreRequest('POST', `/agent/tasks/${encodeURIComponent(task.id)}/progress`, {
          rounds,
          progress: { round, maxRounds: task.maxRounds, lastText: text.slice(-800), updatedAt: new Date().toISOString() },
          log: logs.slice(-50)
        }).catch(() => undefined);
        if (done) {
          await finish(task.id, { status: 'done', rounds, progress: { round, maxRounds: task.maxRounds, lastText: text.slice(-800) }, log: logs.slice(-50) });
          return;
        }
      }
      await finish(task.id, {
        status: 'failed',
        rounds,
        error: '达到最大轮数仍未完成；可以 resume 继续，或把目标拆小后重试。',
        log: logs.slice(-50)
      });
    } catch (error) {
      await finish(task.id, {
        status: 'failed',
        rounds,
        error: error instanceof Error ? error.message : String(error),
        log: logs.slice(-50)
      });
    } finally {
      await runtime.stop().catch(() => undefined);
    }
  };

  const tick = async (): Promise<void> => {
    if (stopped || running) return;
    running = true;
    try {
      const claimed = await options.coreRequest('POST', '/agent/tasks/claim', {});
      const task = claimed.status === 200 ? (claimed.data as { task?: AgentTaskRow | null } | null)?.task ?? null : null;
      if (task) {
        log(`claim ${task.id} (${task.kind}, ${task.maxRounds} rounds)`);
        await runTask(task);
      }
    } catch (error) {
      log('worker error: ' + (error instanceof Error ? error.message : String(error)));
    } finally {
      running = false;
      if (!stopped) timer = setTimeout(() => void tick(), POLL_INTERVAL_MS);
    }
  };

  timer = setTimeout(() => void tick(), POLL_INTERVAL_MS);
  return {
    stop(): void {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
    }
  };
}
