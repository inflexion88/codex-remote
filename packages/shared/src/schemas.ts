import { z } from "zod";
import { EVENT_TYPES } from "./events.js";

const sessionStatusSchema = z.enum([
  "idle",
  "starting",
  "running",
  "waiting_for_approval",
  "stopping",
  "completed",
  "failed",
  "disconnected",
]);

const approvalKindSchema = z.enum([
  "patch_apply",
  "command_execute",
  "file_write",
  "destructive_action",
  "unknown",
]);

const eventTypeSchema = z.enum([
  EVENT_TYPES.SESSION_STARTED,
  EVENT_TYPES.SESSION_ATTACHED,
  EVENT_TYPES.SESSION_STATE_CHANGED,
  EVENT_TYPES.SESSION_SNAPSHOT,
  EVENT_TYPES.WORKSPACE_SNAPSHOT,
  EVENT_TYPES.SESSION_STOPPED,
  EVENT_TYPES.SESSION_COMPLETED,
  EVENT_TYPES.SESSION_FAILED,
  EVENT_TYPES.OUTPUT,
  EVENT_TYPES.TERMINAL_OUTPUT,
  EVENT_TYPES.ERROR,
  EVENT_TYPES.APPROVAL_REQUESTED,
  EVENT_TYPES.APPROVAL_RESOLVED,
  EVENT_TYPES.INSTRUCTION_SENT,
  EVENT_TYPES.HEARTBEAT,
]);

export const logEntrySchema = z.object({
  id: z.string().min(1),
  ts: z.string().datetime(),
  stream: z.enum(["stdout", "stderr", "system"]),
  line: z.string(),
});

export const terminalSizeSchema = z.object({
  cols: z.number().int().min(20).max(400),
  rows: z.number().int().min(4).max(200),
});

export const terminalStateSchema = terminalSizeSchema.extend({
  mode: z.enum(["pty", "structured", "unsupported"]),
  scrollback: z.string(),
  maxScrollbackChars: z.number().int().min(1),
  unsupportedReason: z.string().nullable().optional(),
});

export const remoteThreadSummarySchema = z.object({
  id: z.string().min(1),
  name: z.string().nullable(),
  preview: z.string(),
  cwd: z.string(),
  updatedAt: z.number().int(),
  status: z.string().min(1),
  agentNickname: z.string().nullable().optional(),
  agentRole: z.string().nullable().optional(),
});

export const conversationItemSchema = z.object({
  id: z.string().min(1),
  kind: z.enum([
    "user_message",
    "agent_message",
    "reasoning",
    "plan",
    "command_execution",
    "file_change",
    "tool_call",
    "context",
  ]),
  title: z.string().nullable(),
  text: z.string(),
  status: z.string().nullable().optional(),
  meta: z.record(z.string(), z.unknown()).optional(),
});

export const conversationTurnSchema = z.object({
  id: z.string().min(1),
  title: z.string().nullable(),
  status: z.string().nullable(),
  startedAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  items: z.array(conversationItemSchema),
});

export const turnHistoryEntrySchema = z.object({
  id: z.string().min(1),
  title: z.string().nullable(),
  preview: z.string(),
  status: z.string().nullable(),
  updatedAt: z.string().datetime(),
});

export const activityEntrySchema = z.object({
  id: z.string().min(1),
  kind: z.string().min(1),
  title: z.string().min(1),
  detail: z.string().nullable(),
  status: z.string().nullable(),
  ts: z.string().datetime(),
  threadId: z.string().nullable().optional(),
  turnId: z.string().nullable().optional(),
});

export const approvalRequestSchema = z.object({
  id: z.string().min(1),
  kind: approvalKindSchema,
  title: z.string().min(1),
  summary: z.string().min(1),
  requestId: z.string().min(1).optional(),
  threadId: z.string().min(1).optional(),
  turnId: z.string().min(1).optional(),
  availableDecisions: z.array(z.string().min(1)).optional(),
  details: z
    .object({
      files: z.array(z.string()).optional(),
      command: z.string().optional(),
      diffPreview: z.string().optional(),
      raw: z.unknown().optional(),
    })
    .optional(),
  createdAt: z.string().datetime(),
  expiresAt: z.string().datetime().nullable(),
});

export const approvalResolutionSchema = z.object({
  approvalId: z.string().min(1),
  resolvedAt: z.string().datetime(),
  resolvedBy: z.string().min(1),
  decision: z.enum(["approved", "rejected"]),
  reason: z.string().optional(),
});

