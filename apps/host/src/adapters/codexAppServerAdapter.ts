import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import type { ApprovalRequest, LogEntry, TerminalSize } from "@codex-remote/shared";
import type { AgentAdapter, AgentEvent, StartSessionInput } from "./agentAdapter.js";

interface CodexAppServerAdapterOptions {
  codexCommand?: string;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
}

interface PendingRpcRequest {
  resolve: (value: unknown) => void;
  reject: (reason?: unknown) => void;
}

export class CodexAppServerAdapter implements AgentAdapter {
  private readonly emitter = new EventEmitter();
  private readonly codexCommand: string;
  private readonly cwd?: string;
  private readonly env?: NodeJS.ProcessEnv;

  private child: ChildProcessWithoutNullStreams | null = null;
  private sessionId: string | null = null;
  private threadId: string | null = null;
  private requestMap = new Map<string, PendingRpcRequest>();
  private stdoutBuffer = "";
  private terminalInputBuffer = "";

  constructor(options: CodexAppServerAdapterOptions = {}) {
    this.codexCommand = options.codexCommand ?? "codex";
    this.cwd = options.cwd;
    this.env = options.env;
  }

  async startSession(input: StartSessionInput): Promise<void> {
    if (this.child) {
      throw new Error("Codex App Server already running.");
    }

    this.sessionId = input.sessionId;

    this.child = spawn(this.codexCommand, ["app-server"], {
      cwd: this.cwd,
      env: {
        ...process.env,
        ...this.env,
      },
      stdio: "pipe",
    });

    this.child.stdout.on("data", (chunk: Buffer) => {
      this.handleStdout(chunk.toString("utf8"));
    });

    this.child.stderr.on("data", (chunk: Buffer) => {
      this.emitLog("stderr", chunk.toString("utf8"));
    });

    this.child.on("error", (error) => {
      this.emit({
        type: "agent.failed",
        payload: {
          sessionId: input.sessionId,
          message: error.message,
          details: { stack: error.stack },
          ts: new Date().toISOString(),
        },
      });
      this.cleanup();
    });

    this.child.on("close", (code) => {
      const sessionId = this.sessionId ?? input.sessionId;

      if (code === 0) {
        this.emit({
          type: "agent.completed",
          payload: {
            sessionId,
            ts: new Date().toISOString(),
          },
        });
      } else {
        this.emit({
          type: "agent.failed",
          payload: {
            sessionId,
            message: `App Server exited with code ${code ?? "unknown"}.`,
            code: code == null ? undefined : String(code),
            ts: new Date().toISOString(),
          },
        });
      }

      this.cleanup();
    });

    this.emit({
      type: "agent.started",
      payload: {
        sessionId: input.sessionId,
        task: input.task ?? null,
        ts: new Date().toISOString(),
      },
    });

    const startResult = await this.rpc("thread/start", {
      cwd: this.cwd,
    });

    const threadId =
      typeof startResult === "object" &&
      startResult !== null &&
      "thread_id" in startResult &&
      typeof (startResult as any).thread_id === "string"
        ? (startResult as any).thread_id
        : input.sessionId;

    this.threadId = threadId;

    if (input.task?.trim()) {
      await this.rpc("thread/input", {
        thread_id: this.threadId,
        input: input.task.trim(),
      });
    }
  }

  async sendInstruction(sessionId: string, instruction: string): Promise<void> {
    this.ensureSession(sessionId);
    this.ensureThread();

    await this.rpc("thread/input", {
      thread_id: this.threadId,
      input: instruction,
    });
  }

  async sendTerminalInput(sessionId: string, data: string): Promise<void> {
    this.ensureSession(sessionId);
    this.emitTerminal(data);
    this.terminalInputBuffer += data.replace(/\r/g, "\n");

    const instructions: string[] = [];
    while (true) {
      const newlineIndex = this.terminalInputBuffer.indexOf("\n");
      if (newlineIndex === -1) break;

      const nextInstruction = this.terminalInputBuffer.slice(0, newlineIndex).trim();
      this.terminalInputBuffer = this.terminalInputBuffer.slice(newlineIndex + 1);

      if (nextInstruction) {
        instructions.push(nextInstruction);
      }
    }

    for (const instruction of instructions) {
      await this.sendInstruction(sessionId, instruction);
    }
  }

  async resizeTerminal(_sessionId: string, _size: TerminalSize): Promise<void> {}

  async approve(sessionId: string, approvalId: string): Promise<void> {
    this.ensureSession(sessionId);
    this.ensureThread();

    await this.rpc("thread/approve", {
      thread_id: this.threadId,
      approval_id: approvalId,
      decision: "approve",
    });
  }

