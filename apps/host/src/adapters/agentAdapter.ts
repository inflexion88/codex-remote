import type { ApprovalRequest, LogEntry } from "@codex-remote/shared";

export type AgentEvent =
  | {
      type: "agent.started";
      payload: {
        sessionId: string;
        task: string | null;
        ts: string;
      };
    }
  | {
      type: "agent.output";
      payload: {
        sessionId: string;
        entry: LogEntry;
      };
    }
  | {
      type: "agent.approval_required";
      payload: {
        sessionId: string;
        approval: ApprovalRequest;
      };
    }
  | {
      type: "agent.completed";
      payload: {
        sessionId: string;
        ts: string;
      };
    }
  | {
      type: "agent.failed";
      payload: {
        sessionId: string;
        message: string;
        code?: string;
        details?: unknown;
        ts: string;
      };
    }
  | {
      type: "agent.stopped";
      payload: {
        sessionId: string;
        ts: string;
      };
    };

export interface StartSessionInput {
  sessionId: string;
  task?: string;
}

export interface AgentAdapter {
  startSession(input: StartSessionInput): Promise<void>;
  sendInstruction(sessionId: string, instruction: string): Promise<void>;
  approve(sessionId: string, approvalId: string): Promise<void>;
  reject(sessionId: string, approvalId: string, reason?: string): Promise<void>;
  stop(sessionId: string): Promise<void>;
  onEvent(listener: (event: AgentEvent) => void): () => void;
}
