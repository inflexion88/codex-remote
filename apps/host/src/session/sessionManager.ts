import {
  EVENT_TYPES,
  type ApprovalRequest,
  type ApprovalResolution,
  type LogEntry,
  type SessionSnapshot,
  type SessionSummary,
} from "@codex-remote/shared";
import type { AgentAdapter, AgentEvent } from "../adapters/agentAdapter.js";
import { AuditStore } from "../storage/auditStore.js";
import { ApprovalManager } from "./approvalManager.js";
import { EventBus } from "./eventBus.js";
import { SessionStateMachine } from "./stateMachine.js";

type SessionManagerEvent =
  | {
      type: typeof EVENT_TYPES.SESSION_STARTED;
      payload: SessionSummary;
    }
  | {
      type: typeof EVENT_TYPES.SESSION_STATE_CHANGED;
      payload: SessionSummary;
    }
  | {
      type: typeof EVENT_TYPES.OUTPUT;
      payload: {
        sessionId: string;
        entry: LogEntry;
      };
    }
  | {
      type: typeof EVENT_TYPES.APPROVAL_REQUESTED;
      payload: {
        sessionId: string;
        approval: ApprovalRequest;
      };
    }
  | {
      type: typeof EVENT_TYPES.APPROVAL_RESOLVED;
      payload: {
        sessionId: string;
        resolution: ApprovalResolution;
      };
    }
  | {
      type: typeof EVENT_TYPES.SESSION_COMPLETED;
      payload: SessionSummary;
    }
  | {
      type: typeof EVENT_TYPES.SESSION_FAILED;
      payload: {
        sessionId: string;
        message: string;
        code?: string;
        details?: unknown;
        ts: string;
      };
    }
  | {
      type: typeof EVENT_TYPES.SESSION_STOPPED;
      payload: SessionSummary;
    }
  | {
      type: typeof EVENT_TYPES.SESSION_SNAPSHOT;
      payload: SessionSnapshot;
    };

interface CreateSessionManagerInput {
  adapter: AgentAdapter;
  maxLogEntries?: number;
  auditStore?: AuditStore;
}

export class SessionManager {
  private readonly adapter: AgentAdapter;
  private readonly stateMachine = new SessionStateMachine("idle");
  private readonly approvalManager = new ApprovalManager();
  private readonly bus = new EventBus<SessionManagerEvent>();
  private readonly maxLogEntries: number;
  private readonly auditStore?: AuditStore;

  private summary: SessionSummary | null = null;
  private logs: LogEntry[] = [];
  private unsubscribeAdapter: (() => void) | null = null;

  constructor(input: CreateSessionManagerInput) {
    this.adapter = input.adapter;
    this.maxLogEntries = input.maxLogEntries ?? 500;
    this.auditStore = input.auditStore;
  }

  init(): void {
    if (this.unsubscribeAdapter) return;

    this.unsubscribeAdapter = this.adapter.onEvent((event) => {
      this.handleAgentEvent(event);
    });
  }

  destroy(): void {
    this.unsubscribeAdapter?.();
    this.unsubscribeAdapter = null;
    this.bus.clear();
  }

  onEvent(type: SessionManagerEvent["type"], handler: (event: SessionManagerEvent) => void): () => void {
    return this.bus.on(type, handler);
  }

  getSummary(): SessionSummary | null {
    return this.summary;
  }

  getSnapshot(): SessionSnapshot | null {
    if (!this.summary) return null;

    return {
      session: this.summary,
      logs: [...this.logs],
      pendingApproval: this.approvalManager.getPending(),
    };
  }

  canStartFreshSession(): boolean {
    return this.summary === null || ["idle", "completed", "failed", "disconnected"].includes(this.stateMachine.getStatus());
  }

  reset(): void {
    this.stateMachine.force("idle");
    this.approvalManager.clearPending();
    this.logs = [];
    this.summary = null;
  }

  async startSession(sessionId: string, task?: string): Promise<void> {
    if (!this.canStartFreshSession()) {
      throw new Error(`Cannot start a new session while status=${this.stateMachine.getStatus()}.`);
    }

    if (this.summary) {
      this.reset();
    }

    const now = new Date().toISOString();

    this.stateMachine.force("starting");

    this.summary = {
      id: sessionId,
      status: this.stateMachine.getStatus(),
      createdAt: now,
      updatedAt: now,
      currentTask: task ?? null,
      connectedClients: 0,
    };

    this.logs = [];
    this.approvalManager.clearPending();

    this.emitStateChange(EVENT_TYPES.SESSION_STARTED);
    await this.writeAudit({
      type: "session.start_requested",
      sessionId,
      task: task ?? null,
      ts: now,
    });

    await this.adapter.startSession({ sessionId, task });
  }

  async sendInstruction(instruction: string): Promise<void> {
    this.requireSummary();
    await this.adapter.sendInstruction(this.summary!.id, instruction);
  }

  async approve(approvalId: string, clientId: string): Promise<ApprovalResolution> {
    this.requireSummary();

    const resolution = this.approvalManager.resolve(approvalId, clientId, "approved");
    this.stateMachine.transition("running");
    this.touchSummary({ status: this.stateMachine.getStatus() });

    await this.adapter.approve(this.summary!.id, approvalId);

    this.bus.emit({
      type: EVENT_TYPES.APPROVAL_RESOLVED,
      payload: {
        sessionId: this.summary!.id,
        resolution,
      },
    });

    this.emitStateChange(EVENT_TYPES.SESSION_STATE_CHANGED);
    void this.writeAudit({
      type: "approval.resolved",
      sessionId: this.summary!.id,
      resolution,
    });
    return resolution;
  }