export const sessionSummarySchema = z.object({
  id: z.string().min(1),
  status: sessionStatusSchema,
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  currentTask: z.string().nullable(),
  connectedClients: z.number().int().min(0),
});

export const sessionSnapshotSchema = z.object({
  session: sessionSummarySchema,
  logs: z.array(logEntrySchema),
  terminal: terminalStateSchema,
  pendingApproval: approvalRequestSchema.nullable(),
});

export const workspaceSnapshotSchema = z.object({
  sessionId: z.string().min(1),
  sessionTitle: z.string().min(1),
  activeThreadId: z.string().nullable(),
  activeTurnId: z.string().nullable(),
  activeTurnStatus: z.string().nullable(),
  canSteer: z.boolean(),
  threads: z.array(remoteThreadSummarySchema),
  items: z.array(conversationItemSchema),
  currentTurn: conversationTurnSchema.nullable().optional(),
  historyTurns: z.array(conversationTurnSchema).optional(),
  recentTurns: z.array(turnHistoryEntrySchema).optional(),
  activities: z.array(activityEntrySchema),
  pendingApproval: approvalRequestSchema.nullable(),
  updatedAt: z.string().datetime(),
});

export const remoteSessionInfoSchema = z.object({
  sessionId: z.string().min(1),
  title: z.string().min(1),
  createdAt: z.string().datetime(),
  expiresAt: z.string().datetime().nullable(),
  sessionUrl: z.string().url(),
});

export const authUserSchema = z.object({
  userId: z.string().min(1),
  email: z.string().email(),
});

export const relayPresencePayloadSchema = z.object({
  sessionId: z.string().min(1),
  connectedClients: z.number().int().min(0),
  clientId: z.string().min(1).optional(),
  ts: z.string().datetime(),
});

export const relayErrorPayloadSchema = z.object({
  code: z.string().min(1),
  message: z.string().min(1),
  ts: z.string().datetime(),
});

export const relayStatusPayloadSchema = z.object({
  sessionId: z.string().min(1),
  online: z.boolean(),
  connectedClients: z.number().int().min(0),
  ts: z.string().datetime(),
});

export const relayControlPayloadSchema = z.object({
  sessionId: z.string().min(1),
  controllerClientId: z.string().min(1).nullable(),
  viewerRole: z.enum(["viewer", "controller"]),
  canWrite: z.boolean(),
  ts: z.string().datetime(),
});

export const hostRegistrationRequestSchema = z.object({
  sessionId: z.string().min(1).optional(),
  title: z.string().min(1).optional(),
});

export const hostRegistrationResponseSchema = z.object({
  session: remoteSessionInfoSchema,
  hostToken: z.string().min(1),
  pairingCode: z.string().min(1),
  pairingCodeExpiresAt: z.string().datetime(),
  relayWebSocketUrl: z.string().url(),
});

export const authLoginRequestSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  deviceName: z.string().min(1).optional(),
});

export const authLoginResponseSchema = z.object({
  accessToken: z.string().min(1),
  expiresAt: z.string().datetime(),
  user: authUserSchema,
});

export const viewerRedeemRequestSchema = z.object({
  pairingCode: z.string().min(1),
  deviceName: z.string().min(1).optional(),
});

export const viewerRedeemResponseSchema = z.object({
  session: remoteSessionInfoSchema,
  viewerToken: z.string().min(1),
  relayWebSocketUrl: z.string().url(),
  viewerRole: z.enum(["viewer", "controller"]),
});

export const viewerAttachResponseSchema = viewerRedeemResponseSchema;

export const relayHttpErrorSchema = z.object({
  ok: z.literal(false),
  code: z.string().min(1),
  message: z.string().min(1),
  sessionId: z.string().min(1).optional(),
  sessionExpiresAt: z.string().datetime().nullable().optional(),
  pairingCodeExpiresAt: z.string().datetime().nullable().optional(),
});

