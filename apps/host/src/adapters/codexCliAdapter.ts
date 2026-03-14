import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { spawn, type IPty } from "node-pty";
import type { ApprovalKind, ApprovalRequest, LogEntry, TerminalSize } from "@codex-remote/shared";
import type { AgentAdapter, AgentEvent, StartSessionInput } from "./agentAdapter.js";

interface PendingApprovalController {
  approval: ApprovalRequest;
  resolve: (decision: "approved" | "rejected", reason?: string) => void;
}

interface CodexCliAdapterOptions {
  codexCommand?: string;
  codexArgs?: string[];
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  resumeMode?: "fresh" | "last" | "id";
  resumeId?: string;
  localMirror?: boolean;
}

export class CodexCliAdapter implements AgentAdapter {
  private readonly emitter = new EventEmitter();
  private readonly codexCommand: string;
  private readonly codexArgs: string[];
  private readonly cwd?: string;
  private readonly env?: NodeJS.ProcessEnv;
  private readonly resumeMode: "fresh" | "last" | "id";
  private readonly resumeId?: string;
  private readonly localMirror: boolean;

  private pty: IPty | null = null;
  private activeSessionId: string | null = null;
  private pendingApproval: PendingApprovalController | null = null;
  private logBuffer = "";
  private stopWaiters: Array<() => void> = [];
  private localMirrorAttached = false;
  private localMirrorRawMode = false;
  private readonly localInputHandler = (chunk: string | Buffer) => {
    if (!this.pty) {
      return;
    }

    this.pty.write(typeof chunk === "string" ? chunk : chunk.toString("utf8"));
  };

  constructor(options: CodexCliAdapterOptions = {}) {
    this.codexCommand = options.codexCommand ?? "codex";
    this.codexArgs = options.codexArgs ?? [];
    this.cwd = options.cwd;
    this.env = options.env;
    this.resumeMode = options.resumeMode ?? "fresh";
    this.resumeId = options.resumeId;
    this.localMirror = options.localMirror ?? process.stdin.isTTY ?? false;
  }

  async startSession(input: StartSessionInput): Promise<void> {
    if (this.pty) {
      throw new Error("Codex PTY already running.");
    }

    this.activeSessionId = input.sessionId;

    const args = [...this.codexArgs];
    if (input.resumeSessionId?.trim()) {
      args.push("resume", input.resumeSessionId.trim());
    } else if (input.resumeLast) {
      args.push("resume", "--last");
    } else if (this.resumeMode === "id" && this.resumeId) {
      args.push("resume", this.resumeId);
    } else if (this.resumeMode === "last") {
      args.push("resume", "--last");
    } else if (input.task?.trim()) {
      args.push(input.task.trim());
    }

    const launch = resolvePtyLaunch(this.codexCommand, args);

    this.pty = spawn(launch.command, launch.args, {
      name: process.env.TERM || "xterm-256color",
      cols: input.terminalSize.cols,
      rows: input.terminalSize.rows,
      cwd: this.cwd,
      env: {
        ...process.env,
        ...this.env,
      },
    });

    this.emit({
      type: "agent.started",
      payload: {
        sessionId: input.sessionId,
        task: input.task ?? null,
        ts: new Date().toISOString(),
      },
    });

    this.pty.onData((data) => {
      if (this.localMirrorAttached) {
        process.stdout.write(data);
      }
      this.emitTerminal(data);
      this.handleLogBuffer(data);
    });

    this.attachLocalMirror();

    const resumedInstruction = input.task?.trim();
    if ((this.resumeMode === "id" || this.resumeMode === "last") && resumedInstruction) {
      setTimeout(() => {
        this.pty?.write(`${resumedInstruction}\r`);
      }, 900);
    }

    this.pty.onExit(({ exitCode, signal }) => {
      const sessionId = this.activeSessionId ?? input.sessionId;

      if (signal) {
        this.emit({
          type: "agent.stopped",
          payload: {
            sessionId,
            ts: new Date().toISOString(),
          },
        });
      } else if (exitCode === 0) {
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
            message: `Codex exited with code ${exitCode ?? "unknown"}.`,
            code: exitCode == null ? undefined : String(exitCode),
            ts: new Date().toISOString(),
          },
        });
      }

