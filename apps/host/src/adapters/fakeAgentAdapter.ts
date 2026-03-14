import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import type { ApprovalRequest, LogEntry, TerminalSize } from "@codex-remote/shared";
import type { AgentAdapter, AgentEvent, StartSessionInput } from "./agentAdapter.js";

export class FakeAgentAdapter implements AgentAdapter {
  private readonly emitter = new EventEmitter();
  private sessionId: string | null = null;
  private timers = new Set<NodeJS.Timeout>();
  private pendingApproval: ApprovalRequest | null = null;
  private inputBuffer = "";

  async startSession(input: StartSessionInput): Promise<void> {
    if (this.sessionId) {
      throw new Error("Fake session already running.");
    }

    this.sessionId = input.sessionId;

    this.emit({
      type: "agent.started",
      payload: {
        sessionId: input.sessionId,
        task: input.task ?? "Fake task",
        ts: new Date().toISOString(),
      },
    });

    this.queueLog("stdout", `Starting fake agent for: ${input.task ?? "no task provided"}`, 100);
    this.queueLog("stdout", "Scanning files...", 500);
    this.queueLog("stdout", "Drafting patch...", 1100);

    const approvalTimer = setTimeout(() => {
      if (!this.sessionId) return;

      this.pendingApproval = {
        id: randomUUID(),
        kind: "patch_apply",
        title: "Apply patch to src/auth.ts",
        summary: "Fake adapter wants approval to modify 2 files.",
        details: {
          files: ["src/auth.ts", "src/session.ts"],
          diffPreview: [
            "--- a/src/auth.ts",
            "+++ b/src/auth.ts",
            "@@ -1,3 +1,6 @@",
            "+ export function isAuthorized() {",
            "+   return true;",
            "+ }",
          ].join("\n"),
        },
        createdAt: new Date().toISOString(),
        expiresAt: null,
      };

      this.emit({
        type: "agent.approval_required",
        payload: {
          sessionId: this.sessionId,
          approval: this.pendingApproval,
        },
      });
    }, 1700);

    this.timers.add(approvalTimer);
  }

  async sendInstruction(sessionId: string, instruction: string): Promise<void> {
    this.ensureSession(sessionId);

    this.emitLog("system", `Instruction received: ${instruction}`);

    const t = setTimeout(() => {
      if (!this.sessionId) return;
      this.emitLog("stdout", `Processed instruction: ${instruction}`);
    }, 300);

    this.timers.add(t);
  }

  async sendTerminalInput(sessionId: string, data: string): Promise<void> {
    this.ensureSession(sessionId);
    this.emitTerminal(data);
    this.inputBuffer += data.replace(/\r/g, "\n");

    while (true) {
      const newlineIndex = this.inputBuffer.indexOf("\n");
      if (newlineIndex === -1) {
        break;
      }

      const nextInstruction = this.inputBuffer.slice(0, newlineIndex).trim();
      this.inputBuffer = this.inputBuffer.slice(newlineIndex + 1);

      if (nextInstruction) {
        await this.sendInstruction(sessionId, nextInstruction);
      }
    }
  }

  async resizeTerminal(_sessionId: string, _size: TerminalSize): Promise<void> {}

  async approve(sessionId: string, approvalId: string): Promise<void> {
    this.ensureSession(sessionId);

    if (!this.pendingApproval || this.pendingApproval.id !== approvalId) {
      throw new Error("No matching fake approval.");
    }

    this.pendingApproval = null;
    this.emitLog("system", "Approval accepted.");

    const t1 = setTimeout(() => {
      if (!this.sessionId) return;
      this.emitLog("stdout", "Applying patch...");
    }, 250);

    const t2 = setTimeout(() => {
      if (!this.sessionId) return;
      this.emit({
        type: "agent.completed",
        payload: {
          sessionId,
          ts: new Date().toISOString(),
        },
      });
      this.cleanup();
    }, 900);

    this.timers.add(t1);
    this.timers.add(t2);
  }

  async reject(sessionId: string, approvalId: string, reason?: string): Promise<void> {
    this.ensureSession(sessionId);

    if (!this.pendingApproval || this.pendingApproval.id !== approvalId) {
      throw new Error("No matching fake approval.");
    }

    this.pendingApproval = null;
    this.emitLog("system", `Approval rejected${reason ? `: ${reason}` : "."}`);

    const t = setTimeout(() => {
      if (!this.sessionId) return;
      this.emit({
        type: "agent.failed",
        payload: {
          sessionId,
          message: "Fake run aborted after rejection.",
          ts: new Date().toISOString(),
        },
      });
      this.cleanup();
    }, 500);

    this.timers.add(t);
  }

  async stop(sessionId: string): Promise<void> {
    this.ensureSession(sessionId);

    this.emit({
      type: "agent.stopped",
      payload: {
        sessionId,
        ts: new Date().toISOString(),
      },
    });

    this.cleanup();
  }

  onEvent(listener: (event: AgentEvent) => void): () => void {
    this.emitter.on("event", listener);
    return () => this.emitter.off("event", listener);
  }

  private emit(event: AgentEvent): void {
    this.emitter.emit("event", event);
  }

  private emitLog(stream: "stdout" | "stderr" | "system", line: string): void {
    if (!this.sessionId) return;

    const entry: LogEntry = {
      id: randomUUID(),
      ts: new Date().toISOString(),
      stream,
      line,
    };

    this.emit({
      type: "agent.output",
      payload: {
        sessionId: this.sessionId,
        entry,
      },
    });

    this.emitTerminal(`${line}\r\n`);
  }

  private queueLog(stream: "stdout" | "stderr" | "system", line: string, delay: number): void {
    const t = setTimeout(() => this.emitLog(stream, line), delay);
    this.timers.add(t);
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

  private ensureSession(sessionId: string): void {
    if (!this.sessionId || this.sessionId !== sessionId) {
      throw new Error(`Session ${sessionId} is not active.`);
    }
  }

  private cleanup(): void {
    for (const timer of this.timers) {
      clearTimeout(timer);
    }
    this.timers.clear();
    this.pendingApproval = null;
    this.inputBuffer = "";
    this.sessionId = null;
  }
}