  async reject(sessionId: string, approvalId: string, reason?: string): Promise<void> {
    this.ensureSession(sessionId);
    this.ensureThread();

    await this.rpc("thread/approve", {
      thread_id: this.threadId,
      approval_id: approvalId,
      decision: "reject",
      reason,
    });
  }

  async stop(sessionId: string): Promise<void> {
    this.ensureSession(sessionId);
    if (this.threadId) {
      await this.rpc("thread/stop", {
        thread_id: this.threadId,
      }).catch(() => {});
    }
    this.child?.kill("SIGTERM");
  }

  onEvent(listener: (event: AgentEvent) => void): () => void {
    this.emitter.on("event", listener);
    return () => this.emitter.off("event", listener);
  }

  private emit(event: AgentEvent): void {
    this.emitter.emit("event", event);
  }

  private emitLog(stream: "stdout" | "stderr" | "system", chunk: string): void {
    const sessionId = this.sessionId;
    if (!sessionId) return;

    const lines = chunk
      .split(/\r?\n/)
      .map((line) => line.trimEnd())
      .filter(Boolean);

    for (const line of lines) {
      const entry: LogEntry = {
        id: randomUUID(),
        ts: new Date().toISOString(),
        stream,
        line,
      };

      this.emit({
        type: "agent.output",
        payload: {
          sessionId,
          entry,
        },
      });
    }

    this.emitTerminal(chunk);
  }

  private emitTerminal(data: string): void {
    if (!this.sessionId || !data) return;

    this.emit({
      type: "agent.terminal",
      payload: {
        sessionId: this.sessionId,
        data,
        ts: new Date().toISOString(),
      },
    });
  }

  private handleStdout(chunk: string): void {
    this.stdoutBuffer += chunk;

    while (true) {
      const newlineIndex = this.stdoutBuffer.indexOf("\n");
      if (newlineIndex === -1) break;

      const line = this.stdoutBuffer.slice(0, newlineIndex).trim();
      this.stdoutBuffer = this.stdoutBuffer.slice(newlineIndex + 1);

      if (!line) continue;

      let message: any;
      try {
        message = JSON.parse(line);
      } catch {
        this.emitLog("system", line);
        continue;
      }

      if (message.id && this.requestMap.has(message.id)) {
        const pending = this.requestMap.get(message.id)!;
        this.requestMap.delete(message.id);

        if (message.error) {
          pending.reject(new Error(message.error.message ?? "RPC request failed."));
        } else {
          pending.resolve(message.result);
        }
        continue;
      }

      this.handleNotification(message);
    }
  }

  private handleNotification(message: any): void {
    const sessionId = this.sessionId;
    if (!sessionId) return;

    const method = message.method ?? message.type ?? "unknown";
    const params = message.params ?? message.payload ?? {};

    this.emitLog("system", `[rpc] ${method}`);

    if (method.includes("approval")) {
      const approvalId = params.approval_id ?? params.id ?? randomUUID();

      const approval: ApprovalRequest = {
        id: String(approvalId),
        kind: "unknown",
        title: params.title ?? "Approval required",
        summary: params.summary ?? params.message ?? method,
        details: {
          raw: params,
          files: Array.isArray(params.files) ? params.files : undefined,
          diffPreview: typeof params.diff === "string" ? params.diff : undefined,
          command: typeof params.command === "string" ? params.command : undefined,
        },
        createdAt: new Date().toISOString(),
        expiresAt: null,
      };

      this.emit({
        type: "agent.approval_required",
        payload: {
          sessionId,
          approval,
        },
      });

      return;
    }

    if (method.includes("completed") || method.includes("done")) {
      this.emit({
        type: "agent.completed",
        payload: {
          sessionId,
          ts: new Date().toISOString(),
        },
      });
      return;
    }

    if (typeof params.message === "string") {
      this.emitLog("stdout", params.message);
    }
  }

  private rpc(method: string, params: Record<string, unknown>): Promise<unknown> {
    if (!this.child) {
      throw new Error("App Server process is not running.");
    }

    const id = randomUUID();
    const payload = {
      id,
      method,
      params,
    };

    return new Promise((resolve, reject) => {
      this.requestMap.set(id, { resolve, reject });
      this.child!.stdin.write(`${JSON.stringify(payload)}\n`);
    });
  }

  private ensureSession(sessionId: string): void {
    if (!this.sessionId || this.sessionId !== sessionId) {
      throw new Error(`Session ${sessionId} is not active.`);
    }
  }

  private ensureThread(): void {
    if (!this.threadId) {
      throw new Error("No active Codex thread.");
    }
  }

  private cleanup(): void {
    for (const pending of this.requestMap.values()) {
      pending.reject(new Error("App Server shut down."));
    }
    this.requestMap.clear();
    this.child = null;
    this.sessionId = null;
    this.threadId = null;
    this.stdoutBuffer = "";
    this.terminalInputBuffer = "";
  }
}
