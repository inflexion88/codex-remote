import type {
  AuthLoginRequest,
  AuthLoginResponse,
  ApprovalRequest,
  ApprovalResolution,
  ConversationItem,
  HostRegistrationRequest,
  HostRegistrationResponse,
  LogEntry,
  ActivityEntry,
  RelayControlPayload,
  RelayErrorPayload,
  RelayStatusPayload,
  RelayPresencePayload,
  RemoteThreadSummary,
  RemoteSessionInfo,
  SessionSnapshot,
  SessionStatus,
  TerminalSize,
  ViewerRedeemRequest,
  ViewerRedeemResponse,
  ViewerRole,
  WorkspaceSnapshot,
} from "./types.js";
import type { EventType } from "./events.js";

export type ClientMessage =
  | AttachSessionMessage
  | ClaimControlMessage
  | ReleaseControlMessage
  | WorkspaceRefreshMessage
  | ThreadOpenMessage
  | ThreadNewMessage
  | TurnStartMessage
  | TurnSteerMessage
  | TurnInterruptMessage
  | ApprovalRespondMessage
  | SendInstructionMessage
  | ApproveActionMessage
  | RejectActionMessage
  | StopSessionMessage
  | ResumeSessionMessage
  | TerminalInputMessage
  | TerminalResizeMessage
  | PingMessage;

export type ServerMessage =
  | SessionSnapshotMessage
  | SessionStateMessage
  | SessionOutputMessage
  | SessionErrorMessage
  | ApprovalRequestMessage
  | ApprovalResolvedMessage
  | WorkspaceSnapshotMessage
  | TerminalOutputMessage
  | AckMessage
  | PongMessage;

export interface AttachSessionMessage {
  type: "session.attach";
  sessionId: string;
  clientId: string;
}

export interface ClaimControlMessage {
  type: "session.claim_control";
  sessionId: string;
  clientId: string;
}

export interface ReleaseControlMessage {
  type: "session.release_control";
  sessionId: string;
  clientId: string;
}

export interface WorkspaceRefreshMessage {
  type: "workspace.refresh";
  sessionId: string;
  clientId: string;
}

export interface ThreadOpenMessage {
  type: "thread.open";
  sessionId: string;
  clientId: string;
  threadId: string;
}

export interface ThreadNewMessage {
  type: "thread.new";
  sessionId: string;
  clientId: string;
  input?: string;
}

export interface TurnStartMessage {
  type: "turn.start";
  sessionId: string;
  clientId: string;
  input: string;
}

export interface TurnSteerMessage {
  type: "turn.steer";
  sessionId: string;
  clientId: string;
  input: string;
}

export interface TurnInterruptMessage {
  type: "turn.interrupt";
  sessionId: string;
  clientId: string;
}

export interface ApprovalRespondMessage {
  type: "approval.respond";
  sessionId: string;
  clientId: string;
  approvalId: string;
  decision: string;
}

export interface SendInstructionMessage {
  type: "instruction.send";
  sessionId: string;
  instruction: string;
  clientId: string;
}

export interface ApproveActionMessage {
  type: "approval.approve";
  sessionId: string;
  approvalId: string;
  clientId: string;
}

export interface RejectActionMessage {
  type: "approval.reject";
  sessionId: string;
  approvalId: string;
  clientId: string;
  reason?: string;
}

export interface StopSessionMessage {
  type: "session.stop";
  sessionId: string;
  clientId: string;
}

export interface ResumeSessionMessage {
  type: "session.resume";
  sessionId: string;
  clientId: string;
}

export interface TerminalInputMessage {
  type: "terminal.input";
  sessionId: string;
  clientId: string;
  data: string;
}

export interface TerminalResizeMessage {
  type: "terminal.resize";
  sessionId: string;
  clientId: string;
  size: TerminalSize;
}

export interface PingMessage {
  type: "system.ping";
  ts: string;
}

export interface SessionSnapshotMessage {
  type: "session.snapshot";
  eventType: EventType;
  payload: SessionSnapshot;
}

export interface SessionStateMessage {
  type: "session.state";
  eventType: EventType;
  payload: {
    sessionId: string;
    status: SessionStatus;
    updatedAt: string;
    currentTask: string | null;
    connectedClients: number;
  };
}

