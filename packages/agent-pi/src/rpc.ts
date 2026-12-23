import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { stripReasoningDraft } from '@studianda/shared';

export interface PiRpcOptions {
  executablePath: string;
  /** Node 可执行文件；PI 1.7 需要 Node >=22.19。 */
  nodePath: string;
  cwd: string;
  env?: NodeJS.ProcessEnv;
  /** 完整参数；提供时替代默认的 --mode rpc --no-session。 */
  args?: string[];
  extraArgs?: string[];
  onStderr?(text: string): void;
}

export type PiRpcEvent = Record<string, unknown> & { type?: string };

function assistantText(content: unknown): string {
  if (!Array.isArray(content)) return '';
  return content
    .filter((part): part is { type: 'text'; text: string } =>
      Boolean(part) && typeof part === 'object' &&
      (part as { type?: unknown }).type === 'text' && typeof (part as { text?: unknown }).text === 'string'
    )
    .map((part) => part.text)
    .join('');
}

/**
 * 把 PI/上游服务商的原始错误转成用户可读、可操作的提示。
 *
 * 模型服务商的内容审核拒答（finish_reason / stopReason = content_filter）会由
 * PI 写成 "Provider finish_reason: content_filter" 或
 * "Unhandled stop reason: content_filter"。直接透传会给用户看一串内部字段，
 * 既不知道为什么失败，也不知道下一步能做什么。
 */
export function formatPromptError(raw: string): string {
  const text = raw.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() || raw.trim() || '模型服务请求失败';
  if (/content[\s_-]*filter/i.test(text)) {
    return '模型服务商的内容安全审核拒绝了本次生成（content_filter），未返回正文。可尝试切换为其他模型，或调整提问后重试。';
  }
  return text.length > 500 ? text.slice(0, 500) + '…' : text;
}

interface PendingRequest {
  resolve(value: Record<string, unknown>): void;
  reject(error: Error): void;
}

export class PiRpcClient {
  private child: ChildProcessWithoutNullStreams | null = null;
  private pending = new Map<string, PendingRequest>();
  private listeners = new Set<(event: PiRpcEvent) => void>();
  private nextId = 1;
  private stdoutBuffer = '';
  private stderrBuffer = '';
  private settledWaiters = new Set<() => void>();
  private settled = true;

  constructor(private readonly options: PiRpcOptions) {}

  /** 当前 PI 子进程 PID；用于应用退出时同步结束整个进程树。 */
  get pid(): number | undefined {
    // 只返回仍存活的子进程 PID，避免退出时 taskkill 一个已被系统复用的 PID。
    return this.child && this.child.exitCode == null && this.child.signalCode == null
      ? this.child.pid
      : undefined;
  }

  /** 应用退出时的同步终止：不发协议消息、不等待 5 秒。 */
  terminate(): void {
    const child = this.child;
    this.child = null;
    for (const request of this.pending.values()) request.reject(new Error('PI RPC 已关闭'));
    this.pending.clear();
    if (!child) return;
    try { child.kill(); } catch { /* 进程可能已经退出 */ }
  }

