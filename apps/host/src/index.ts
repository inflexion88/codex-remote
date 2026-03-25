import {
  EVENT_TYPES,
  type ApprovalRequest,
  type ApprovalResolution,
  type ClientMessage,
  type HostRegistrationResponse,
  type LogEntry,
  type ServerMessage,
  type SessionSnapshot,
  type SessionSummary,
  type WorkspaceSnapshot,
} from "@codex-remote/shared";
import { type HostConfig, loadConfig } from "./config.js";
import { AppServerHostSession } from "./appServer/appServerHostSession.js";
import { CodexAppServerAdapter } from "./adapters/codexAppServerAdapter.js";
import { CodexCliAdapter } from "./adapters/codexCliAdapter.js";
import { FakeAgentAdapter } from "./adapters/fakeAgentAdapter.js";
import { LocalSessionCatalog } from "./catalog/sessionCatalog.js";
import { LiveSessionBridge } from "./live/liveSessionBridge.js";
import { loginRelayOwner, registerRemoteSession } from "./relay/relayApi.js";
import { RelayHostConnection } from "./relay/relayHostConnection.js";
import { SessionManager } from "./session/sessionManager.js";
import { AuditStore } from "./storage/auditStore.js";

async function main(): Promise<void> {
  const command = process.argv[2]?.trim();
  const commandArg = process.argv[3]?.trim();
  if (command === "share-current") {
    runShareCurrentCommand(commandArg);
    return;
  }

  if (command === "sessions") {
    runListSessionsCommand();
    return;
  }

  if (command === "start") {
    process.env.HOST_SESSION_MODE = "launch-new";
    if (commandArg) {
      process.env.CODEX_CWD = commandArg;
    }
  }

  if (command === "resume-last") {
    process.env.HOST_SESSION_MODE = "launch-new";
    process.env.CODEX_RESUME_LAST = "true";
    if (commandArg) {
      process.env.CODEX_CWD = commandArg;
    }
  }

  const config = loadConfig();
  if (!config.ownerEmail || !config.ownerPassword) {
    throw new Error("Relay auth is not configured. Set RELAY_AUTH_EMAIL and RELAY_AUTH_PASSWORD.");
  }

  const ownerSession = await loginRelayOwner(config.relayHttpUrl, {
    email: config.ownerEmail,
    password: config.ownerPassword,
    deviceName: "codex-remote-host",
  });

  const registration = await registerRemoteSession(config.relayHttpUrl, ownerSession.accessToken, {
    sessionId: config.requestedSessionId,
    title: config.sessionTitle,
  });

  if (config.adapterMode === "codex-live") {
    await runLiveSessionHost(config, registration);
    return;
  }

  if (config.adapterMode === "codex-app-server") {
    await runAppServerHost(config, registration);
    return;
  }

  const catalog = new LocalSessionCatalog();

  const auditStore = new AuditStore(config.auditLogPath);

  const adapter =
    config.adapterMode === "fake"
      ? new FakeAgentAdapter()
      : new CodexCliAdapter({
          codexCommand: config.codexCommand,
          codexArgs: config.codexArgs,
          tmuxCommand: config.tmuxCommand,
          cwd: config.codexCwd,
          resumeMode: config.codexResumeMode,
          resumeId: config.codexResumeId,
          openLocalClient: config.tmuxOpenLocalClient,
        });

  const sessionManager = new SessionManager({
    adapter,
    maxLogEntries: config.maxLogEntries,
    maxTerminalChars: config.maxTerminalChars,
    terminalMode: "pty",
    initialTerminalSize: {
      cols: config.terminalCols,
      rows: config.terminalRows,
    },
    auditStore,
  });
  sessionManager.init();

  const relayConnection = new RelayHostConnection({
    relayWebSocketUrl: registration.relayWebSocketUrl,
    sessionId: registration.session.sessionId,
    hostToken: registration.hostToken,
    onClientMessage: async (message, clientId) => {
      await handleClientMessage(
        message,
        clientId,
        sessionManager,
        relayConnection,
        registration.session.sessionId,
        registration.session.title,
        catalog,
      );
    },
    onPresence: (connectedClients) => {
      const summary = sessionManager.getSummary();
      if (!summary) {
        publishCatalog(relayConnection, registration.session.sessionId, registration.session.title, catalog);
        return;
      }

      sessionManager.setConnectedClients(connectedClients);
      publishSnapshot(relayConnection, sessionManager);
    },
    onReady: () => {
      if (sessionManager.getSummary()) {
        publishSnapshot(relayConnection, sessionManager);
        return;
      }

      publishCatalog(relayConnection, registration.session.sessionId, registration.session.title, catalog);
    },
    onError: (error) => {
      process.stderr.write(`[relay] ${error.message}\n`);
    },
  });

  subscribeToSessionEvents(sessionManager, relayConnection);
  await relayConnection.connect();
  if (config.sessionMode === "launch-new") {
    await sessionManager.startSession(registration.session.sessionId, config.initialTask);
  } else {
    publishCatalog(relayConnection, registration.session.sessionId, registration.session.title, catalog);
  }

  process.stdout.write(
    [
      `[host] codex-remote session ready`,
      `[host] adapter=${config.adapterMode}`,
      `[host] mode=${config.sessionMode}`,
      `[host] cwd=${config.codexCwd ?? process.cwd()}`,
      `[host] relay=${config.relayHttpUrl}`,
      `[host] session=${registration.session.sessionId}`,
      `[host] title=${registration.session.title}`,
      `[host] pair_url=${registration.session.sessionUrl}`,
      `[host] pair_code=${registration.pairingCode}`,
      `[host] pair_expires_at=${registration.pairingCodeExpiresAt}`,
      `[host] audit=${config.auditLogPath}`,
    ].join("\n") + "\n",
  );

  const shutdown = async (signal: string) => {
    process.stdout.write(`[shutdown] received ${signal}\n`);

    try {
      const summary = sessionManager.getSummary();
      if (summary && (summary.status === "running" || summary.status === "waiting_for_approval")) {
        await sessionManager.stopSession();
      }
    } catch (error) {
      process.stderr.write(
        `[shutdown] stop error: ${error instanceof Error ? error.message : String(error)}\n`,
      );
    }

    try {
      relayConnection.close();
      sessionManager.destroy();
    } catch (error) {
      process.stderr.write(
        `[shutdown] close error: ${error instanceof Error ? error.message : String(error)}\n`,
      );
    } finally {
      process.exit(0);
    }
  };

  process.on("SIGINT", () => {
    void shutdown("SIGINT");
  });

  process.on("SIGTERM", () => {
    void shutdown("SIGTERM");
  });

  process.on("uncaughtException", (error) => {
    process.stderr.write(`[fatal] uncaughtException: ${error.stack ?? error.message}\n`);
  });

  process.on("unhandledRejection", (reason) => {
    process.stderr.write(`[fatal] unhandledRejection: ${String(reason)}\n`);
  });
}

