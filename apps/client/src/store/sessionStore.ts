import type {
  ApprovalRequest,
  RelayControlMessage,
  RelayStatusMessage,
  RemoteSessionInfo,
  ServerMessage,
  SessionStatus,
  TerminalState,
  ViewerRole,
  WorkspaceSnapshot,
} from "@codex-remote/shared";
import type { RelaySocketStatus } from "../api/websocket";

export interface ClientState {
  sessionId: string;
  sessionTitle: string;
  sessionStatus: SessionStatus;
  currentTask: string | null;
  relayOnline: boolean;
  connectionStatus: RelaySocketStatus;
  connectionErrorCode: string | null;
  connectionError: string | null;
  lastError: string | null;
  viewerRole: ViewerRole;
  canWrite: boolean;
  controllerClientId: string | null;
  connectedClients: number;
  pendingApproval: ApprovalRequest | null;
  workspace: WorkspaceSnapshot | null;
  terminal: TerminalState;
  terminalGeneration: number;
  needsTerminalHydration: boolean;
  structuredMode: boolean;
  unsupportedReason: string | null;
}

type ClientAction =
  | ServerMessage
  | RelayStatusMessage
  | RelayControlMessage
  | {
      type: "relay.ready";
      session: RemoteSessionInfo;
      connectedClients: number;
      viewerRole: ViewerRole;
      canWrite: boolean;
    }
  | {
      type: "connection.status";
      status: RelaySocketStatus;
    }
  | {
      type: "connection.error";
      code: string | null;
      message: string | null;
    };

export const initialState: ClientState = {
  sessionId: "",
  sessionTitle: "CODEX",
  sessionStatus: "idle",
  currentTask: null,
  relayOnline: false,
  connectionStatus: "idle",
  connectionErrorCode: null,
  connectionError: null,
  lastError: null,
  viewerRole: "viewer",
  canWrite: false,
  controllerClientId: null,
  connectedClients: 0,
  pendingApproval: null,
  workspace: null,
  terminal: createTerminalState(),
  terminalGeneration: 0,
  needsTerminalHydration: true,
  structuredMode: false,
  unsupportedReason: null,
};

export function reduceState(state: ClientState, action: ClientAction): ClientState {
  switch (action.type) {
    case "relay.ready": {
      const sessionChanged = Boolean(state.sessionId && state.sessionId !== action.session.sessionId);

      return {
        ...state,
        sessionId: action.session.sessionId,
        sessionTitle: action.session.title,
        connectedClients: action.connectedClients,
        viewerRole: action.viewerRole,
        canWrite: action.canWrite,
        connectionErrorCode: null,
        connectionError: null,
        pendingApproval: sessionChanged ? null : state.pendingApproval,
        workspace: sessionChanged ? null : state.workspace,
        terminal: sessionChanged ? createTerminalState() : state.terminal,
        terminalGeneration: sessionChanged ? state.terminalGeneration + 1 : state.terminalGeneration,
        needsTerminalHydration: sessionChanged ? true : state.needsTerminalHydration,
        unsupportedReason: sessionChanged ? null : state.unsupportedReason,
      };
    }

    case "connection.status":
      return {
        ...state,
        connectionStatus: action.status,
        relayOnline:
          action.status === "connected"
            ? state.relayOnline
            : action.status === "reconnecting"
              ? state.relayOnline
              : false,
        needsTerminalHydration: requiresHydrationAfterStatus(state.connectionStatus, action.status)
          ? true
          : state.needsTerminalHydration,
      };

    case "connection.error":
      return {
        ...state,
        connectionErrorCode: action.code,
        connectionError: action.message,
      };

    case "relay.status":
      return {
        ...state,
        relayOnline: action.payload.online,
        connectedClients: action.payload.connectedClients,
      };

    case "relay.control":
      return {
        ...state,
        viewerRole: action.payload.viewerRole,
        canWrite: action.payload.canWrite,
        controllerClientId: action.payload.controllerClientId,
      };

    case "session.snapshot": {
      const reset = shouldResetTerminal(state, action.payload.session.id, action.payload.terminal);
      const nextTerminal = reset
        ? action.payload.terminal
        : mergeTerminalSnapshot(state.terminal, action.payload.terminal);

      return {
        ...state,
        sessionId: action.payload.session.id,
        sessionStatus: action.payload.session.status,
        currentTask: action.payload.session.currentTask,
        connectedClients: action.payload.session.connectedClients,
        pendingApproval: action.payload.pendingApproval,
        workspace: null,
        terminal: nextTerminal,
        terminalGeneration: reset ? state.terminalGeneration + 1 : state.terminalGeneration,
        needsTerminalHydration: false,
        structuredMode: false,
        unsupportedReason: action.payload.terminal.mode === "unsupported" ? action.payload.terminal.unsupportedReason ?? "Live terminal unavailable." : null,
        lastError: null,
      };
    }

    case "session.state":
      return {
        ...state,
        sessionStatus: action.payload.status,
        currentTask: action.payload.currentTask,
        connectedClients: action.payload.connectedClients,
      };

    case "terminal.output":
      return {
        ...state,
        terminal: appendTerminalData(state.terminal, action.payload.data),
        structuredMode: false,
        unsupportedReason: null,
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
          state.pendingApproval?.id === action.payload.resolution.approvalId ? null : state.pendingApproval,
      };

    case "session.error":
      return {
        ...state,
        lastError: action.payload.message,
      };

    case "workspace.snapshot":
      return {
        ...state,
        structuredMode: true,
        workspace: action.payload,
        pendingApproval: action.payload.pendingApproval,
        unsupportedReason: null,
        lastError: null,
      };

    case "session.output":
    case "system.ack":
    case "system.pong":
      return state;
  }
}

function createTerminalState(): TerminalState {
  return {
    mode: "pty",
    cols: 96,
    rows: 28,
    scrollback: "",
    maxScrollbackChars: 120_000,
    unsupportedReason: null,
  };
}

function appendTerminalData(terminal: TerminalState, data: string): TerminalState {
  const next = `${terminal.scrollback}${data}`;
  const maxChars = terminal.maxScrollbackChars || 120_000;

  return {
    ...terminal,
    scrollback: next.length > maxChars ? next.slice(next.length - maxChars) : next,
  };
}

function requiresHydrationAfterStatus(previous: RelaySocketStatus, next: RelaySocketStatus): boolean {
  if (next === "reconnecting" || next === "disconnected") {
    return true;
  }

  return previous === "connected" && next === "error";
}

function shouldResetTerminal(
  state: ClientState,
  nextSessionId: string,
  incoming: TerminalState,
): boolean {
  if (state.needsTerminalHydration) {
    return true;
  }

  if (state.sessionId && state.sessionId !== nextSessionId) {
    return true;
  }

  if (state.terminal.mode !== incoming.mode) {
    return true;
  }

  if (!state.terminal.scrollback) {
    return false;
  }

  const tail = state.terminal.scrollback.slice(-Math.min(state.terminal.scrollback.length, 512));
  if (!tail) {
    return false;
  }

  return !incoming.scrollback.includes(tail);
}

function mergeTerminalSnapshot(current: TerminalState, incoming: TerminalState): TerminalState {
  const nextScrollback = incoming.scrollback.startsWith(current.scrollback)
    ? incoming.scrollback
    : current.scrollback;

  return {
    ...incoming,
    scrollback: nextScrollback,
  };
}
