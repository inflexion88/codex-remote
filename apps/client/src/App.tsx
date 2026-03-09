import { useEffect, useMemo, useReducer } from "react";
import type { ClientMessage } from "@codex-remote/shared";
import { RemoteSocket } from "./api/websocket";
import { ApprovalCard } from "./components/ApprovalCard";
import { InstructionBox } from "./components/InstructionBox";
import { LogStream } from "./components/LogStream";
import { SessionStatus } from "./components/SessionStatus";
import { type ClientState, initialState, reduceState } from "./store/sessionStore";

const CLIENT_ID_KEY = "codex_remote_client_id";
const RELAY_URL_KEY = "codex_remote_relay";

const CLIENT_ID = localStorage.getItem(CLIENT_ID_KEY) || crypto.randomUUID();
localStorage.setItem(CLIENT_ID_KEY, CLIENT_ID);

interface SessionConfig {
  sessionId: string;
  joinToken: string;
  relayBaseUrl: string;
  websocketUrl: string;
}

export function App() {
  const sessionConfig = useMemo(() => resolveSessionConfig(), []);
  const [state, dispatch] = useReducer(reduceState, {
    ...initialState,
    sessionId: sessionConfig.sessionId,
  });

  const socket = useMemo(() => {
    if (!sessionConfig.sessionId || !sessionConfig.joinToken) {
      return null;
    }

    return new RemoteSocket({
      websocketUrl: sessionConfig.websocketUrl,
      sessionId: sessionConfig.sessionId,
      joinToken: sessionConfig.joinToken,
      clientId: CLIENT_ID,
      onReady: (session, connectedClients) => {
        dispatch({
          type: "relay.ready",
          session,
          connectedClients,
        });
      },
      onMessage: (message) => {
        dispatch(message);
      },
      onStatusChange: (status) => {
        dispatch({
          type: "connection.status",
          status,
        });
      },
      onError: (error) => {
        dispatch({
          type: "connection.error",
          code: error.code,
          message: error.message,
        });
      },
    });
  }, [sessionConfig.joinToken, sessionConfig.sessionId, sessionConfig.websocketUrl]);

  useEffect(() => {
    if (!socket) return;

    socket.connect();
    return () => {
      socket.disconnect();
    };
  }, [socket]);

  useEffect(() => {
    if (!socket || state.connectionStatus !== "connected" || !state.sessionId) {
      return;
    }

    try {
      socket.send({
        type: "session.attach",
        sessionId: state.sessionId,
        authToken: sessionConfig.joinToken,
        clientId: CLIENT_ID,
      });
    } catch (error) {
      dispatch({
        type: "connection.error",
        code: "attach_failed",
        message: error instanceof Error ? error.message : "Failed to attach to remote session.",
      });
    }
  }, [socket, state.connectionStatus, state.sessionId, sessionConfig.joinToken]);

  const send = (message: ClientMessage) => {
    if (!socket) {
      dispatch({
        type: "connection.error",
        code: "missing_session_url",
        message: "Missing session URL parameters. Open a relay-generated session URL.",
      });
      return;
    }

    try {
      socket.send(message);
      dispatch({
        type: "connection.error",
        code: null,
        message: null,
      });
    } catch (error) {
      dispatch({
        type: "connection.error",
        code: "send_failed",
        message: error instanceof Error ? error.message : "Failed to send message.",
      });
    }
  };

  const issue = describeConnectionIssue(state);
  const isReady = state.connectionStatus === "connected" && state.relayOnline;

  return (
    <main className="app">
      <header className="hero">
        <div>
          <div className="eyebrow">codex-remote</div>
          <h1>{state.sessionTitle}</h1>
        </div>

        <div className="hero-meta">
          <span className={`pill pill-${state.connectionStatus}`}>{labelForConnection(state.connectionStatus)}</span>
          <span className={`pill ${state.relayOnline ? "pill-connected" : "pill-disconnected"}`}>
            {hostStatusLabel(state)}
          </span>
          <span className="meta-chip">{state.connectedClients} clients</span>
          <span className="meta-chip">{state.sessionId || "no session"}</span>
        </div>

        <div className="hero-subtitle muted">Relay {sessionConfig.relayBaseUrl}</div>
      </header>

      {!sessionConfig.sessionId || !sessionConfig.joinToken ? (
        <section className="card">
          <div className="label">Session URL required</div>
          <p className="muted">
            Open the relay-generated session URL, or provide `sessionId`, `token`, and `relay` in the query string.
          </p>
          <pre className="diff">/?sessionId=&lt;session-id&gt;&amp;token=&lt;join-token&gt;&amp;relay=http://localhost:8788</pre>
        </section>
      ) : null}

      {issue ? (
        <section className="card error-card">
          <div className="label">{issue.label}</div>
          <div>{issue.message}</div>
        </section>
      ) : null}

      <SessionStatus
        status={state.status}
        currentTask={state.currentTask}
        sessionId={state.sessionId}
        connectedClients={state.connectedClients}
        connectionStatus={state.connectionStatus}
        relayOnline={state.relayOnline}
      />

      <ApprovalCard
        approval={state.pendingApproval}
        disabled={!isReady}
        onApprove={(approvalId) =>
          send({
            type: "approval.approve",
            sessionId: state.sessionId,
            approvalId,
            clientId: CLIENT_ID,
          })
        }
        onReject={(approvalId) =>
          send({
            type: "approval.reject",
            sessionId: state.sessionId,
            approvalId,
            clientId: CLIENT_ID,
            reason: "Rejected from codex-remote web console",
          })
        }
      />

      <InstructionBox
        disabled={!isReady}
        onSend={(instruction) =>
          send({
            type: "instruction.send",
            sessionId: state.sessionId,
            instruction,
            clientId: CLIENT_ID,
          })
        }
      />

      <section className="card">
        <div className="label">Controls</div>
        <div className="actions">
          <button
            className="secondary"
            disabled={!isReady}
            onClick={() =>
              send({
                type: "session.stop",
                sessionId: state.sessionId,
                clientId: CLIENT_ID,
              })
            }
          >
            Stop Session
          </button>
        </div>
      </section>

      <LogStream logs={state.logs} />
    </main>
  );
}