      this.cleanup();
    });
  }

  async sendInstruction(sessionId: string, instruction: string): Promise<void> {
    this.ensureSession(sessionId);
    this.ensurePty();

    this.pty!.write(`${instruction.trim()}\r`);
  }

  async sendTerminalInput(sessionId: string, data: string): Promise<void> {
    this.ensureSession(sessionId);
    this.ensurePty();
    this.pty!.write(data);
  }

  async resizeTerminal(sessionId: string, size: TerminalSize): Promise<void> {
    this.ensureSession(sessionId);
    this.ensurePty();
    this.pty!.resize(size.cols, size.rows);
  }

  async approve(sessionId: string, approvalId: string): Promise<void> {
    this.ensureSession(sessionId);

    if (!this.pendingApproval || this.pendingApproval.approval.id !== approvalId) {
      throw new Error(`No matching pending approval for ${approvalId}.`);
    }

    const controller = this.pendingApproval;
    this.pendingApproval = null;
    controller.resolve("approved");
  }

  async reject(sessionId: string, approvalId: string, reason?: string): Promise<void> {
    this.ensureSession(sessionId);

    if (!this.pendingApproval || this.pendingApproval.approval.id !== approvalId) {
      throw new Error(`No matching pending approval for ${approvalId}.`);
    }

    const controller = this.pendingApproval;
    this.pendingApproval = null;
    controller.resolve("rejected", reason);
  }

  async stop(sessionId: string): Promise<void> {
    this.ensureSession(sessionId);
    this.ensurePty();
    await new Promise<void>((resolve) => {
      this.stopWaiters.push(resolve);
      this.pty!.kill("SIGTERM");
    });
  }

  onEvent(listener: (event: AgentEvent) => void): () => void {
    this.emitter.on("event", listener);
    return () => {
      this.emitter.off("event", listener);
    };
  }

  private emit(event: AgentEvent): void {
    this.emitter.emit("event", event);
  }

  private emitTerminal(data: string): void {
    const sessionId = this.activeSessionId;
    if (!sessionId || !data) return;

    this.emit({
      type: "agent.terminal",
      payload: {
        sessionId,
        data,
        ts: new Date().toISOString(),
      },
    });
  }

  private handleLogBuffer(rawText: string): void {
    const sessionId = this.activeSessionId;
    if (!sessionId) return;

    this.logBuffer += rawText.replace(/\r(?!\n)/g, "\n");

    while (true) {
      const newlineIndex = this.logBuffer.indexOf("\n");
      if (newlineIndex === -1) {
        break;
      }

      const rawLine = this.logBuffer.slice(0, newlineIndex);
      this.logBuffer = this.logBuffer.slice(newlineIndex + 1);

      const line = stripAnsi(rawLine).trimEnd();
      if (!line.trim()) {
        continue;
      }

      const logEntry: LogEntry = {
        id: randomUUID(),
        ts: new Date().toISOString(),
        stream: "stdout",
        line,
      };

      this.emit({
        type: "agent.output",
        payload: {
          sessionId,
          entry: logEntry,
        },
      });

      const approval = this.parseApprovalRequest(line);
      if (approval && !this.pendingApproval) {
        this.pauseForApproval(sessionId, approval).catch((error: unknown) => {
          this.emit({
            type: "agent.failed",
            payload: {
              sessionId,
              message: error instanceof Error ? error.message : "Approval loop failed.",
              details: error,
              ts: new Date().toISOString(),
            },
          });
        });
      }
    }
  }

  private parseApprovalRequest(line: string): ApprovalRequest | null {
    const lower = line.toLowerCase();

    if (!lower.includes("[approval]")) {
      return null;
    }

    const kind = this.inferApprovalKind(lower);
    const title = line.replace(/\[approval\]\s*/i, "").trim() || "Approval required";

    return {
      id: randomUUID(),
      kind,
      title,
      summary: title,
      details: {
        raw: { line },
      },
      createdAt: new Date().toISOString(),
      expiresAt: null,
    };
  }

  private inferApprovalKind(line: string): ApprovalKind {
    if (line.includes("patch")) return "patch_apply";
    if (line.includes("write")) return "file_write";
    if (line.includes("delete") || line.includes("remove") || line.includes("rm ")) {
      return "destructive_action";
    }
    if (line.includes("command") || line.includes("run")) return "command_execute";
    return "unknown";
  }

  private async pauseForApproval(sessionId: string, approval: ApprovalRequest): Promise<void> {
    this.ensurePty();

    const decision = await new Promise<{ decision: "approved" | "rejected"; reason?: string }>(
      (resolve) => {
        this.pendingApproval = {
          approval,
          resolve: (nextDecision, reason) => resolve({ decision: nextDecision, reason }),
        };

        this.emit({
          type: "agent.approval_required",
          payload: {
            sessionId,
            approval,
          },
        });
      },
    );

    if (decision.decision === "approved") {
      this.pty!.write("yes\r");
      return;
    }

    this.pty!.write("no\r");
    if (decision.reason?.trim()) {
      this.pty!.write(`${decision.reason.trim()}\r`);
    }
  }

  private ensurePty(): void {
    if (!this.pty) {
      throw new Error("Codex PTY is not running.");
    }
  }

  private ensureSession(sessionId: string): void {
    if (!this.activeSessionId || this.activeSessionId !== sessionId) {
      throw new Error(`Session ${sessionId} is not active.`);
    }
  }

  private cleanup(): void {
    this.detachLocalMirror();
    this.pendingApproval = null;
    this.logBuffer = "";
    this.pty = null;
    this.activeSessionId = null;
    const waiters = this.stopWaiters.splice(0);
    for (const resolve of waiters) {
      resolve();
    }
  }

  private attachLocalMirror(): void {
    if (!this.localMirror || this.localMirrorAttached || !process.stdin.isTTY || !process.stdout.isTTY) {
      return;
    }

    const stdin = process.stdin;
    this.localMirrorRawMode = Boolean(stdin.isRaw);
    stdin.setRawMode?.(true);
    stdin.resume();
    stdin.on("data", this.localInputHandler);
    this.localMirrorAttached = true;
  }

  private detachLocalMirror(): void {
    if (!this.localMirrorAttached || !process.stdin.isTTY) {
      this.localMirrorAttached = false;
      return;
    }

    const stdin = process.stdin;
    stdin.off("data", this.localInputHandler);
    stdin.setRawMode?.(this.localMirrorRawMode);
    this.localMirrorAttached = false;
  }
}

function stripAnsi(value: string): string {
  return value.replace(/\u001B\[[0-9;?]*[ -/]*[@-~]/g, "");
}

function resolvePtyLaunch(
  codexCommand: string,
  args: string[],
): {
  command: string;
  args: string[];
} {
  const resolvedPath = tryResolvePath(codexCommand);
  if (!resolvedPath) {
    return {
      command: codexCommand,
      args,
    };
  }

  if (!looksLikeNodeScript(resolvedPath)) {
    return {
      command: resolvedPath,
      args,
    };
  }

  return {
    command: process.execPath,
    args: [resolvedPath, ...args],
  };
}

function tryResolvePath(command: string): string | null {
  if (!command.includes("/") || !existsSync(command)) {
    return null;
  }

  try {
    return realpathSync(command);
  } catch {
    return command;
  }
}

function looksLikeNodeScript(commandPath: string): boolean {
  if (/\.(?:[cm]?js|mjs|ts)$/i.test(commandPath)) {
    return true;
  }

  try {
    const header = readFileSync(commandPath, "utf8").slice(0, 160);
    return header.startsWith("#!") && header.includes("node");
  } catch {
    return false;
  }
}
