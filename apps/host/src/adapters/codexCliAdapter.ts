import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { execFile } from "node:child_process";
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
  tmuxCommand?: string;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  resumeMode?: "fresh" | "last" | "id";
  resumeId?: string;
  openLocalClient?: boolean;
}

export class CodexCliAdapter implements AgentAdapter {
  private readonly emitter = new EventEmitter();
  private readonly codexCommand: string;
  private readonly codexArgs: string[];
  private readonly tmuxCommand: string;
  private readonly cwd?: string;
  private readonly env?: NodeJS.ProcessEnv;
  private readonly resumeMode: "fresh" | "last" | "id";
  private readonly resumeId?: string;
  private readonly openLocalClient: boolean;

  private pty: IPty | null = null;
  private activeSessionId: string | null = null;
  private activeTmuxSession: string | null = null;
  private terminalSize: TerminalSize = {
    cols: 96,
    rows: 28,
  };
  private pendingApproval: PendingApprovalController | null = null;
  private logBuffer = "";
  private stopWaiters: Array<() => void> = [];
  private stopping = false;

  constructor(options: CodexCliAdapterOptions = {}) {
    this.codexCommand = options.codexCommand ?? "codex";
    this.codexArgs = options.codexArgs ?? [];
    this.tmuxCommand = options.tmuxCommand ?? "tmux";
    this.cwd = options.cwd;
    this.env = options.env;
    this.resumeMode = options.resumeMode ?? "fresh";
    this.resumeId = options.resumeId;
    this.openLocalClient = options.openLocalClient ?? process.platform === "darwin";
  }

  async startSession(input: StartSessionInput): Promise<void> {
    if (this.pty) {
      throw new Error("Codex PTY already running.");
    }

    this.activeSessionId = input.sessionId;
    this.terminalSize = input.terminalSize;
    this.stopping = false;

    await this.ensureTmuxAvailable();

    const codexArgs = this.buildCodexArgs(input);
    const launch = resolvePtyLaunch(this.codexCommand, codexArgs);
    const tmuxSession = buildTmuxSessionName(input.sessionId);
    const shellCommand = buildShellCommand(launch.command, launch.args);

    await execTmux(this.tmuxCommand, [
      "new-session",
      "-d",
      "-s",
      tmuxSession,
      "-x",
      String(input.terminalSize.cols),
      "-y",
      String(input.terminalSize.rows),
      ...(this.cwd ? ["-c", this.cwd] : []),
      shellCommand,
    ], this.env);

    this.activeTmuxSession = tmuxSession;
    this.attachTmuxClient(input.terminalSize);
    if (this.openLocalClient) {
      void this.openLocalTmuxClient(tmuxSession);
    }

    this.emit({
      type: "agent.started",
      payload: {
        sessionId: input.sessionId,
        task: input.task ?? null,
        ts: new Date().toISOString(),
      },
    });

    const resumedInstruction = input.task?.trim();
    if ((this.resumeMode === "id" || this.resumeMode === "last" || input.resumeLast || input.resumeSessionId) && resumedInstruction) {
      setTimeout(() => {
        this.pty?.write(`${resumedInstruction}\r`);
      }, 900);
    }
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
    this.terminalSize = size;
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
    this.stopping = true;

    const tmuxSession = this.activeTmuxSession;
    if (tmuxSession) {
      try {
        await execTmux(this.tmuxCommand, ["kill-session", "-t", tmuxSession], this.env);
      } catch (error) {
        if (!(error instanceof Error) || !/can't find session/i.test(error.message)) {
          throw error;
        }
      }
    }

    if (!this.pty) {
      this.cleanup();
      return;
    }

    await new Promise<void>((resolve) => {
      this.stopWaiters.push(resolve);
      this.pty?.kill("SIGTERM");
    });
  }

  onEvent(listener: (event: AgentEvent) => void): () => void {
    this.emitter.on("event", listener);
    return () => {
      this.emitter.off("event", listener);
    };
  }

  private buildCodexArgs(input: StartSessionInput): string[] {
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

    return args;
  }

