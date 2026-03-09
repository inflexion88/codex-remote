import type { SessionStatus } from "@codex-remote/shared";

const ALLOWED_TRANSITIONS: Record<SessionStatus, SessionStatus[]> = {
  idle: ["starting", "disconnected"],
  starting: ["running", "failed", "stopping", "disconnected"],
  running: ["waiting_for_approval", "completed", "failed", "stopping", "disconnected"],
  waiting_for_approval: ["running", "failed", "stopping", "disconnected"],
  stopping: ["completed", "failed", "disconnected"],
  completed: ["idle"],
  failed: ["idle"],
  disconnected: ["idle", "starting"],
};

export class SessionStateMachine {
  private status: SessionStatus = "idle";

  constructor(initialStatus: SessionStatus = "idle") {
    this.status = initialStatus;
  }

  getStatus(): SessionStatus {
    return this.status;
  }

  canTransition(next: SessionStatus): boolean {
    return ALLOWED_TRANSITIONS[this.status].includes(next);
  }

  transition(next: SessionStatus): SessionStatus {
    if (!this.canTransition(next)) {
      throw new Error(`Invalid state transition: ${this.status} -> ${next}`);
    }

    this.status = next;
    return this.status;
  }

  force(next: SessionStatus): SessionStatus {
    this.status = next;
    return this.status;
  }
}