  onEvent(listener: (event: PiRpcEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async start(): Promise<void> {
    if (this.child) return;
    const args = this.options.args ?? [this.options.executablePath, '--mode', 'rpc', '--no-session', ...(this.options.extraArgs ?? [])];
    if (this.options.args) args.unshift(this.options.executablePath);
    const child = spawn(this.options.nodePath, args, {
      cwd: this.options.cwd,
      env: { ...process.env, ...(this.options.env ?? {}) },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.child = child;
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => this.consumeStdout(chunk));
    child.stderr.on('data', (chunk: string) => {
      this.stderrBuffer += chunk;
      if (this.stderrBuffer.length > 16_000) this.stderrBuffer = this.stderrBuffer.slice(-16_000);
      this.options.onStderr?.(chunk);
    });
    child.on('exit', (code, signal) => {
      const error = new Error('PI RPC 进程退出：' + (signal ?? code));
      for (const request of this.pending.values()) request.reject(error);
      this.pending.clear();
      this.child = null;
      this.settleWaiters();
    });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('PI RPC 启动超时')), 15_000);
      child.once('spawn', () => { clearTimeout(timer); resolve(); });
      child.once('error', (error) => { clearTimeout(timer); reject(error); });
    });
  }

  private consumeStdout(chunk: string): void {
    this.stdoutBuffer += chunk;
    for (;;) {
      const newline = this.stdoutBuffer.indexOf('\n');
      if (newline < 0) return;
      const line = this.stdoutBuffer.slice(0, newline).replace(/\r$/, '');
      this.stdoutBuffer = this.stdoutBuffer.slice(newline + 1);
      if (!line.trim()) continue;
      let record: PiRpcEvent;
      try { record = JSON.parse(line) as PiRpcEvent; } catch { continue; }
      if (record.type === 'response' && typeof record.id === 'string') {
        const request = this.pending.get(record.id);
        if (request) {
          this.pending.delete(record.id);
          if (record.success === false) request.reject(new Error(String(record.error ?? 'PI command failed')));
          else request.resolve(record);
        }
        continue;
      }
      for (const listener of this.listeners) listener(record);
      if (record.type === 'agent_settled') { this.settled = true; this.settleWaiters(); }
    }
  }

  private settleWaiters(): void {
    for (const waiter of this.settledWaiters) waiter();
    this.settledWaiters.clear();
  }

  private request(command: Record<string, unknown>, timeoutMs = 30_000): Promise<Record<string, unknown>> {
    const child = this.child;
    if (!child) return Promise.reject(new Error('PI RPC 未启动'));
    const id = 'pi-' + this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('PI RPC 命令超时：' + String(command.type ?? '')));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (value) => { clearTimeout(timer); resolve(value); },
        reject: (error) => { clearTimeout(timer); reject(error); },
      });
      child.stdin.write(JSON.stringify({ ...command, id }) + '\n');
    });
  }

  async getState(): Promise<{ sessionId?: string; sessionName?: string; model?: unknown; thinkingLevel?: string; isStreaming?: boolean }> {
    await this.start();
    const response = await this.request({ type: 'get_state' }, 15_000);
    return (response.data ?? {}) as { sessionId?: string; sessionName?: string; model?: unknown; thinkingLevel?: string; isStreaming?: boolean };
  }

  /**
   * 读取当前 PI 会话的消息（含此前的 toolResult）。
   * 仅用于恢复历史工具来源的引用缓存；会话本身仍由 PI 管理。
   */
  async getMessages(): Promise<unknown[]> {
    await this.start();
    const response = await this.request({ type: 'get_messages' }, 30_000);
    const messages = (response.data as { messages?: unknown } | undefined)?.messages;
    return Array.isArray(messages) ? messages : [];
  }

  /** 当前模型官方支持的思考档位；不支持思考的模型返回 ['off']。 */
  async getAvailableThinkingLevels(): Promise<string[]> {
    await this.start();
    const response = await this.request({ type: 'get_available_thinking_levels' }, 15_000);
    const levels = (response.data as { levels?: unknown } | undefined)?.levels;
    return Array.isArray(levels) ? levels.filter((item): item is string => typeof item === 'string') : [];
  }

  /** 为当前会话设置思考档位；PI 会按当前模型能力裁剪。 */
  async setThinkingLevel(level: string): Promise<void> {
    await this.start();
    await this.request({ type: 'set_thinking_level', level }, 15_000);
  }

  async prompt(
    message: string,
    timeoutMs = 600_000,
    images?: Array<{ data: string; mimeType: string }>
  ): Promise<{ text: string; eventCount: number }> {
    await this.start();
    this.settled = false;
    const textParts: string[] = [];
    let finalText = '';
    let errorMessage = '';
    let sawAssistantEnd = false;
    let eventCount = 0;
    const unsubscribe = this.onEvent((event) => {
      eventCount += 1;
      if (event.type === 'message_end') {
        const message = event.message as {
          role?: unknown;
          content?: unknown;
          stopReason?: unknown;
          errorMessage?: unknown;
        } | undefined;
        if (message?.role !== 'assistant') return;
        sawAssistantEnd = true;
        const text = assistantText(message.content);
        if (message.stopReason === 'error') {
          errorMessage = typeof message.errorMessage === 'string' && message.errorMessage.trim()
            ? message.errorMessage
            : '模型服务请求失败';
        } else if (message.stopReason === 'aborted') {
          errorMessage = '生成已停止';
        } else if (message.stopReason !== 'pending') {
          // 自动重试成功后，后续成功的 assistant 消息清除此前的临时错误。
          errorMessage = '';
          // 只有最终回答（stop / length）才进入结果；带工具调用的中间消息文本不展示。
          if ((message.stopReason === 'stop' || message.stopReason === 'length') && text) finalText = text;
        }
        return;
      }
      if (event.type !== 'message_update') return;
      const assistant = event.assistantMessageEvent as { type?: unknown; delta?: unknown } | undefined;
      if (assistant?.type === 'text_delta' && typeof assistant.delta === 'string') textParts.push(assistant.delta);
    });
    const finish = (): { text: string; eventCount: number } => {
      if (errorMessage) throw new Error('模型服务请求失败：' + formatPromptError(errorMessage));
      return { text: stripReasoningDraft(sawAssistantEnd ? finalText : textParts.join('')), eventCount };
    };
    try {
      const payload: Record<string, unknown> = { type: 'prompt', message };
      if (images && images.length > 0) {
        payload.images = images.map((image) => ({ type: 'image', data: image.data, mimeType: image.mimeType }));
      }
      const response = await this.request(payload, timeoutMs);
      const data = response.data as { disposition?: unknown } | undefined;
      if (data?.disposition === 'handled') return finish();
      if (this.settled) return finish();
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('PI prompt 完成超时')), timeoutMs);
        const waiter = () => { clearTimeout(timer); resolve(); };
        this.settledWaiters.add(waiter);
      });
      return finish();
    } finally {
      unsubscribe();
    }
  }

  respondUi(id: string, response: Record<string, unknown>): void {
    if (!this.child) return;
    this.child.stdin.write(JSON.stringify({ type: 'extension_ui_response', id, ...response }) + '\n');
  }

  async abort(): Promise<void> {
    if (!this.child) return;
    await this.request({ type: 'abort' }, 15_000).catch(() => undefined);
  }

  async stop(): Promise<void> {
    const child = this.child;
    this.child = null;
    for (const request of this.pending.values()) request.reject(new Error('PI RPC 已关闭'));
    this.pending.clear();
    if (!child) return;
    child.stdin.end();
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => { child.kill(); resolve(); }, 5000);
      child.once('exit', () => { clearTimeout(timer); resolve(); });
    });
  }
}