async function runAppServerHost(config: HostConfig, registration: HostRegistrationResponse): Promise<void> {
  const appSession = new AppServerHostSession({
    sessionId: registration.session.sessionId,
    sessionTitle: registration.session.title,
    codexCommand: config.codexCommand,
    cwd: config.codexCwd,
    initialTask: config.initialTask,
    onMessage: (message) => {
      relayConnection.publish(message);
    },
    onError: (error) => {
      process.stderr.write(`[app-server] ${error.message}\n`);
      try {
        relayConnection.publish({
          type: "session.error",
          eventType: EVENT_TYPES.SESSION_FAILED,
          payload: {
            sessionId: registration.session.sessionId,
            message: error.message,
            ts: new Date().toISOString(),
          },
        });
      } catch {}
    },
  });

  const relayConnection = new RelayHostConnection({
    relayWebSocketUrl: registration.relayWebSocketUrl,
    sessionId: registration.session.sessionId,
    hostToken: registration.hostToken,
    onClientMessage: async (message) => {
      await appSession.handleClientMessage(message);
    },
    onPresence: () => {
      void appSession.handleClientMessage({
        type: "workspace.refresh",
        sessionId: registration.session.sessionId,
        clientId: "relay",
      });
    },
    onReady: () => {
      void appSession.handleClientMessage({
        type: "workspace.refresh",
        sessionId: registration.session.sessionId,
        clientId: "relay",
      });
    },
    onError: (error) => {
      process.stderr.write(`[relay] ${error.message}\n`);
    },
  });

  await relayConnection.connect();
  await appSession.start();

  process.stdout.write(
    [
      `[host] codex-remote session ready`,
      `[host] adapter=${config.adapterMode}`,
      `[host] mode=app-server-shell`,
      `[host] relay=${config.relayHttpUrl}`,
      `[host] session=${registration.session.sessionId}`,
      `[host] title=${registration.session.title}`,
      `[host] pair_url=${registration.session.sessionUrl}`,
      `[host] pair_code=${registration.pairingCode}`,
      `[host] pair_expires_at=${registration.pairingCodeExpiresAt}`,
      `[host] audit=${config.auditLogPath}`,
    ].join("\n") + "\n",
  );

  const shutdown = async (signal: string) => {
    process.stdout.write(`[shutdown] received ${signal}\n`);

    try {
      await appSession.close();
    } catch (error) {
      process.stderr.write(`[shutdown] app-server close error: ${String(error)}\n`);
    }

    try {
      relayConnection.close();
    } catch (error) {
      process.stderr.write(`[shutdown] relay close error: ${String(error)}\n`);
    } finally {
      process.exit(0);
    }
  };

  process.on("SIGINT", () => {
    void shutdown("SIGINT");
  });

  process.on("SIGTERM", () => {
    void shutdown("SIGTERM");
  });

  process.on("uncaughtException", (error) => {
    process.stderr.write(`[fatal] uncaughtException: ${error.stack ?? error.message}\n`);
  });

  process.on("unhandledRejection", (reason) => {
    process.stderr.write(`[fatal] unhandledRejection: ${String(reason)}\n`);
  });
}