function resolveSessionConfig(): SessionConfig {
  const params = new URLSearchParams(window.location.search);
  const sessionId = params.get("sessionId")?.trim() || "";
  const joinToken = params.get("token")?.trim() || "";
  const relayBaseUrl = resolveRelayBaseUrl(params);

  return {
    sessionId,
    joinToken,
    relayBaseUrl,
    websocketUrl: toWebSocketUrl(relayBaseUrl),
  };
}

function resolveRelayBaseUrl(params: URLSearchParams): string {
  const queryRelay = params.get("relay")?.trim();
  if (queryRelay) {
    localStorage.setItem(RELAY_URL_KEY, queryRelay);
    return queryRelay;
  }

  return localStorage.getItem(RELAY_URL_KEY) || window.location.origin;
}

function toWebSocketUrl(baseUrl: string): string {
  const url = new URL(baseUrl, window.location.origin);
  if (url.protocol === "https:") {
    url.protocol = "wss:";
  } else if (url.protocol === "http:") {
    url.protocol = "ws:";
  }

  url.pathname = "/ws";
  url.search = "";
  url.hash = "";
  return url.toString();
}

function labelForConnection(status: string): string {
  switch (status) {
    case "connected":
      return "Connected";
    case "connecting":
      return "Connecting";
    case "reconnecting":
      return "Reconnecting";
    case "error":
      return "Needs attention";
    case "disconnected":
      return "Disconnected";
    default:
      return "Idle";
  }
}

function hostStatusLabel(state: ClientState): string {
  if (state.connectionStatus !== "connected") {
    return "Relay offline";
  }

  return state.relayOnline ? "Host online" : "Host offline";
}

function describeConnectionIssue(
  state: ClientState,
): {
  label: string;
  message: string;
} | null {
  if (state.connectionErrorCode === "unauthorized" || state.connectionErrorCode === "unknown_session") {
    return {
      label: "Session URL",
      message: "This remote session link is invalid or has expired. Start a new host session and reopen its URL.",
    };
  }

  if (state.connectionErrorCode === "host_offline") {
    return {
      label: "Host Offline",
      message: "The relay is reachable, but the local Codex host is offline. Leave this page open while the host reconnects.",
    };
  }

  if (state.connectionError) {
    return {
      label: "Connection",
      message: state.connectionError,
    };
  }

  if (state.connectionStatus === "connected" && !state.relayOnline) {
    return {
      label: "Host Offline",
      message: "Connected to the relay. Waiting for the local Codex host to come back online.",
    };
  }

  if (state.lastError) {
    return {
      label: "Session",
      message: state.lastError,
    };
  }

  return null;
}
