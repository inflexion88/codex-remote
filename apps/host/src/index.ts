import {
  EVENT_TYPES,
  type ApprovalRequest,
  type ApprovalResolution,
  type ClientMessage,
  type LogEntry,
  type ServerMessage,
  type SessionSnapshot,
  type SessionSummary,
} from "@codex-remote/shared";
import { loadConfig } from "./config.js";
import { CodexAppServerAdapter } from "./adapters/codexAppServerAdapter.js";
import { CodexCliAdapter } from "./adapters/codexCliAdapter.js";
import { FakeAgentAdapter } from "./adapters/fakeAgentAdapter.js";
import { registerRemoteSession } from "./relay/relayApi.js";
import { RelayHostConnection } from "./relay/relayHostConnection.js";
import { SessionManager } from "./session/sessionManager.js";
import { AuditStore } from "./storage/auditStore.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const auditStore = new AuditStore(config.auditLogPath);

  const adapter =
    config.adapterMode === "fake"
      ? new FakeAgentAdapter()
      : config.adapterMode === "codex-app-server"
        ? new CodexAppServerAdapter({
            codexCommand: config.codexCommand,
            cwd: config.codexCwd,
          })
        : new CodexCliAdapter({
            codexCommand: config.codexCommand,
            codexArgs: config.codexArgs,
            cwd: config.codexCwd,
          });

  const sessionManager = new SessionManager({
    adapter,
    maxLogEntries: config.maxLogEntries,
    auditStore,
  });
  sessionManager.init();

  const registration = await registerRemoteSession(config.relayHttpUrl, {
    sessionId: config.requestedSessionId,
    title: config.sessionTitle,
  });

  const relayConnection = new RelayHostConnection({
    relayWebSocketUrl: registration.relayWebSocketUrl,
    sessionId: registration.session.sessionId,
    hostToken: registration.hostToken,
    onClientMessage: async (message, clientId) => {
      await handleClientMessage(message, clientId, sessionManager, relayConnection);
    },
    onPresence: (connectedClients) => {
      const summary = sessionManager.getSummary();
      if (!summary) return;

      sessionManager.setConnectedClients(connectedClients);
      publishSnapshot(relayConnection, sessionManager);
    },
    onReady: () => {
      publishSnapshot(relayConnection, sessionManager);
    },
    onError: (error) => {
      process.stderr.write(`[relay] ${error.message}\n`);
    },
  });

  subscribeToSessionEvents(sessionManager, relayConnection);
  await relayConnection.connect();
  await sessionManager.startSession(registration.session.sessionId, config.initialTask);

  process.stdout.write(
    [
      `[host] codex-remote session ready`,
      `[host] adapter=${config.adapterMode}`,
      `[host] relay=${config.relayHttpUrl}`,
      `[host] session=${registration.session.sessionId}`,
      `[host] title=${registration.session.title}`,
      `[host] url=${registration.session.sessionUrl}`,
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
    publishSnapshot(relayConnection, sessionManager);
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
): Promise<void> {
  try {
    switch (message.type) {
      case "session.attach":
        publishSnapshot(relayConnection, sessionManager);
        break;

      case "instruction.send":
        await sessionManager.sendInstruction(message.instruction);
        break;

      case "approval.approve":
        await sessionManager.approve(message.approvalId, clientId);
        break;

      case "approval.reject":
        await sessionManager.reject(message.approvalId, clientId, message.reason);
        break;

      case "session.stop":
        await sessionManager.stopSession();
        break;

      case "session.resume":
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