async function runLiveSessionHost(config: HostConfig, registration: HostRegistrationResponse): Promise<void> {
  const catalog = new LocalSessionCatalog();

  let relayConnection: RelayHostConnection;
  const liveSession = new LiveSessionBridge({
    sessionId: registration.session.sessionId,
    sessionTitle: registration.session.title,
    catalog,
    onMessage: (message) => {
      relayConnection.publish(message);
    },
    onError: (error) => {
      process.stderr.write(`[live-session] ${error.message}\n`);
      try {
        relayConnection.publish({
          type: "session.error",
          eventType: EVENT_TYPES.SESSION_FAILED,
          payload: {
            sessionId: registration.session.sessionId,
            message: error.message,
            ts: new Date().toISOString(),
          },
        });
      } catch {}
    },
  });

  relayConnection = new RelayHostConnection({
    relayWebSocketUrl: registration.relayWebSocketUrl,
    sessionId: registration.session.sessionId,
    hostToken: registration.hostToken,
    onClientMessage: async (message) => {
      await liveSession.handleClientMessage(message);
    },
    onPresence: (connectedClients) => {
      liveSession.setConnectedClients(connectedClients);
      void liveSession.handleClientMessage({
        type: "session.attach",
        sessionId: registration.session.sessionId,
        clientId: "relay",
      });
    },
    onReady: () => {
      liveSession.setConnectedClients(0);
      void liveSession.handleClientMessage({
        type: "session.attach",
        sessionId: registration.session.sessionId,
        clientId: "relay",
      });
    },
    onError: (error) => {
      process.stderr.write(`[relay] ${error.message}\n`);
    },
  });

  await relayConnection.connect();
  await liveSession.start();

  process.stdout.write(
    [
      `[host] codex-remote session ready`,
      `[host] adapter=${config.adapterMode}`,
      `[host] mode=live-shared-session`,
      `[host] relay=${config.relayHttpUrl}`,
      `[host] session=${registration.session.sessionId}`,
      `[host] title=${registration.session.title}`,
      `[host] pair_url=${registration.session.sessionUrl}`,
      `[host] pair_code=${registration.pairingCode}`,
      `[host] pair_expires_at=${registration.pairingCodeExpiresAt}`,
      `[host] audit=${config.auditLogPath}`,
    ].join("\n") + "\n",
  );

  const shutdown = async (signal: string) => {
    process.stdout.write(`[shutdown] received ${signal}\n`);

    try {
      await liveSession.close();
    } catch (error) {
      process.stderr.write(`[shutdown] live-session close error: ${String(error)}\n`);
    }

    try {
      relayConnection.close();
    } catch (error) {
      process.stderr.write(`[shutdown] relay close error: ${String(error)}\n`);
    } finally {
      process.exit(0);
    }
  };

  process.on("SIGINT", () => {
    void shutdown("SIGINT");
  });

  process.on("SIGTERM", () => {
    void shutdown("SIGTERM");
  });

  process.on("uncaughtException", (error) => {
    process.stderr.write(`[fatal] uncaughtException: ${error.stack ?? error.message}\n`);
  });

  process.on("unhandledRejection", (reason) => {
    process.stderr.write(`[fatal] unhandledRejection: ${String(reason)}\n`);
  });
}

