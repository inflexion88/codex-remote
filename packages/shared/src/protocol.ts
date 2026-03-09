import type {
  ApprovalRequest,
  ApprovalResolution,
  HostRegistrationRequest,
  HostRegistrationResponse,
  LogEntry,
  RelayErrorPayload,
  RelayStatusPayload,
  RelayPresencePayload,
  RemoteSessionInfo,
  SessionSnapshot,
  SessionStatus,
} from "./types.js";
import type { EventType } from "./events.js";

export type ClientMessage =
  | AttachSessionMessage
  | SendInstructionMessage
  | ApproveActionMessage
  | RejectActionMessage
  | StopSessionMessage
  | ResumeSessionMessage
  | PingMessage;

export type ServerMessage =
  | SessionSnapshotMessage
  | SessionStateMessage
  | SessionOutputMessage
  | SessionErrorMessage
  | ApprovalRequestMessage
  | ApprovalResolvedMessage
  | AckMessage
  | PongMessage;

export interface AttachSessionMessage {
  type: "session.attach";
  sessionId: string;
  authToken: string;
  clientId: string;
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

export interface RelayClientConnectMessage {
  type: "relay.client.connect";
  sessionId: string;
  joinToken: string;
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
