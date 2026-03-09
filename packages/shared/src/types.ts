export type SessionStatus =
  | "idle"
  | "starting"
  | "running"
  | "waiting_for_approval"
  | "stopping"
  | "completed"
  | "failed"
  | "disconnected";

export type ApprovalKind =
  | "patch_apply"
  | "command_execute"
  | "file_write"
  | "destructive_action"
  | "unknown";

export interface SessionSummary {
  id: string;
  status: SessionStatus;
  createdAt: string;
  updatedAt: string;
  currentTask: string | null;
  connectedClients: number;
}

export interface LogEntry {
  id: string;
  ts: string;
  stream: "stdout" | "stderr" | "system";
  line: string;
}

export interface ApprovalRequest {
  id: string;
  kind: ApprovalKind;
  title: string;
  summary: string;
  details?: {
    files?: string[];
    command?: string;
    diffPreview?: string;
    raw?: unknown;
  };
  createdAt: string;
  expiresAt: string | null;
}

export interface ApprovalResolution {
  approvalId: string;
  resolvedAt: string;
  resolvedBy: string;
  decision: "approved" | "rejected";
  reason?: string;
}

export interface SessionSnapshot {
  session: SessionSummary;
  logs: LogEntry[];
  pendingApproval: ApprovalRequest | null;
}

export interface PairingToken {
  token: string;
  issuedAt: string;
  expiresAt: string;
}

export interface RemoteSessionInfo {
  sessionId: string;
  title: string;
  createdAt: string;
  expiresAt: string | null;
  sessionUrl: string;
}

export interface HostRegistrationRequest {
  sessionId?: string;
  title?: string;
}

export interface HostRegistrationResponse {
  session: RemoteSessionInfo;
  hostToken: string;
  clientToken: string;
  relayWebSocketUrl: string;
}

export interface RelayErrorPayload {
  code: string;
  message: string;
  ts: string;
}

export interface RelayStatusPayload {
  sessionId: string;
  online: boolean;
  connectedClients: number;
  ts: string;
}

export interface RelayPresencePayload {
  sessionId: string;
  connectedClients: number;
  clientId?: string;
  ts: string;
}