  async reject(approvalId: string, clientId: string, reason?: string): Promise<ApprovalResolution> {
    this.requireSummary();

    const resolution = this.approvalManager.resolve(approvalId, clientId, "rejected", reason);
    this.stateMachine.transition("running");
    this.touchSummary({ status: this.stateMachine.getStatus() });

    await this.adapter.reject(this.summary!.id, approvalId, reason);

    this.bus.emit({
      type: EVENT_TYPES.APPROVAL_RESOLVED,
      payload: {
        sessionId: this.summary!.id,
        resolution,
      },
    });

    this.emitStateChange(EVENT_TYPES.SESSION_STATE_CHANGED);
    void this.writeAudit({
      type: "approval.resolved",
      sessionId: this.summary!.id,
      resolution,
    });
    return resolution;
  }

  async stopSession(): Promise<void> {
    this.requireSummary();

    if (this.stateMachine.canTransition("stopping")) {
      this.stateMachine.transition("stopping");
      this.touchSummary({ status: this.stateMachine.getStatus() });
      this.emitStateChange(EVENT_TYPES.SESSION_STATE_CHANGED);
    }

    await this.adapter.stop(this.summary!.id);
  }

  incrementClientCount(): void {
    this.requireSummary();
    this.touchSummary({ connectedClients: this.summary!.connectedClients + 1 });
    this.emitStateChange(EVENT_TYPES.SESSION_STATE_CHANGED);
  }

  decrementClientCount(): void {
    this.requireSummary();
    this.touchSummary({
      connectedClients: Math.max(0, this.summary!.connectedClients - 1),
    });
    this.emitStateChange(EVENT_TYPES.SESSION_STATE_CHANGED);
  }

  setConnectedClients(count: number): void {
    this.requireSummary();
    this.touchSummary({
      connectedClients: Math.max(0, count),
    });
    this.emitStateChange(EVENT_TYPES.SESSION_STATE_CHANGED);
  }

  private handleAgentEvent(event: AgentEvent): void {
    switch (event.type) {
      case "agent.started": {
        this.stateMachine.force("running");
        this.touchSummary({
          status: this.stateMachine.getStatus(),
          currentTask: event.payload.task,
        });
        this.emitStateChange(EVENT_TYPES.SESSION_STATE_CHANGED);
        this.emitSnapshot();
        return;
      }

      case "agent.output": {
        this.pushLog(event.payload.entry);
        this.bus.emit({
          type: EVENT_TYPES.OUTPUT,
          payload: {
            sessionId: event.payload.sessionId,
            entry: event.payload.entry,
          },
        });
        return;
      }

      case "agent.approval_required": {
        this.stateMachine.transition("waiting_for_approval");
        this.approvalManager.setPending(event.payload.approval);
        this.touchSummary({ status: this.stateMachine.getStatus() });

        this.bus.emit({
          type: EVENT_TYPES.APPROVAL_REQUESTED,
          payload: {
            sessionId: event.payload.sessionId,
            approval: event.payload.approval,
          },
        });

        this.emitStateChange(EVENT_TYPES.SESSION_STATE_CHANGED);
        void this.writeAudit({
          type: "approval.requested",
          sessionId: event.payload.sessionId,
          approval: event.payload.approval,
        });
        return;
      }

      case "agent.completed": {
        this.stateMachine.force("completed");
        this.touchSummary({ status: this.stateMachine.getStatus() });

        this.bus.emit({
          type: EVENT_TYPES.SESSION_COMPLETED,
          payload: this.summary!,
        });

        void this.writeAudit({
          type: "session.completed",
          sessionId: event.payload.sessionId,
          ts: event.payload.ts,
        });
        return;
      }

      case "agent.failed": {
        this.stateMachine.force("failed");
        this.touchSummary({ status: this.stateMachine.getStatus() });

        this.bus.emit({
          type: EVENT_TYPES.SESSION_FAILED,
          payload: {
            sessionId: event.payload.sessionId,
            message: event.payload.message,
            code: event.payload.code,
            details: event.payload.details,
            ts: event.payload.ts,
          },
        });

        void this.writeAudit({
          type: "session.failed",
          sessionId: event.payload.sessionId,
          message: event.payload.message,
          code: event.payload.code,
          ts: event.payload.ts,
        });
        return;
      }

      case "agent.stopped": {
        this.stateMachine.force("completed");
        this.touchSummary({ status: this.stateMachine.getStatus() });

        this.bus.emit({
          type: EVENT_TYPES.SESSION_STOPPED,
          payload: this.summary!,
        });

        void this.writeAudit({
          type: "session.stopped",
          sessionId: event.payload.sessionId,
          ts: event.payload.ts,
        });
        return;
      }
    }
  }

  private requireSummary(): void {
    if (!this.summary) {
      throw new Error("No active session.");
    }
  }

  private touchSummary(patch: Partial<SessionSummary>): void {
    this.requireSummary();

    this.summary = {
      ...this.summary!,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
  }

  private pushLog(entry: LogEntry): void {
    this.logs.push(entry);

    if (this.logs.length > this.maxLogEntries) {
      this.logs = this.logs.slice(-this.maxLogEntries);
    }
  }

  private emitStateChange(type: typeof EVENT_TYPES.SESSION_STARTED | typeof EVENT_TYPES.SESSION_STATE_CHANGED): void {
    this.requireSummary();
    this.bus.emit({
      type,
      payload: this.summary!,
    });
  }

  private emitSnapshot(): void {
    const snapshot = this.getSnapshot();
    if (!snapshot) return;

    this.bus.emit({
      type: EVENT_TYPES.SESSION_SNAPSHOT,
      payload: snapshot,
    });
  }

  private async writeAudit(event: unknown): Promise<void> {
    if (!this.auditStore) return;
    await this.auditStore.append(event);
  }
}