function runShareCurrentCommand(explicitSessionId?: string): void {
  const catalog = new LocalSessionCatalog();
  const result = catalog.shareCurrent(explicitSessionId);
  const shared = catalog.getSharedCurrent();
  process.stdout.write(
    [
      `[share-current] shared_session=${result.sessionId}`,
      `[share-current] source=${result.source}`,
      `[share-current] tty=${shared?.tty ?? "unknown"}`,
      `[share-current] session_log=${shared?.sessionLogPath ?? "unknown"}`,
      `[share-current] next_step=refresh the browser remote feed`,
    ].join("\n") + "\n",
  );
}

function runListSessionsCommand(): void {
  const catalog = new LocalSessionCatalog();
  const sessions = catalog.listRecentSessions();

  if (!sessions.length) {
    process.stdout.write("[sessions] no local Codex sessions found\n");
    return;
  }

  for (const session of sessions) {
    process.stdout.write(
      `${session.id}\t${session.status}\t${session.name ?? "Untitled Codex session"}\n`,
    );
  }
}

function subscribeToSessionEvents(
  sessionManager: SessionManager,
  relayConnection: RelayHostConnection,
): void {
  const publishState = (summary: SessionSummary) => {
    publishServerMessage(relayConnection, {
      type: "session.state",
      eventType: EVENT_TYPES.SESSION_STATE_CHANGED,
      payload: {
        sessionId: summary.id,
        status: summary.status,
        updatedAt: summary.updatedAt,
        currentTask: summary.currentTask,
        connectedClients: summary.connectedClients,
      },
    });
  };

  sessionManager.onEvent(EVENT_TYPES.SESSION_STARTED, (event) => {
    publishState(event.payload as SessionSummary);
    publishSnapshot(relayConnection, sessionManager);
  });

  sessionManager.onEvent(EVENT_TYPES.SESSION_STATE_CHANGED, (event) => {
    publishState(event.payload as SessionSummary);
  });

  sessionManager.onEvent(EVENT_TYPES.OUTPUT, (event) => {
    const payload = event.payload as {
      sessionId: string;
      entry: LogEntry;
    };

    publishServerMessage(relayConnection, {
      type: "session.output",
      eventType: event.type,
      payload,
    });
  });

  sessionManager.onEvent(EVENT_TYPES.TERMINAL_OUTPUT, (event) => {
    const payload = event.payload as {
      sessionId: string;
      data: string;
      ts: string;
    };

    publishServerMessage(relayConnection, {
      type: "terminal.output",
      eventType: event.type,
      payload,
    });
  });

  sessionManager.onEvent(EVENT_TYPES.APPROVAL_REQUESTED, (event) => {
    const payload = event.payload as {
      sessionId: string;
      approval: ApprovalRequest;
    };

    publishServerMessage(relayConnection, {
      type: "approval.request",
      eventType: event.type,
      payload,
    });
    publishSnapshot(relayConnection, sessionManager);
  });

  sessionManager.onEvent(EVENT_TYPES.APPROVAL_RESOLVED, (event) => {
    const payload = event.payload as {
      sessionId: string;
      resolution: ApprovalResolution;
    };

    publishServerMessage(relayConnection, {
      type: "approval.resolved",
      eventType: event.type,
      payload,
    });
    publishSnapshot(relayConnection, sessionManager);
  });

  sessionManager.onEvent(EVENT_TYPES.SESSION_SNAPSHOT, (event) => {
    const payload = event.payload as SessionSnapshot;

    publishServerMessage(relayConnection, {
      type: "session.snapshot",
      eventType: event.type,
      payload,
    });
  });

  sessionManager.onEvent(EVENT_TYPES.SESSION_FAILED, (event) => {
    const payload = event.payload as {
      sessionId: string;
      message: string;
      code?: string;
      details?: unknown;
      ts: string;
    };

    publishServerMessage(relayConnection, {
      type: "session.error",
      eventType: event.type,
      payload,
    });

    const summary = sessionManager.getSummary();
    if (summary) {
      publishState(summary);
      publishSnapshot(relayConnection, sessionManager);
    }
  });

  sessionManager.onEvent(EVENT_TYPES.SESSION_COMPLETED, (event) => {
    publishState(event.payload as SessionSummary);
    publishSnapshot(relayConnection, sessionManager);
  });

  sessionManager.onEvent(EVENT_TYPES.SESSION_STOPPED, (event) => {
    publishState(event.payload as SessionSummary);
    publishSnapshot(relayConnection, sessionManager);
  });
}