export interface SessionOutputMessage {
  type: "session.output";
  eventType: EventType;
  payload: {
    sessionId: string;
    entry: LogEntry;
  };
}

export interface SessionErrorMessage {
  type: "session.error";
  eventType: EventType;
  payload: {
    sessionId: string;
    message: string;
    code?: string;
    details?: unknown;
    ts: string;
  };
}

export interface ApprovalRequestMessage {
  type: "approval.request";
  eventType: EventType;
  payload: {
    sessionId: string;
    approval: ApprovalRequest;
  };
}

export interface ApprovalResolvedMessage {
  type: "approval.resolved";
  eventType: EventType;
  payload: {
    sessionId: string;
    resolution: ApprovalResolution;
  };
}

export interface WorkspaceSnapshotMessage {
  type: "workspace.snapshot";
  eventType: EventType;
  payload: WorkspaceSnapshot;
}

export interface TerminalOutputMessage {
  type: "terminal.output";
  eventType: EventType;
  payload: {
    sessionId: string;
    data: string;
    ts: string;
  };
}

export interface AckMessage {
  type: "system.ack";
  payload: {
    requestType: string;
    ok: boolean;
    ts: string;
  };
}

export interface PongMessage {
  type: "system.pong";
  payload: {
    ts: string;
  };
}

export interface RelayStatusMessage {
  type: "relay.status";
  payload: RelayStatusPayload;
}

export interface RelayControlMessage {
  type: "relay.control";
  payload: RelayControlPayload;
}

export interface AuthLoginRequestMessage extends AuthLoginRequest {}
export interface AuthLoginResponseMessage extends AuthLoginResponse {}
export interface ViewerRedeemRequestMessage extends ViewerRedeemRequest {}
export interface ViewerRedeemResponseMessage extends ViewerRedeemResponse {}

export interface RelayClientConnectMessage {
  type: "relay.client.connect";
  sessionId: string;
  viewerToken: string;
  clientId: string;
}

export interface RelayClientPublishMessage {
  type: "relay.client.publish";
  message: ClientMessage;
}

export interface RelayClientReadyMessage {
  type: "relay.client.ready";
  payload: {
    session: RemoteSessionInfo;
    clientId: string;
    connectedClients: number;
    viewerRole: ViewerRole;
    canWrite: boolean;
    ts: string;
  };
}

export interface RelayClientServerMessage {
  type: "relay.client.server_message";
  message: ServerMessage;
}

export interface RelayHostConnectMessage {
  type: "relay.host.connect";
  sessionId: string;
  hostToken: string;
}

export interface RelayHostPublishMessage {
  type: "relay.host.publish";
  message: ServerMessage;
}

export interface RelayHostReadyMessage {
  type: "relay.host.ready";
  payload: {
    session: RemoteSessionInfo;
    connectedClients: number;
    ts: string;
  };
}

export interface RelayHostClientMessage {
  type: "relay.host.client_message";
  clientId: string;
  message: ClientMessage;
}

export interface RelayHostPresenceMessage {
  type: "relay.host.presence";
  payload: RelayPresencePayload;
}

export interface RelaySystemErrorMessage {
  type: "relay.system.error";
  payload: RelayErrorPayload;
}

export type RelayClientOutgoingMessage = RelayClientConnectMessage | RelayClientPublishMessage | PingMessage;

export type RelayClientIncomingMessage =
  | RelayClientReadyMessage
  | RelayClientServerMessage
  | RelayStatusMessage
  | RelayControlMessage
  | RelaySystemErrorMessage
  | PongMessage;

export type RelayHostOutgoingMessage = RelayHostConnectMessage | RelayHostPublishMessage | PingMessage;

export type RelayHostIncomingMessage =
  | RelayHostReadyMessage
  | RelayHostClientMessage
  | RelayStatusMessage
  | RelayHostPresenceMessage
  | RelaySystemErrorMessage
  | PongMessage;

export type RelayHttpRegistrationRequest = HostRegistrationRequest;
export type RelayHttpRegistrationResponse = HostRegistrationResponse;
