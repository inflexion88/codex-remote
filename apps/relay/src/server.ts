import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import {
  EVENT_TYPES,
  hostRegistrationRequestSchema,
  relayClientConnectMessageSchema,
  relayClientPublishMessageSchema,
  relayHostConnectMessageSchema,
  relayHostPublishMessageSchema,
  relaySystemErrorMessageSchema,
  type HostRegistrationResponse,
  type RelayStatusMessage,
  type ServerMessage,
} from "@codex-remote/shared";
import type { RelayConfig } from "./config.js";
import { SessionStore, type SessionRecord } from "./sessionStore.js";

type SocketRole = "host" | "client";
type PendingSocketRole = "pending";

interface AuthedSocket extends WebSocket {
  role?: SocketRole | PendingSocketRole;
  sessionId?: string;
  clientId?: string;
}

export function createRelayServer(config: RelayConfig) {
  const sessionStore = new SessionStore();
  const wss = new WebSocketServer({ noServer: true });

  const server = http.createServer((req, res) => {
    void handleHttpRequest(req, res).catch((error) => {
      const message = error instanceof Error ? error.message : "Unexpected relay error.";
      json(res, 400, {
        ok: false,
        message,
      });
    });
  });

  const sweepTimer = setInterval(() => {
    const removed = sessionStore.sweepExpired();
    for (const session of removed) {
      session.hostSocket?.close(1001, "Session expired");
      for (const client of session.clients.values()) {
        client.close(1001, "Session expired");
      }
    }
  }, 30_000);
  sweepTimer.unref();

  server.on("upgrade", (request, socket, head) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname !== "/ws") {
      socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
      socket.destroy();
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      const authedSocket = ws as AuthedSocket;
      authedSocket.role = "pending";
      wss.emit("connection", authedSocket, request);
    });
  });

  wss.on("connection", (socket: AuthedSocket) => {
    socket.on("message", (raw) => {
      try {
        handleSocketMessage(socket, raw.toString());
      } catch (error) {
        sendRelayError(socket, "invalid_message", error instanceof Error ? error.message : "Invalid message.");
      }
    });

    socket.on("close", () => {
      handleSocketClose(socket);
    });
  });

  async function handleHttpRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://localhost");

    if (req.method === "GET" && url.pathname === "/health") {
      json(res, 200, {
        ok: true,
        ts: new Date().toISOString(),
        ...sessionStore.getStats(),
      });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/sessions") {
      const body = hostRegistrationRequestSchema.parse(await parseJsonBody(req));
      const registration = sessionStore.createSession({
        requestedSessionId: body.sessionId,
        title: body.title,
        publicBaseUrl: config.publicBaseUrl,
        clientBaseUrl: config.clientBaseUrl,
        websocketBaseUrl: config.websocketBaseUrl,
        ttlMs: config.sessionTtlMs,
      });

      const response: HostRegistrationResponse = {
        session: registration.session,
        hostToken: registration.hostToken,
        clientToken: registration.clientToken,
        relayWebSocketUrl: registration.relayWebSocketUrl,
      };

      json(res, 200, response);
      return;
    }

    if (req.method === "GET" && url.pathname === "/") {
      text(
        res,
        200,
        ["codex-remote relay online", "GET /health", "POST /api/sessions", "WS  /ws"].join("\n"),
      );
      return;
    }

    json(res, 404, {
      ok: false,
      message: "Not found.",
    });
  }

  function handleSocketMessage(socket: AuthedSocket, raw: string): void {
    const json = JSON.parse(raw);

    if (socket.role === "pending") {
      if (json?.type === "relay.host.connect") {
        const message = relayHostConnectMessageSchema.parse(json);
        authenticateHost(socket, message.sessionId, message.hostToken);
        return;
      }

      if (json?.type === "relay.client.connect") {
        const message = relayClientConnectMessageSchema.parse(json);
        authenticateClient(socket, message.sessionId, message.joinToken, message.clientId);
        return;
      }

      sendRelayError(socket, "unauthorized", "First message must authenticate the socket.");
      socket.close(1008, "Authentication required");
      return;
    }

    const session = sessionStore.getSessionById(socket.sessionId ?? "");
    if (!session) {
      sendRelayError(socket, "unknown_session", "Session not found.");
      socket.close(1008, "Unknown session");
      return;
    }

    sessionStore.touch(session, config.sessionTtlMs);

    if (socket.role === "host") {
      if (json?.type === "system.ping") {
        sendPong(socket);
        return;
      }

      const message = relayHostPublishMessageSchema.parse(json);
      if (message.message.type === "session.snapshot") {
        sessionStore.setSnapshot(session, message.message.payload);
      }

      broadcastToClients(session, {
        type: "relay.client.server_message",
        message: message.message,
      });
      return;
    }

    if (json?.type === "system.ping") {
      sendPong(socket);
      return;
    }

    const message = relayClientPublishMessageSchema.parse(json);
    if (!session.hostSocket) {
      sendStatus(socket, session);
      sendSnapshot(socket, session);
      sendRelayError(socket, "host_offline", "Host is offline for this session.");
      return;
    }

    sendRaw(
      session.hostSocket,
      JSON.stringify({
        type: "relay.host.client_message",
        clientId: socket.clientId ?? "unknown",
        message: message.message,
      }),
    );
  }

  function authenticateHost(socket: AuthedSocket, sessionId: string, hostToken: string): void {
    const session = sessionStore.getSessionById(sessionId);
    if (!session || session.hostToken !== hostToken) {
      sendRelayError(socket, "unauthorized", "Invalid host token.");
      socket.close(1008, "Unauthorized");
      return;
    }

    const previousHost = sessionStore.attachHost(session, socket);
    previousHost?.close(4001, "Replaced by newer host connection");

    socket.role = "host";
    socket.sessionId = sessionId;

    sendRaw(
      socket,
      JSON.stringify({
        type: "relay.host.ready",
        payload: {
          session: session.session,
          connectedClients: session.clients.size,
          ts: new Date().toISOString(),
        },
      }),
    );

    sendPresenceToHost(session);
    broadcastStatus(session);
  }

  function authenticateClient(
    socket: AuthedSocket,
    sessionId: string,
    joinToken: string,
    clientId: string,
  ): void {
    const session = sessionStore.getSessionById(sessionId);
    if (!session || session.clientToken !== joinToken) {
      sendRelayError(socket, "unauthorized", "Invalid join token.");
      socket.close(1008, "Unauthorized");
      return;
    }

    const previousClient = sessionStore.attachClient(session, clientId, socket);
    previousClient?.close(4002, "Replaced by newer client connection");
    socket.role = "client";
    socket.sessionId = sessionId;
    socket.clientId = clientId;

    sendRaw(
      socket,
      JSON.stringify({
        type: "relay.client.ready",
        payload: {
          session: session.session,
          clientId,
          connectedClients: session.clients.size,
          ts: new Date().toISOString(),
        },
      }),
    );

    sendStatus(socket, session);
    sendSnapshot(socket, session);
    sendPresenceToHost(session, clientId);
    broadcastStatus(session);
  }

  function handleSocketClose(socket: AuthedSocket): void {
    const session = socket.sessionId ? sessionStore.getSessionById(socket.sessionId) : null;
    if (!session) return;

    if (socket.role === "host") {
      sessionStore.detachHost(session, socket);
      broadcastStatus(session);
      return;
    }

    if (socket.role === "client") {
      const clientId = sessionStore.detachClient(session, socket);
      sendPresenceToHost(session, clientId ?? socket.clientId);
      broadcastStatus(session);
    }
  }

  function sendPresenceToHost(session: SessionRecord, clientId?: string): void {
    if (!session.hostSocket) return;

    sendRaw(
      session.hostSocket,
      JSON.stringify({
        type: "relay.host.presence",
        payload: {
          sessionId: session.session.sessionId,
          connectedClients: session.clients.size,
          clientId,
          ts: new Date().toISOString(),
        },
      }),
    );
  }

  function broadcastToClients(
    session: SessionRecord,
    message: {
      type: "relay.client.server_message";
      message: ServerMessage;
    },
  ): void {
    const raw = JSON.stringify(message);
    for (const client of session.clients.values()) {
      sendRaw(client, raw);
    }
  }

  function sendStatus(socket: WebSocket, session: SessionRecord): void {
    const payload: RelayStatusMessage = {
      type: "relay.status",
      payload: {
        sessionId: session.session.sessionId,
        online: isSocketOpen(session.hostSocket),
        connectedClients: session.clients.size,
        ts: new Date().toISOString(),
      },
    };

    sendRaw(socket, JSON.stringify(payload));
  }

  function broadcastStatus(session: SessionRecord): void {
    if (session.hostSocket) {
      sendStatus(session.hostSocket, session);
    }

    for (const client of session.clients.values()) {
      sendStatus(client, session);
    }
  }

  function sendSnapshot(socket: WebSocket, session: SessionRecord): void {
    if (!session.lastSnapshot) return;

    sendRaw(
      socket,
      JSON.stringify({
        type: "relay.client.server_message",
        message: {
          type: "session.snapshot",
          eventType: EVENT_TYPES.SESSION_SNAPSHOT,
          payload: session.lastSnapshot,
        },
      }),
    );
  }

  function listen(): Promise<void> {
    return new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(config.port, config.host, () => {
        server.off("error", reject);
        resolve();
      });
    });
  }

  function close(): Promise<void> {
    clearInterval(sweepTimer);

    for (const client of wss.clients) {
      client.close(1001, "Relay shutting down");
    }

    wss.close();

    return new Promise((resolve, reject) => {
      server.close((error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });
  }

  return {
    server,
    wss,
    listen,
    close,
  };
}

async function parseJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];

  for await (const chunk of req) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }

  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};

  return JSON.parse(raw);
}

function json(res: ServerResponse, statusCode: number, body: unknown): void {
  const payload = JSON.stringify(body);

  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
  });

  res.end(payload);
}

function text(res: ServerResponse, statusCode: number, body: string): void {
  res.writeHead(statusCode, {
    "content-type": "text/plain; charset=utf-8",
    "content-length": Buffer.byteLength(body),
  });

  res.end(body);
}

function sendRaw(socket: WebSocket, raw: string): void {
  if (!isSocketOpen(socket)) return;
  socket.send(raw);
}

function isSocketOpen(socket: WebSocket | null | undefined): socket is WebSocket {
  return socket != null && socket.readyState === WebSocket.OPEN;
}

function sendPong(socket: WebSocket): void {
  sendRaw(
    socket,
    JSON.stringify({
      type: "system.pong",
      payload: {
        ts: new Date().toISOString(),
      },
    }),
  );
}

function sendRelayError(socket: WebSocket, code: string, message: string): void {
  const payload = relaySystemErrorMessageSchema.parse({
    type: "relay.system.error",
    payload: {
      code,
      message,
      ts: new Date().toISOString(),
    },
  });

  sendRaw(socket, JSON.stringify(payload));
}
