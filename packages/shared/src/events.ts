export const EVENT_TYPES = {
  SESSION_STARTED: "session.started",
  SESSION_ATTACHED: "session.attached",
  SESSION_STATE_CHANGED: "session.state_changed",
  SESSION_SNAPSHOT: "session.snapshot",
  WORKSPACE_SNAPSHOT: "workspace.snapshot",
  SESSION_STOPPED: "session.stopped",
  SESSION_COMPLETED: "session.completed",
  SESSION_FAILED: "session.failed",

  OUTPUT: "session.output",
  TERMINAL_OUTPUT: "terminal.output",
  ERROR: "session.error",

  APPROVAL_REQUESTED: "approval.requested",
  APPROVAL_RESOLVED: "approval.resolved",

  INSTRUCTION_SENT: "instruction.sent",
  HEARTBEAT: "system.heartbeat",
} as const;

export type EventType = (typeof EVENT_TYPES)[keyof typeof EVENT_TYPES];
