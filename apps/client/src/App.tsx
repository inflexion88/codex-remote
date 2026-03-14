import { useEffect, useMemo, useReducer, useState, type FormEvent } from "react";
import type { ApprovalRequest, ClientMessage } from "@codex-remote/shared";
import { RelayHttpRequestError, attachViewerSession, loginRelay } from "./api/http";
import { RemoteSocket } from "./api/websocket";
import { TerminalComposer } from "./components/TerminalComposer";
import { TerminalView } from "./components/TerminalView";
import { type ClientState, initialState, reduceState } from "./store/sessionStore";

const CLIENT_ID_KEY = "codex_remote_client_id";
const RELAY_URL_KEY = "codex_remote_relay";
const AUTH_SESSION_KEY = "codex_remote_auth_session";
const LEGACY_ACCESS_TOKEN_KEY = "codex_remote_access_token";

const CLIENT_ID = localStorage.getItem(CLIENT_ID_KEY) || crypto.randomUUID();
localStorage.setItem(CLIENT_ID_KEY, CLIENT_ID);

interface SessionConfig {
  sessionId: string;
  relayBaseUrl: string;
}

interface ViewerConnection {
  viewerToken: string;
  websocketUrl: string;
}

interface StoredAuthSession {
  accessToken: string;
  expiresAt: string;
  relayBaseUrl: string;
}

