import type {
  ApprovalRequest,
  LogEntry,
  RelayStatusMessage,
  RemoteSessionInfo,
  ServerMessage,
  SessionStatus,
} from "@codex-remote/shared";
import type { RelaySocketStatus } from "../api/websocket";

export interface ClientState {
  sessionId: string;
  sessionTitle: string;
  status: SessionStatus;
  currentTask: string | null;
  connectedClients: number;
  relayOnline: boolean;
  logs: LogEntry[];
  pendingApproval: ApprovalRequest | null;
  connectionStatus: RelaySocketStatus;
  connectionError: string | null;
  lastError: string | null;
}

type ClientAction =
  | ServerMessage
  | RelayStatusMessage
  | {
      type: "relay.ready";
      session: RemoteSessionInfo;
      connectedClients: number;
    }
  | {
      type: "connection.status";
      status: RelaySocketStatus;
    }
  | {
      type: "connection.error";
      message: string | null;
    };

export const initialState: ClientState = {
  sessionId: "",
  sessionTitle: "Codex Remote",
  status: "idle",
  currentTask: null,
  connectedClients: 0,
  relayOnline: false,
  logs: [],
  pendingApproval: null,
  connectionStatus: "idle",
  connectionError: null,
  lastError: null,
};

export function reduceState(state: ClientState, action: ClientAction): ClientState {
  switch (action.type) {
    case "relay.ready":
      return {
        ...state,
        sessionId: action.session.sessionId,
        sessionTitle: action.session.title,
        connectedClients: action.connectedClients,
        relayOnline: true,
        connectionError: null,
      };

    case "connection.status":
      return {
        ...state,
        connectionStatus: action.status,
      };

    case "connection.error":
      return {
        ...state,
        connectionError: action.message,
      };

    case "session.snapshot":
      return {
        ...state,
        sessionId: action.payload.session.id,
        status: action.payload.session.status,
        currentTask: action.payload.session.currentTask,
        connectedClients: action.payload.session.connectedClients,
        logs: action.payload.logs,
        pendingApproval: action.payload.pendingApproval,
      };

    case "session.state":
      return {
        ...state,
        sessionId: action.payload.sessionId,
        status: action.payload.status,
        currentTask: action.payload.currentTask,
        connectedClients: action.payload.connectedClients,
      };

    case "relay.status":
      return {
        ...state,
        sessionId: action.payload.sessionId,
        relayOnline: action.payload.online,
        connectedClients: action.payload.connectedClients,
      };

    case "session.output":
      return {
        ...state,
        logs: [...state.logs, action.payload.entry].slice(-500),
      };

    case "approval.request":
      return {
        ...state,
        pendingApproval: action.payload.approval,
      };

    case "approval.resolved":
      return {
        ...state,
        pendingApproval:
          state.pendingApproval?.id === action.payload.resolution.approvalId
            ? null
            : state.pendingApproval,
      };

    case "session.error":
      return {
        ...state,
        lastError: action.payload.message,
      };

    case "system.ack":
    case "system.pong":
      return state;
  }
}