async function handleClientMessage(
  message: ClientMessage,
  clientId: string,
  sessionManager: SessionManager,
  relayConnection: RelayHostConnection,
  remoteSessionId: string,
  remoteSessionTitle: string,
  catalog: LocalSessionCatalog,
): Promise<void> {
  try {
    switch (message.type) {
      case "session.attach":
      case "workspace.refresh":
        if (sessionManager.getSummary()) {
          publishSnapshot(relayConnection, sessionManager);
        } else {
          publishCatalog(relayConnection, remoteSessionId, remoteSessionTitle, catalog);
        }
        break;

      case "session.claim_control":
      case "session.release_control":
        break;

      case "thread.open":
        await launchSelectedSession(sessionManager, remoteSessionId, undefined, {
          resumeSessionId: message.threadId,
        });
        break;

      case "thread.new":
        await launchSelectedSession(sessionManager, remoteSessionId, message.input?.trim() || undefined);
        break;

      case "instruction.send":
        await sessionManager.sendInstruction(message.instruction);
        break;

      case "terminal.input":
        await sessionManager.sendTerminalInput(message.data);
        break;

      case "terminal.resize":
        await sessionManager.resizeTerminal(message.size);
        break;

      case "approval.approve":
        await sessionManager.approve(message.approvalId, clientId);
        break;

      case "approval.reject":
        await sessionManager.reject(message.approvalId, clientId, message.reason);
        break;

      case "session.stop":
        if (sessionManager.getSummary()) {
          await sessionManager.stopSession();
          sessionManager.reset();
        }
        publishCatalog(relayConnection, remoteSessionId, remoteSessionTitle, catalog);
        break;

      case "session.resume":
        await launchSelectedSession(sessionManager, remoteSessionId, undefined, {
          resumeSessionId: catalog.getSharedCurrentSessionId() ?? undefined,
          resumeLast: catalog.getSharedCurrentSessionId() ? false : true,
        });
        break;

      case "system.ping":
        publishServerMessage(relayConnection, {
          type: "system.pong",
          payload: {
            ts: new Date().toISOString(),
          },
        });
        return;
    }

    publishServerMessage(relayConnection, {
      type: "system.ack",
      payload: {
        requestType: message.type,
        ok: true,
        ts: new Date().toISOString(),
      },
    });
  } catch (error) {
    const summary = sessionManager.getSummary();

    publishServerMessage(relayConnection, {
      type: "system.ack",
      payload: {
        requestType: message.type,
        ok: false,
        ts: new Date().toISOString(),
      },
    });

    publishServerMessage(relayConnection, {
      type: "session.error",
      eventType: EVENT_TYPES.ERROR,
      payload: {
        sessionId: summary?.id ?? ("sessionId" in message ? message.sessionId : "unknown"),
        message: error instanceof Error ? error.message : "Client message failed.",
        ts: new Date().toISOString(),
      },
    });
  }
}

function publishSnapshot(relayConnection: RelayHostConnection, sessionManager: SessionManager): void {
  const snapshot = sessionManager.getSnapshot();
  if (!snapshot) return;

  publishServerMessage(relayConnection, {
    type: "session.snapshot",
    eventType: EVENT_TYPES.SESSION_SNAPSHOT,
    payload: snapshot,
  });
}

function publishCatalog(
  relayConnection: RelayHostConnection,
  remoteSessionId: string,
  remoteSessionTitle: string,
  catalog: LocalSessionCatalog,
): void {
  const snapshot = catalog.loadWorkspaceSnapshot(remoteSessionId, remoteSessionTitle);
  publishServerMessage(relayConnection, {
    type: "workspace.snapshot",
    eventType: EVENT_TYPES.WORKSPACE_SNAPSHOT,
    payload: snapshot,
  });
}

async function launchSelectedSession(
  sessionManager: SessionManager,
  remoteSessionId: string,
  task?: string,
  options: {
    resumeSessionId?: string;
    resumeLast?: boolean;
  } = {},
): Promise<void> {
  const summary = sessionManager.getSummary();
  if (summary && ["starting", "running", "waiting_for_approval", "stopping"].includes(summary.status)) {
    await sessionManager.stopSession();
    sessionManager.reset();
  } else if (summary) {
    sessionManager.reset();
  }

  await sessionManager.startSession(remoteSessionId, task, options);
}

function publishServerMessage(relayConnection: RelayHostConnection, message: ServerMessage): void {
  try {
    relayConnection.publish(message);
  } catch (error) {
    process.stderr.write(
      `[relay] publish error: ${error instanceof Error ? error.message : String(error)}\n`,
    );
  }
}

void main().catch((error) => {
  process.stderr.write(`[fatal] startup failed: ${error.stack ?? error.message}\n`);
  process.exit(1);
});
