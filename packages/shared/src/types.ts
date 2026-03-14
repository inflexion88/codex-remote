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

export interface TerminalSize {
  cols: number;
  rows: number;
}

export interface TerminalState extends TerminalSize {
  mode: "pty" | "structured" | "unsupported";
  scrollback: string;
  maxScrollbackChars: number;
  unsupportedReason?: string | null;
}

export type ViewerRole = "viewer" | "controller";

export interface RemoteThreadSummary {
  id: string;
  name: string | null;
  preview: string;
  cwd: string;
  updatedAt: number;
  status: string;
  agentNickname?: string | null;
  agentRole?: string | null;
}

export interface ConversationItem {
  id: string;
  kind:
    | "user_message"
    | "agent_message"
    | "reasoning"
    | "plan"
    | "command_execution"
    | "file_change"
    | "tool_call"
    | "context";
  title: string | null;
  text: string;
  status?: string | null;
  meta?: Record<string, unknown>;
}

export interface ConversationTurn {
  id: string;
  title: string | null;
  status: string | null;
  startedAt: string;
  updatedAt: string;
  items: ConversationItem[];
}

export interface TurnHistoryEntry {
  id: string;
  title: string | null;
  preview: string;
  status: string | null;
  updatedAt: string;
}

export interface ActivityEntry {
  id: string;
  kind: string;
  title: string;
  detail: string | null;
  status: string | null;
  ts: string;
  threadId?: string | null;
  turnId?: string | null;
}

export interface ApprovalRequest {
  id: string;
  kind: ApprovalKind;
  title: string;
  summary: string;
  requestId?: string;
  threadId?: string;
  turnId?: string;
  availableDecisions?: string[];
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
  terminal: TerminalState;
  pendingApproval: ApprovalRequest | null;
}

export interface WorkspaceSnapshot {
  sessionId: string;
  sessionTitle: string;
  activeThreadId: string | null;
  activeTurnId: string | null;
  activeTurnStatus: string | null;
  canSteer: boolean;
  threads: RemoteThreadSummary[];
  items: ConversationItem[];
  currentTurn?: ConversationTurn | null;
  historyTurns?: ConversationTurn[];
  recentTurns?: TurnHistoryEntry[];
  activities: ActivityEntry[];
  pendingApproval: ApprovalRequest | null;
  updatedAt: string;
}

export interface PairingToken {
  token: string;
  issuedAt: string;
  expiresAt: string;
}

export interface AuthUser {
  userId: string;
  email: string;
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
  pairingCode: string;
  pairingCodeExpiresAt: string;
  relayWebSocketUrl: string;
}

export interface AuthLoginRequest {
  email: string;
  password: string;
  deviceName?: string;
}

export interface AuthLoginResponse {
  accessToken: string;
  expiresAt: string;
  user: AuthUser;
}

export interface ViewerRedeemRequest {
  pairingCode: string;
  deviceName?: string;
}

export interface ViewerRedeemResponse {
  session: RemoteSessionInfo;
  viewerToken: string;
  relayWebSocketUrl: string;
  viewerRole: ViewerRole;
}

export interface ViewerAttachResponse {
  session: RemoteSessionInfo;
  viewerToken: string;
  relayWebSocketUrl: string;
  viewerRole: ViewerRole;
}

export interface RelayHttpError {
  ok: false;
  code: string;
  message: string;
  sessionId?: string;
  sessionExpiresAt?: string | null;
  pairingCodeExpiresAt?: string | null;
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

export interface RelayControlPayload {
  sessionId: string;
  controllerClientId: string | null;
  viewerRole: ViewerRole;
  canWrite: boolean;
  ts: string;
}

export interface RelayPresencePayload {
  sessionId: string;
  connectedClients: number;
  clientId?: string;
  ts: string;
}