  private attachTmuxClient(size: TerminalSize): void {
    if (!this.activeTmuxSession) {
      throw new Error("No tmux session available to attach.");
    }

    const pty = spawn(this.tmuxCommand, ["attach-session", "-t", this.activeTmuxSession], {
      name: process.env.TERM || "xterm-256color",
      cols: size.cols,
      rows: size.rows,
      cwd: this.cwd,
      env: {
        ...process.env,
        ...this.env,
      },
    });

    this.pty = pty;

    pty.onData((data) => {
      this.emitTerminal(data);
      this.handleLogBuffer(data);
    });

    pty.onExit(({ exitCode, signal }) => {
      const sessionId = this.activeSessionId;
      const tmuxSession = this.activeTmuxSession;

      if (!this.stopping && sessionId && tmuxSession) {
        void this.recoverTmuxClient(sessionId, tmuxSession, exitCode, signal);
        return;
      }

      if (sessionId) {
        if (this.stopping || signal) {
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
      }

      this.cleanup();
    });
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
      throw new Error("Codex tmux client is not running.");
    }
  }

  private ensureSession(sessionId: string): void {
    if (!this.activeSessionId || this.activeSessionId !== sessionId) {
      throw new Error(`Session ${sessionId} is not active.`);
    }
  }

  private cleanup(): void {
    this.pendingApproval = null;
    this.logBuffer = "";
    this.pty = null;
    this.activeSessionId = null;
    this.activeTmuxSession = null;
    this.stopping = false;
    const waiters = this.stopWaiters.splice(0);
    for (const resolve of waiters) {
      resolve();
    }
  }

  private async recoverTmuxClient(
    sessionId: string,
    tmuxSession: string,
    exitCode: number | undefined,
    signal: number | undefined,
  ): Promise<void> {
    this.pty = null;

    if (!(await this.tmuxSessionExists(tmuxSession))) {
      this.emit({
        type: "agent.failed",
        payload: {
          sessionId,
          message: `Codex session disconnected (exit=${exitCode ?? "unknown"}, signal=${signal ?? "none"}).`,
          code: exitCode == null ? undefined : String(exitCode),
          ts: new Date().toISOString(),
        },
      });
      this.cleanup();
      return;
    }

    try {
      this.attachTmuxClient(this.terminalSize);
    } catch (error) {
      this.emit({
        type: "agent.failed",
        payload: {
          sessionId,
          message: error instanceof Error ? error.message : "Failed to reattach tmux client.",
          details: error,
          ts: new Date().toISOString(),
        },
      });
      this.cleanup();
    }
  }

  private async ensureTmuxAvailable(): Promise<void> {
    try {
      await execTmux(this.tmuxCommand, ["-V"], this.env);
    } catch {
      throw new Error(
        `tmux is required for the secure remote terminal path. Install tmux and ensure ${this.tmuxCommand} is available.`,
      );
    }
  }

  private async tmuxSessionExists(sessionName: string): Promise<boolean> {
    try {
      await execTmux(this.tmuxCommand, ["has-session", "-t", sessionName], this.env);
      return true;
    } catch {
      return false;
    }
  }

  private async openLocalTmuxClient(sessionName: string): Promise<void> {
    if (process.platform !== "darwin") {
      return;
    }

    const shellLine = [
      ...(this.cwd ? [`cd ${shellQuote(this.cwd)}`] : []),
      `exec ${buildShellCommand(this.tmuxCommand, ["attach-session", "-t", sessionName])}`,
    ].join("; ");

    await execFileAsync("osascript", [
      "-e",
      `tell application "Terminal" to do script "${escapeAppleScriptString(shellLine)}"`,
    ]);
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

function buildTmuxSessionName(sessionId: string): string {
  const normalized = sessionId
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return `codex-remote-${normalized || "session"}`;
}

function buildShellCommand(command: string, args: string[]): string {
  return [command, ...args].map(shellQuote).join(" ");
}

function shellQuote(value: string): string {
  if (!value) {
    return "''";
  }

  if (/^[A-Za-z0-9_./:@%+=,-]+$/.test(value)) {
    return value;
  }

  return `'${value.replace(/'/g, `'\"'\"'`)}'`;
}

function escapeAppleScriptString(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function execTmux(tmuxCommand: string, args: string[], env?: NodeJS.ProcessEnv): Promise<string> {
  return execFileAsync(tmuxCommand, args, env);
}

function execFileAsync(command: string, args: string[], env?: NodeJS.ProcessEnv): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      {
        cwd: process.cwd(),
        env: {
          ...process.env,
          ...env,
        },
      },
      (error, stdout, stderr) => {
        if (error) {
          reject(new Error(stderr?.trim() || stdout?.trim() || error.message));
          return;
        }

        resolve(stdout.toString());
      },
    );
  });
}