export const clientMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("session.attach"),
    sessionId: z.string().min(1),
    clientId: z.string().min(1),
  }),
  z.object({
    type: z.literal("session.claim_control"),
    sessionId: z.string().min(1),
    clientId: z.string().min(1),
  }),
  z.object({
    type: z.literal("session.release_control"),
    sessionId: z.string().min(1),
    clientId: z.string().min(1),
  }),
  z.object({
    type: z.literal("workspace.refresh"),
    sessionId: z.string().min(1),
    clientId: z.string().min(1),
  }),
  z.object({
    type: z.literal("thread.open"),
    sessionId: z.string().min(1),
    clientId: z.string().min(1),
    threadId: z.string().min(1),
  }),
  z.object({
    type: z.literal("thread.new"),
    sessionId: z.string().min(1),
    clientId: z.string().min(1),
    input: z.string().optional(),
  }),
  z.object({
    type: z.literal("turn.start"),
    sessionId: z.string().min(1),
    clientId: z.string().min(1),
    input: z.string().min(1),
  }),
  z.object({
    type: z.literal("turn.steer"),
    sessionId: z.string().min(1),
    clientId: z.string().min(1),
    input: z.string().min(1),
  }),
  z.object({
    type: z.literal("turn.interrupt"),
    sessionId: z.string().min(1),
    clientId: z.string().min(1),
  }),
  z.object({
    type: z.literal("approval.respond"),
    sessionId: z.string().min(1),
    clientId: z.string().min(1),
    approvalId: z.string().min(1),
    decision: z.string().min(1),
  }),
  z.object({
    type: z.literal("instruction.send"),
    sessionId: z.string().min(1),
    instruction: z.string().min(1),
    clientId: z.string().min(1),
  }),
  z.object({
    type: z.literal("approval.approve"),
    sessionId: z.string().min(1),
    approvalId: z.string().min(1),
    clientId: z.string().min(1),
  }),
  z.object({
    type: z.literal("approval.reject"),
    sessionId: z.string().min(1),
    approvalId: z.string().min(1),
    clientId: z.string().min(1),
    reason: z.string().optional(),
  }),
  z.object({
    type: z.literal("session.stop"),
    sessionId: z.string().min(1),
    clientId: z.string().min(1),
  }),
  z.object({
    type: z.literal("session.resume"),
    sessionId: z.string().min(1),
    clientId: z.string().min(1),
  }),
  z.object({
    type: z.literal("terminal.input"),
    sessionId: z.string().min(1),
    clientId: z.string().min(1),
    data: z.string(),
  }),
  z.object({
    type: z.literal("terminal.resize"),
    sessionId: z.string().min(1),
    clientId: z.string().min(1),
    size: terminalSizeSchema,
  }),
  z.object({
    type: z.literal("system.ping"),
    ts: z.string().datetime(),
  }),
]);

export const serverMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("session.snapshot"),
    eventType: eventTypeSchema,
    payload: sessionSnapshotSchema,
  }),
  z.object({
    type: z.literal("session.state"),
    eventType: eventTypeSchema,
    payload: z.object({
      sessionId: z.string().min(1),
      status: sessionStatusSchema,
      updatedAt: z.string().datetime(),
      currentTask: z.string().nullable(),
      connectedClients: z.number().int().min(0),
    }),
  }),
  z.object({
    type: z.literal("session.output"),
    eventType: eventTypeSchema,
    payload: z.object({
      sessionId: z.string().min(1),
      entry: logEntrySchema,
    }),
  }),
  z.object({
    type: z.literal("session.error"),
    eventType: eventTypeSchema,
    payload: z.object({
      sessionId: z.string().min(1),
      message: z.string().min(1),
      code: z.string().optional(),
      details: z.unknown().optional(),
      ts: z.string().datetime(),
    }),
  }),
  z.object({
    type: z.literal("approval.request"),
    eventType: eventTypeSchema,
    payload: z.object({
      sessionId: z.string().min(1),
      approval: approvalRequestSchema,
    }),
  }),
  z.object({
    type: z.literal("approval.resolved"),
    eventType: eventTypeSchema,
    payload: z.object({
      sessionId: z.string().min(1),
      resolution: approvalResolutionSchema,
    }),
  }),
  z.object({
    type: z.literal("workspace.snapshot"),
    eventType: eventTypeSchema,
    payload: workspaceSnapshotSchema,
  }),
  z.object({
    type: z.literal("terminal.output"),
    eventType: eventTypeSchema,
    payload: z.object({
      sessionId: z.string().min(1),
      data: z.string(),
      ts: z.string().datetime(),
    }),
  }),
  z.object({
    type: z.literal("system.ack"),
    payload: z.object({
      requestType: z.string().min(1),
      ok: z.boolean(),
      ts: z.string().datetime(),
    }),
  }),
  z.object({
    type: z.literal("system.pong"),
    payload: z.object({
      ts: z.string().datetime(),
    }),
  }),
]);