export function App() {
  const sessionConfig = useMemo(() => resolveSessionConfig(), []);
  const isCompactViewport = useIsCompactViewport();
  const [state, dispatch] = useReducer(reduceState, {
    ...initialState,
    sessionId: sessionConfig.sessionId,
  });
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authSession, setAuthSession] = useState<StoredAuthSession | null>(() =>
    readStoredAuthSession(sessionConfig.relayBaseUrl),
  );
  const [viewerConnection, setViewerConnection] = useState<ViewerConnection | null>(null);
  const [busy, setBusy] = useState<"idle" | "login" | "attach">("idle");
  const [visibleConnectionStatus, setVisibleConnectionStatus] = useState<ClientState["connectionStatus"]>("idle");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileInputOpen, setMobileInputOpen] = useState(false);
  const accessToken = authSession?.accessToken ?? "";
  const unsupported = state.terminal.mode === "unsupported";
  const workspace = state.structuredMode ? state.workspace : null;
  const startScreen = Boolean(workspace);
  const isReady = state.connectionStatus === "connected" && state.relayOnline;
  const canWrite = isReady && state.canWrite && !unsupported;

  const socket = useMemo(() => {
    if (!sessionConfig.sessionId || !viewerConnection?.viewerToken) {
      return null;
    }

    return new RemoteSocket({
      websocketUrl: viewerConnection.websocketUrl,
      sessionId: sessionConfig.sessionId,
      viewerToken: viewerConnection.viewerToken,
      clientId: CLIENT_ID,
      onReady: (session, connectedClients, viewerRole, canWrite) => {
        dispatch({
          type: "relay.ready",
          session,
          connectedClients,
          viewerRole,
          canWrite,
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
        if (error.code === "unauthorized" && error.fatal) {
          setViewerConnection(null);
        }
        dispatch({
          type: "connection.error",
          code: error.code,
          message: error.message,
        });
      },
    });
  }, [sessionConfig.sessionId, viewerConnection]);

  useEffect(() => {
    if (!accessToken || !sessionConfig.sessionId || viewerConnection) {
      return;
    }

    let cancelled = false;
    setBusy("attach");
    dispatch({
      type: "connection.error",
      code: null,
      message: null,
    });

    attachViewerSession(sessionConfig.relayBaseUrl, accessToken, sessionConfig.sessionId)
      .then((result) => {
        if (cancelled) return;
        setViewerConnection({
          viewerToken: result.viewerToken,
          websocketUrl: result.relayWebSocketUrl,
        });
      })
      .catch((error) => {
        if (cancelled) return;
        if (error instanceof RelayHttpRequestError && error.status === 401) {
          clearStoredAuthSession();
          setAuthSession(null);
          setViewerConnection(null);
        }
        dispatch({
          type: "connection.error",
          code: error instanceof RelayHttpRequestError ? error.code : "attach_failed",
          message: error instanceof Error ? error.message : "Failed to restore this session.",
        });
      })
      .finally(() => {
        if (!cancelled) {
          setBusy("idle");
        }
      });

    return () => {
      cancelled = true;
    };
  }, [accessToken, sessionConfig.relayBaseUrl, sessionConfig.sessionId, viewerConnection]);

  useEffect(() => {
    if (!socket) return;
    socket.connect();
    return () => socket.disconnect();
  }, [socket]);

  useEffect(() => {
    if (state.connectionStatus === "connecting" || state.connectionStatus === "reconnecting") {
      const timer = window.setTimeout(() => {
        setVisibleConnectionStatus((current) =>
          state.connectionStatus === "connecting" || state.connectionStatus === "reconnecting"
            ? state.connectionStatus
            : current,
        );
      }, 1200);
      return () => window.clearTimeout(timer);
    }

    setVisibleConnectionStatus(state.connectionStatus);
  }, [state.connectionStatus]);

  useEffect(() => {
    if (!isCompactViewport) {
      setMobileMenuOpen(false);
      setMobileInputOpen(false);
    }
  }, [isCompactViewport]);

  useEffect(() => {
    if (!canUseMobileInput(isCompactViewport, canWrite, startScreen, unsupported)) {
      setMobileInputOpen(false);
    }
  }, [isCompactViewport, canWrite, startScreen, unsupported]);

  const send = (message: ClientMessage) => {
    if (!socket) {
      dispatch({
        type: "connection.error",
        code: "missing_viewer_token",
        message: "Sign in to restore this session first.",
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

  const overlay = describeOverlay(state, sessionConfig, accessToken, viewerConnection, busy);
  const promptPlaceholder = unsupported
    ? "Live terminal unavailable"
    : startScreen
    ? "Start or resume a secure remote Codex session"
    : !canWrite
    ? "Read-only terminal"
    : state.sessionStatus === "running"
      ? "Type into the live Codex terminal"
      : "Send input to Codex";
  const mobileInputEnabled = canUseMobileInput(isCompactViewport, canWrite, startScreen, unsupported);

  return (
    <main className="remote-terminal-app">
      <header className="terminal-topbar">
        <div className="terminal-topbar-left terminal-topbar-lockup">
          <div className="terminal-brand">CODEX</div>
          <div className="terminal-subtitle">{describeSession(state)}</div>
        </div>

        <div className="terminal-topbar-right terminal-topbar-right-desktop">
          <StatusPill tone={toneForConnection(visibleConnectionStatus)} text={labelForConnection(visibleConnectionStatus)} />
          <StatusPill tone={state.relayOnline ? "good" : "warn"} text={state.relayOnline ? "Host online" : "Host offline"} />
          <StatusPill tone={canWrite ? "good" : "muted"} text={canWrite ? "Control" : "Viewer"} />
          <button
            className="chrome-button"
            disabled={!isReady || !state.sessionId}
            onClick={() =>
              send({
                type: "session.attach",
                sessionId: state.sessionId,
                clientId: CLIENT_ID,
              })
            }
            type="button"
          >
            Refresh
          </button>
          <button
            className="chrome-button"
            disabled={!canWrite || !state.sessionId}
            onClick={() =>
              send({
                type: "turn.interrupt",
                sessionId: state.sessionId,
                clientId: CLIENT_ID,
              })
            }
            type="button"
          >
            Interrupt
          </button>
          {!state.canWrite ? (
            <button
              className="chrome-button"
              disabled={!isReady || !state.sessionId}
              onClick={() =>
                send({
                  type: "session.claim_control",
                  sessionId: state.sessionId,
                  clientId: CLIENT_ID,
                })
              }
              type="button"
            >
              Take control
            </button>
          ) : (
            <button
              className="chrome-button"
              disabled={!isReady || !state.sessionId}
              onClick={() =>
                send({
                  type: "session.release_control",
                  sessionId: state.sessionId,
                  clientId: CLIENT_ID,
                })
              }
              type="button"
            >
              Release
            </button>
          )}
          {accessToken ? (
            <button className="chrome-button" onClick={handleLogout} type="button">
              Log out
            </button>
          ) : null}
        </div>

        <div className="terminal-topbar-right terminal-topbar-right-mobile">
          <StatusPill tone={toneForConnection(visibleConnectionStatus)} text={labelForConnection(visibleConnectionStatus)} />
          <button
            className="chrome-button mobile-menu-button"
            onClick={() => setMobileMenuOpen(true)}
            type="button"
          >
            Menu
          </button>
        </div>
      </header>

      <section className="terminal-stage-shell">
        {state.pendingApproval ? (
          <ApprovalOverlay
            approval={state.pendingApproval}
            canWrite={canWrite}
            onRespond={(decision) => {
              if (!state.sessionId) return;
              send({
                type: "approval.respond",
                sessionId: state.sessionId,
                clientId: CLIENT_ID,
                approvalId: state.pendingApproval!.id,
                decision,
              });
            }}
          />
        ) : null}

        {workspace ? (
          <StartSessionScreen
            sessions={workspace.threads}
            onResumeLast={() => {
              if (!state.sessionId) return;
              send({
                type: "session.resume",
                sessionId: state.sessionId,
                clientId: CLIENT_ID,
              });
            }}
            onStartNew={() => {
              if (!state.sessionId) return;
              send({
                type: "thread.new",
                sessionId: state.sessionId,
                clientId: CLIENT_ID,
              });
            }}
            onResumeSession={(threadId) => {
              if (!state.sessionId) return;
              send({
                type: "thread.open",
                sessionId: state.sessionId,
                clientId: CLIENT_ID,
                threadId,
              });
            }}
          />
        ) : unsupported ? (
          <section className="terminal-unsupported terminal-unsupported-full">
            <div className="terminal-unsupported-title">Live terminal unavailable</div>
            <div className="terminal-unsupported-body">
              {state.unsupportedReason ??
                "This session does not expose a live Apple Terminal tab yet. Run `node apps/host/dist/index.js share-current` inside the exact Codex Terminal tab you want to control."}
            </div>
          </section>
        ) : (
          <TerminalView
            generation={state.terminalGeneration}
            interactive={canWrite}
            onInput={(data) => {
              if (!state.sessionId) return;
              send({
                type: "terminal.input",
                sessionId: state.sessionId,
                clientId: CLIENT_ID,
                data,
              });
            }}
            onResize={(cols, rows) => {
              if (!state.sessionId) return;
              send({
                type: "terminal.resize",
                sessionId: state.sessionId,
                clientId: CLIENT_ID,
                size: { cols, rows },
              });
            }}
            terminal={state.terminal}
          />
        )}
      </section>

      {isCompactViewport && mobileInputEnabled ? (
        <button
          className="mobile-input-launcher primary-button"
          onClick={() => setMobileInputOpen(true)}
          type="button"
        >
          Input
        </button>
      ) : null}

      {overlay ? (
        <section className={`floating-panel floating-panel-${overlay.tone}`}>
          <div className="floating-panel-title">{overlay.title}</div>
          <div className="floating-panel-body">{overlay.body}</div>
          {overlay.kind === "login" ? (
            <form className="stack-form" onSubmit={(event) => void handleLogin(event)}>
              <input autoComplete="username" onChange={(event) => setEmail(event.target.value)} placeholder="Email" value={email} />
              <input
                autoComplete="current-password"
                onChange={(event) => setPassword(event.target.value)}
                placeholder="Password"
                type="password"
                value={password}
              />
              <button className="primary-button" disabled={busy !== "idle"} type="submit">
                {busy === "login" ? "Signing in..." : "Sign in"}
              </button>
            </form>
          ) : null}
        </section>
      ) : null}

      {isCompactViewport && mobileMenuOpen ? (
        <section className="mobile-sheet-backdrop" onClick={() => setMobileMenuOpen(false)}>
          <div className="mobile-sheet" onClick={(event) => event.stopPropagation()}>
            <div className="mobile-sheet-header">
              <div>
                <div className="mobile-sheet-eyebrow">Session</div>
                <div className="mobile-sheet-title">Live terminal actions</div>
              </div>
              <button className="chrome-button" onClick={() => setMobileMenuOpen(false)} type="button">
                Close
              </button>
            </div>
            <div className="mobile-sheet-status">
              <StatusPill tone={toneForConnection(visibleConnectionStatus)} text={labelForConnection(visibleConnectionStatus)} />
              <StatusPill tone={state.relayOnline ? "good" : "warn"} text={state.relayOnline ? "Host online" : "Host offline"} />
              <StatusPill tone={canWrite ? "good" : "muted"} text={canWrite ? "Control" : "Viewer"} />
            </div>
            <div className="mobile-sheet-actions">
              <button
                className="chrome-button"
                disabled={!isReady || !state.sessionId}
                onClick={() => {
                  setMobileMenuOpen(false);
                  send({
                    type: "session.attach",
                    sessionId: state.sessionId,
                    clientId: CLIENT_ID,
                  });
                }}
                type="button"
              >
                Refresh
              </button>
              <button
                className="chrome-button"
                disabled={!canWrite || !state.sessionId}
                onClick={() => {
                  setMobileMenuOpen(false);
                  send({
                    type: "turn.interrupt",
                    sessionId: state.sessionId,
                    clientId: CLIENT_ID,
                  });
                }}
                type="button"
              >
                Interrupt
              </button>
              {!state.canWrite ? (
                <button
                  className="chrome-button"
                  disabled={!isReady || !state.sessionId}
                  onClick={() => {
                    setMobileMenuOpen(false);
                    send({
                      type: "session.claim_control",
                      sessionId: state.sessionId,
                      clientId: CLIENT_ID,
                    });
                  }}
                  type="button"
                >
                  Take control
                </button>
              ) : (
                <button
                  className="chrome-button"
                  disabled={!isReady || !state.sessionId}
                  onClick={() => {
                    setMobileMenuOpen(false);
                    send({
                      type: "session.release_control",
                      sessionId: state.sessionId,
                      clientId: CLIENT_ID,
                    });
                  }}
                  type="button"
                >
                  Release
                </button>
              )}
              {accessToken ? (
                <button
                  className="chrome-button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    handleLogout();
                  }}
                  type="button"
                >
                  Log out
                </button>
              ) : null}
            </div>
          </div>
        </section>
      ) : null}

      {isCompactViewport && mobileInputOpen ? (
        <section className="mobile-sheet-backdrop" onClick={() => setMobileInputOpen(false)}>
          <div className="mobile-sheet mobile-input-sheet" onClick={(event) => event.stopPropagation()}>
            <div className="mobile-sheet-header">
              <div>
                <div className="mobile-sheet-eyebrow">Input</div>
                <div className="mobile-sheet-title">{promptPlaceholder}</div>
              </div>
              <button className="chrome-button" onClick={() => setMobileInputOpen(false)} type="button">
                Close
              </button>
            </div>
            <TerminalComposer
              disabled={!canWrite || Boolean(startScreen)}
              onSubmitted={() => setMobileInputOpen(false)}
              onSendControl={(data) => {
                if (!state.sessionId) return;
                send({
                  type: "terminal.input",
                  sessionId: state.sessionId,
                  clientId: CLIENT_ID,
                  data,
                });
              }}
              onSendText={(text) => {
                if (!state.sessionId) return;
                send({
                  type: "instruction.send",
                  sessionId: state.sessionId,
                  clientId: CLIENT_ID,
                  instruction: text,
                });
              }}
            />
          </div>
        </section>
      ) : null}
    </main>
  );

  async function handleLogin(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setBusy("login");

    try {
      const result = await loginRelay(sessionConfig.relayBaseUrl, email, password);
      const nextAuthSession: StoredAuthSession = {
        accessToken: result.accessToken,
        expiresAt: result.expiresAt,
        relayBaseUrl: sessionConfig.relayBaseUrl,
      };
      persistStoredAuthSession(nextAuthSession);
      setAuthSession(nextAuthSession);
      setViewerConnection(null);
      dispatch({ type: "connection.error", code: null, message: null });
    } catch (error) {
      if (error instanceof RelayHttpRequestError && error.status === 401) {
        clearStoredAuthSession();
        setAuthSession(null);
      }
      dispatch({
        type: "connection.error",
        code: error instanceof RelayHttpRequestError ? error.code : "login_failed",
        message: error instanceof Error ? error.message : "Login failed.",
      });
    } finally {
      setBusy("idle");
    }
  }

  function handleLogout(): void {
    clearStoredAuthSession();
    setAuthSession(null);
    setViewerConnection(null);
    dispatch({ type: "connection.error", code: null, message: null });
  }
}

function canUseMobileInput(
  isCompactViewport: boolean,
  canWrite: boolean,
  startScreen: boolean,
  unsupported: boolean,
): boolean {
  return isCompactViewport && canWrite && !startScreen && !unsupported;
}

function useIsCompactViewport() {
  const [compact, setCompact] = useState(() => window.matchMedia("(max-width: 820px)").matches);

  useEffect(() => {
    const media = window.matchMedia("(max-width: 820px)");
    const sync = () => setCompact(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);

  return compact;
}

function StatusPill({ text, tone }: { text: string; tone: "good" | "warn" | "muted" | "bad" }) {
  return <span className={`status-pill status-pill-${tone}`}>{text}</span>;
}

function StartSessionScreen({
  sessions,
  onStartNew,
  onResumeLast,
  onResumeSession,
}: {
  sessions: Array<{ id: string; name: string | null; preview: string; updatedAt: number; status: string }>;
  onStartNew: () => void;
  onResumeLast: () => void;
  onResumeSession: (threadId: string) => void;
}) {
  return (
    <section className="session-launchpad">
      <div className="session-launchpad-copy">
        <div className="session-launchpad-eyebrow">Secure Remote Session</div>
        <div className="session-launchpad-title">Launch a host-owned Codex terminal</div>
        <div className="session-launchpad-body">
          This browser controls a dedicated Codex session owned by the host. No Terminal accessibility permissions or tab hijacking are required.
        </div>
      </div>
      <div className="session-launchpad-actions">
        <button className="primary-button" onClick={onStartNew} type="button">
          Start new session
        </button>
        <button className="chrome-button" onClick={onResumeLast} type="button">
          Resume last
        </button>
      </div>
      {sessions.length ? (
        <div className="session-launchpad-list">
          {sessions.slice(0, 6).map((session) => (
            <button
              key={session.id}
              className="session-launchpad-row"
              onClick={() => onResumeSession(session.id)}
              type="button"
            >
              <span className="session-launchpad-row-title">{session.name || "Untitled Codex session"}</span>
              <span className="session-launchpad-row-meta">{session.preview}</span>
            </button>
          ))}
        </div>
      ) : null}
    </section>
  );
}

function ApprovalOverlay({
  approval,
  canWrite,
  onRespond,
}: {
  approval: ApprovalRequest;
  canWrite: boolean;
  onRespond: (decision: string) => void;
}) {
  return (
    <section className="approval-overlay">
      <div className="approval-copy">
        <div className="approval-title">{approval.title}</div>
        <div className="approval-body">{approval.summary}</div>
      </div>
      <div className="approval-actions">
        {resolveApprovalChoices(approval).map((decision) => (
          <button
            key={decision.value}
            className={decision.primary ? "primary-button" : "chrome-button"}
            disabled={!canWrite}
            onClick={() => onRespond(decision.value)}
            type="button"
          >
            {decision.label}
          </button>
        ))}
      </div>
    </section>
  );
}

function resolveSessionConfig(): SessionConfig {
  const params = new URLSearchParams(window.location.search);
  const sessionId = params.get("sessionId")?.trim() || "";
  const relayBaseUrl = resolveRelayBaseUrl(params);

  return {
    sessionId,
    relayBaseUrl,
  };
}

function resolveRelayBaseUrl(params: URLSearchParams): string {
  const queryRelay = params.get("relay")?.trim();
  if (queryRelay) {
    localStorage.setItem(RELAY_URL_KEY, queryRelay);
    return queryRelay;
  }

  const remembered = localStorage.getItem(RELAY_URL_KEY)?.trim();
  if (remembered) {
    return remembered;
  }

  return `${window.location.protocol}//${window.location.host}`;
}

function labelForConnection(status: ClientState["connectionStatus"]): string {
  switch (status) {
    case "connected":
      return "Connected";
    case "connecting":
      return "Connecting";
    case "reconnecting":
      return "Reconnecting";
    case "error":
      return "Error";
    case "disconnected":
      return "Offline";
    default:
      return "Idle";
  }
}

function toneForConnection(status: ClientState["connectionStatus"]): "good" | "warn" | "muted" | "bad" {
  switch (status) {
    case "connected":
      return "good";
    case "connecting":
    case "reconnecting":
      return "warn";
    case "error":
      return "bad";
    default:
      return "muted";
  }
}

function describeSession(state: ClientState): string {
  const parts = [state.sessionStatus === "running" ? "live terminal" : humanizeStatus(state.sessionStatus)];
  if (state.controllerClientId && !state.canWrite) {
    parts.push("another client controls input");
  }
  return parts.join("  •  ");
}

function describeOverlay(
  state: ClientState,
  sessionConfig: SessionConfig,
  accessToken: string,
  viewerConnection: ViewerConnection | null,
  busy: "idle" | "login" | "attach",
):
  | {
      kind: "login" | "connecting" | "error";
      tone: "neutral" | "error";
      title: string;
      body: string;
    }
  | null {
  if (!sessionConfig.sessionId) {
    return {
      kind: "error",
      tone: "error",
      title: "Session URL required",
      body: "Open the host-generated session URL to connect this browser to your live Codex session.",
    };
  }

  if (!accessToken) {
    return {
      kind: "login",
      tone: "neutral",
      title: "Sign in",
      body: "Authenticate to open your secure live Codex terminal.",
    };
  }

  if (state.connectionErrorCode === "unauthorized") {
    return {
      kind: "error",
      tone: "error",
      title: "Authorization failed",
      body: state.connectionError ?? "The relay rejected these credentials or session tokens.",
    };
  }

  if (!viewerConnection && state.connectionError) {
    return {
      kind: "error",
      tone: "error",
      title: "Connection issue",
      body: state.connectionError,
    };
  }

  if (!viewerConnection) {
    return {
      kind: "connecting",
      tone: "neutral",
      title: busy === "attach" ? "Restoring live terminal" : "Connecting live terminal",
      body: "Verifying ownership and restoring the shared local Codex terminal.",
    };
  }

  if (state.connectionError || state.lastError) {
    return {
      kind: "error",
      tone: "error",
      title: "Connection issue",
      body: state.connectionError ?? state.lastError ?? "The remote terminal is unavailable.",
    };
  }

  return null;
}

function readStoredAuthSession(relayBaseUrl: string): StoredAuthSession | null {
  sessionStorage.removeItem(LEGACY_ACCESS_TOKEN_KEY);

  const raw = localStorage.getItem(AUTH_SESSION_KEY);
  if (!raw) {
    return null;
  }

  try {
    const parsed = JSON.parse(raw) as Partial<StoredAuthSession>;
    if (!parsed.accessToken || !parsed.expiresAt || !parsed.relayBaseUrl) {
      clearStoredAuthSession();
      return null;
    }

    if (parsed.relayBaseUrl !== relayBaseUrl) {
      clearStoredAuthSession();
      return null;
    }

    if (Date.parse(parsed.expiresAt) <= Date.now()) {
      clearStoredAuthSession();
      return null;
    }

    return {
      accessToken: parsed.accessToken,
      expiresAt: parsed.expiresAt,
      relayBaseUrl: parsed.relayBaseUrl,
    };
  } catch {
    clearStoredAuthSession();
    return null;
  }
}

function persistStoredAuthSession(session: StoredAuthSession): void {
  localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify(session));
}

function clearStoredAuthSession(): void {
  localStorage.removeItem(AUTH_SESSION_KEY);
  sessionStorage.removeItem(LEGACY_ACCESS_TOKEN_KEY);
}

function resolveApprovalChoices(approval: ApprovalRequest) {
  const available = approval.availableDecisions?.filter(Boolean);
  if (available?.length) {
    return available.map((decision, index) => ({
      value: decision,
      label: humanizeDecision(decision),
      primary: index === 0,
    }));
  }

  return [
    { value: "approved", label: "Approve", primary: true },
    { value: "denied", label: "Reject", primary: false },
  ];
}

function humanizeDecision(value: string): string {
  return value.replace(/[_-]/g, " ");
}

function humanizeStatus(value: string | null): string {
  if (!value) {
    return "idle";
  }

  return value.replace(/[-_]/g, " ");
}
