import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import type { ApprovalKind, ApprovalRequest, LogEntry } from "@codex-remote/shared";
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
}

export class CodexCliAdapter implements AgentAdapter {
  private readonly emitter = new EventEmitter();
  private readonly codexCommand: string;
  private readonly codexArgs: string[];
  private readonly cwd?: string;
  private readonly env?: NodeJS.ProcessEnv;

  private child: ChildProcessWithoutNullStreams | null = null;
  private activeSessionId: string | null = null;
  private pendingApproval: PendingApprovalController | null = null;

  constructor(options: CodexCliAdapterOptions = {}) {
    this.codexCommand = options.codexCommand ?? "codex";
    this.codexArgs = options.codexArgs ?? [];
    this.cwd = options.cwd;
    this.env = options.env;
  }

  async startSession(input: StartSessionInput): Promise<void> {
    if (this.child) {
      throw new Error("Codex process already running.");
    }

    this.activeSessionId = input.sessionId;

    const args = [...this.codexArgs];
    if (input.task?.trim()) {
      args.push(input.task.trim());
    }

    this.child = spawn(this.codexCommand, args, {
      cwd: this.cwd,
      env: {
        ...process.env,
        ...this.env,
      },
      stdio: "pipe",
    });

    this.emit({
      type: "agent.started",
      payload: {
        sessionId: input.sessionId,
        task: input.task ?? null,
        ts: new Date().toISOString(),
      },
    });

    this.child.stdout.on("data", (chunk: Buffer) => {
      this.handleOutput("stdout", chunk.toString("utf8"));
    });

    this.child.stderr.on("data", (chunk: Buffer) => {
      this.handleOutput("stderr", chunk.toString("utf8"));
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

    this.child.on("close", (code, signal) => {
      const sessionId = this.activeSessionId ?? input.sessionId;

      if (signal) {
        this.emit({
          type: "agent.stopped",
          payload: {
            sessionId,
            ts: new Date().toISOString(),
          },
        });
      } else if (code === 0) {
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
            message: `Codex exited with code ${code ?? "unknown"}.`,
            code: code == null ? undefined : String(code),
            ts: new Date().toISOString(),
          },
        });
      }

      this.cleanup();
    });
  }

  async sendInstruction(sessionId: string, instruction: string): Promise<void> {
    this.ensureSession(sessionId);
    this.ensureChild();

    this.child!.stdin.write(`${instruction.trim()}\n`);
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
    this.ensureChild();

    this.child!.kill("SIGTERM");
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

  private handleOutput(stream: "stdout" | "stderr", rawText: string): void {
    const sessionId = this.activeSessionId;
    if (!sessionId) return;

    const lines = rawText
      .split(/\r?\n/)
      .map((line) => line.trimEnd())
      .filter((line) => line.length > 0);

    for (const line of lines) {
      const logEntry: LogEntry = {
        id: randomUUID(),
        ts: new Date().toISOString(),
        stream,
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
    this.ensureChild();

    const decision = await new Promise<{ decision: "approved" | "rejected"; reason?: string }>(
      (resolve) => {
        this.pendingApproval = {
          approval,
          resolve: (decision, reason) => resolve({ decision, reason }),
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
      this.child!.stdin.write("yes\n");
      return;
    }

    this.child!.stdin.write("no\n");
    if (decision.reason?.trim()) {
      this.child!.stdin.write(`${decision.reason.trim()}\n`);
    }
  }

  private ensureChild(): void {
    if (!this.child) {
      throw new Error("Codex process is not running.");
    }
  }

  private ensureSession(sessionId: string): void {
    if (!this.activeSessionId || this.activeSessionId !== sessionId) {
      throw new Error(`Session ${sessionId} is not active.`);
    }
  }

  private cleanup(): void {
    this.pendingApproval = null;
    this.child = null;
    this.activeSessionId = null;
  }
}
