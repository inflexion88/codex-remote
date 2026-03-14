import type { ApprovalRequest, LogEntry, TerminalSize } from "@codex-remote/shared";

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
      type: "agent.terminal";
      payload: {
        sessionId: string;
        data: string;
        ts: string;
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
  resumeSessionId?: string;
  resumeLast?: boolean;
  terminalSize: TerminalSize;
}

export interface AgentAdapter {
  startSession(input: StartSessionInput): Promise<void>;
  sendInstruction(sessionId: string, instruction: string): Promise<void>;
  sendTerminalInput(sessionId: string, data: string): Promise<void>;
  resizeTerminal(sessionId: string, size: TerminalSize): Promise<void>;
  approve(sessionId: string, approvalId: string): Promise<void>;
  reject(sessionId: string, approvalId: string, reason?: string): Promise<void>;
  stop(sessionId: string): Promise<void>;
  onEvent(listener: (event: AgentEvent) => void): () => void;
}