export const relayClientConnectMessageSchema = z.object({
  type: z.literal("relay.client.connect"),
  sessionId: z.string().min(1),
  viewerToken: z.string().min(1),
  clientId: z.string().min(1),
});

export const relayClientPublishMessageSchema = z.object({
  type: z.literal("relay.client.publish"),
  message: clientMessageSchema,
});

export const relayClientReadyMessageSchema = z.object({
  type: z.literal("relay.client.ready"),
  payload: z.object({
    session: remoteSessionInfoSchema,
    clientId: z.string().min(1),
    connectedClients: z.number().int().min(0),
    viewerRole: z.enum(["viewer", "controller"]),
    canWrite: z.boolean(),
    ts: z.string().datetime(),
  }),
});

export const relayClientServerMessageSchema = z.object({
  type: z.literal("relay.client.server_message"),
  message: serverMessageSchema,
});

export const relayHostConnectMessageSchema = z.object({
  type: z.literal("relay.host.connect"),
  sessionId: z.string().min(1),
  hostToken: z.string().min(1),
});

export const relayHostPublishMessageSchema = z.object({
  type: z.literal("relay.host.publish"),
  message: serverMessageSchema,
});

export const relayHostReadyMessageSchema = z.object({
  type: z.literal("relay.host.ready"),
  payload: z.object({
    session: remoteSessionInfoSchema,
    connectedClients: z.number().int().min(0),
    ts: z.string().datetime(),
  }),
});

export const relayHostClientMessageSchema = z.object({
  type: z.literal("relay.host.client_message"),
  clientId: z.string().min(1),
  message: clientMessageSchema,
});

export const relayHostPresenceMessageSchema = z.object({
  type: z.literal("relay.host.presence"),
  payload: relayPresencePayloadSchema,
});

export const relaySystemErrorMessageSchema = z.object({
  type: z.literal("relay.system.error"),
  payload: relayErrorPayloadSchema,
});

export const relayStatusMessageSchema = z.object({
  type: z.literal("relay.status"),
  payload: relayStatusPayloadSchema,
});

export const relayControlMessageSchema = z.object({
  type: z.literal("relay.control"),
  payload: relayControlPayloadSchema,
});

export const relayClientOutgoingMessageSchema = z.discriminatedUnion("type", [
  relayClientConnectMessageSchema,
  relayClientPublishMessageSchema,
  z.object({
    type: z.literal("system.ping"),
    ts: z.string().datetime(),
  }),
]);

export const relayClientIncomingMessageSchema = z.discriminatedUnion("type", [
  relayClientReadyMessageSchema,
  relayClientServerMessageSchema,
  relayStatusMessageSchema,
  relayControlMessageSchema,
  relaySystemErrorMessageSchema,
  z.object({
    type: z.literal("system.pong"),
    payload: z.object({
      ts: z.string().datetime(),
    }),
  }),
]);

export const relayHostOutgoingMessageSchema = z.discriminatedUnion("type", [
  relayHostConnectMessageSchema,
  relayHostPublishMessageSchema,
  z.object({
    type: z.literal("system.ping"),
    ts: z.string().datetime(),
  }),
]);

export const relayHostIncomingMessageSchema = z.discriminatedUnion("type", [
  relayHostReadyMessageSchema,
  relayHostClientMessageSchema,
  relayStatusMessageSchema,
  relayHostPresenceMessageSchema,
  relaySystemErrorMessageSchema,
  z.object({
    type: z.literal("system.pong"),
    payload: z.object({
      ts: z.string().datetime(),
    }),
  }),
]);

export type ClientMessageInput = z.infer<typeof clientMessageSchema>;
export type ServerMessageInput = z.infer<typeof serverMessageSchema>;
export type RelayClientOutgoingMessageInput = z.infer<typeof relayClientOutgoingMessageSchema>;
export type RelayClientIncomingMessageInput = z.infer<typeof relayClientIncomingMessageSchema>;
export type RelayHostOutgoingMessageInput = z.infer<typeof relayHostOutgoingMessageSchema>;
export type RelayHostIncomingMessageInput = z.infer<typeof relayHostIncomingMessageSchema>;
