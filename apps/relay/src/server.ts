import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import {
  EVENT_TYPES,
  authLoginRequestSchema,
  hostRegistrationRequestSchema,
  relayClientConnectMessageSchema,
  relayClientPublishMessageSchema,
  relayHostConnectMessageSchema,
  relayHostPublishMessageSchema,
  relaySystemErrorMessageSchema,
  viewerRedeemRequestSchema,
  type HostRegistrationResponse,
  type RelayControlMessage,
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
      const { statusCode, code, message, extra } = normalizeHttpError(error);
      json(res, statusCode, {
        ok: false,
        code,
        message,
        ...extra,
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

    if (req.method === "OPTIONS") {
      writeCors(res, req);
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method === "GET" && url.pathname === "/health") {
      json(res, 200, {
        ok: true,
        ts: new Date().toISOString(),
        ...sessionStore.getStats(),
      });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/auth/login") {
      const body = authLoginRequestSchema.parse(await parseJsonBody(req));
      if (body.email !== config.authEmail || body.password !== config.authPassword) {
        jsonError(res, 401, "invalid_credentials", "Invalid credentials.");
        return;
      }

      const authSession = sessionStore.issueAccessToken(
        {
          userId: "owner",
          email: config.authEmail,
        },
        config.accessTokenTtlMs,
        body.deviceName,
      );

      json(res, 200, {
        accessToken: authSession.accessToken,
        expiresAt: authSession.expiresAt,
        user: authSession.user,
      });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/sessions") {
      const authSession = requireAuth(req);
      const body = hostRegistrationRequestSchema.parse(await parseJsonBody(req));
      const registration = sessionStore.createSession({
        ownerUserId: authSession.user.userId,
        requestedSessionId: body.sessionId,
        title: body.title,
        publicBaseUrl: config.publicBaseUrl,
        clientBaseUrl: config.clientBaseUrl,
        websocketBaseUrl: config.websocketBaseUrl,
        ttlMs: config.sessionTtlMs,
        pairingCodeTtlMs: config.pairingCodeTtlMs,
      });

      const response: HostRegistrationResponse = {
        session: registration.session,
        hostToken: registration.hostToken,
        pairingCode: registration.pairingCode,
        pairingCodeExpiresAt: registration.pairingCodeExpiresAt,
        relayWebSocketUrl: registration.relayWebSocketUrl,
      };

      json(res, 200, response);
      return;
    }

    if (req.method === "POST" && url.pathname.startsWith("/api/sessions/") && url.pathname.endsWith("/redeem")) {
      const authSession = requireAuth(req);
      const sessionId = decodeURIComponent(url.pathname.split("/")[3] ?? "");
      const session = sessionStore.getSessionById(sessionId);
      if (!session) {
        jsonError(res, 404, "session_not_found", "Session not found.", {
          sessionId,
        });
        return;
      }

      if (session.ownerUserId !== authSession.user.userId) {
        jsonError(res, 403, "forbidden", "User does not own this session.", {
          sessionId,
        });
        return;
      }

      const body = viewerRedeemRequestSchema.parse(await parseJsonBody(req));
      if (body.pairingCode.trim().toUpperCase() !== session.pairingCode) {
        jsonError(res, 403, "invalid_pairing_code", "Invalid pairing code.", {
          sessionId,
          pairingCodeExpiresAt: session.pairingCodeExpiresAt,
          sessionExpiresAt: session.session.expiresAt,
        });
        return;
      }

      const { viewerToken, viewerRole } = sessionStore.redeemPairingCode(
        session,
        authSession.user.userId,
        config.viewerTokenTtlMs,
      );

      json(res, 200, {
        session: session.session,
        viewerToken,
        relayWebSocketUrl: `${config.websocketBaseUrl}/ws`,
        viewerRole,
      });
      return;
    }

    if (req.method === "POST" && url.pathname.startsWith("/api/sessions/") && url.pathname.endsWith("/attach")) {
      const authSession = requireAuth(req);
      const sessionId = decodeURIComponent(url.pathname.split("/")[3] ?? "");
      const session = sessionStore.getSessionById(sessionId);
      if (!session) {
        jsonError(res, 404, "session_not_found", "Session not found.", {
          sessionId,
        });
        return;
      }

      if (session.ownerUserId !== authSession.user.userId) {
        jsonError(res, 403, "forbidden", "User does not own this session.", {
          sessionId,
        });
        return;
      }

      const { viewerToken, viewerRole } = sessionStore.attachOwner(
        session,
        authSession.user.userId,
        config.viewerTokenTtlMs,
      );

      json(res, 200, {
        session: session.session,
        viewerToken,
        relayWebSocketUrl: `${config.websocketBaseUrl}/ws`,
        viewerRole,
      });
      return;
    }

    if (req.method === "GET" && url.pathname === "/") {
      text(
        res,
        200,
        [
          "codex-remote relay online",
          "POST /api/auth/login",
          "POST /api/sessions",
          "POST /api/sessions/:id/redeem",
          "POST /api/sessions/:id/attach",
          "GET  /health",
          "WS   /ws",
        ].join("\n"),
      );
      return;
    }

    json(res, 404, {
      ok: false,
      code: "not_found",
      message: "Not found.",
    });
  }

  function requireAuth(req: IncomingMessage) {
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith("Bearer ") ? authHeader.slice("Bearer ".length).trim() : "";
    const authSession = token ? sessionStore.getAccessToken(token) : null;

    if (!authSession) {
      const error = new Error("Unauthorized.") as Error & {
        statusCode?: number;
        code?: string;
      };
      error.statusCode = 401;
      error.code = "unauthorized";
      throw error;
    }

    return authSession;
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
        authenticateClient(socket, message.sessionId, message.viewerToken, message.clientId);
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
      if (message.message.type === "session.snapshot" || message.message.type === "workspace.snapshot") {
        sessionStore.setSnapshot(session, message.message);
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
    if (message.message.type === "session.claim_control") {
      sessionStore.claimControl(session, socket.clientId ?? "unknown");
      broadcastControl(session);
      return;
    }

    if (message.message.type === "session.release_control") {
      sessionStore.releaseControl(session, socket.clientId ?? "unknown");
      broadcastControl(session);
      return;
    }

    if (message.message.type === "workspace.refresh") {
      if (!session.hostSocket) {
        sendStatus(socket, session);
        sendSnapshot(socket, session);
        sendControl(socket, session, socket.clientId ?? "");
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
      return;
    }

    if (!sessionStore.canWrite(session, socket.clientId ?? "")) {
      sendControl(socket, session, socket.clientId ?? "");
      sendRelayError(socket, "control_required", "This client does not currently hold terminal control.");
      return;
    }

    if (!session.hostSocket) {
      sendStatus(socket, session);
      sendSnapshot(socket, session);
      sendControl(socket, session, socket.clientId ?? "");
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
    broadcastControl(session);
  }

  function authenticateClient(
    socket: AuthedSocket,
    sessionId: string,
    viewerToken: string,
    clientId: string,
  ): void {
    const session = sessionStore.getSessionById(sessionId);
    if (!session) {
      sendRelayError(socket, "unknown_session", "Unknown session.");
      socket.close(1008, "Unknown session");
      return;
    }

    const grant = sessionStore.getViewerGrant(session, viewerToken);
    if (!grant) {
      sendRelayError(socket, "unauthorized", "Invalid viewer token.");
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
          viewerRole: sessionStore.getViewerRole(session, clientId),
          canWrite: sessionStore.canWrite(session, clientId),
          ts: new Date().toISOString(),
        },
      }),
    );

    sendStatus(socket, session);
    sendSnapshot(socket, session);
    sendControl(socket, session, clientId);
    sendPresenceToHost(session, clientId);
    broadcastStatus(session);
    broadcastControl(session);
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
      broadcastControl(session);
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

  function sendControl(socket: WebSocket, session: SessionRecord, clientId: string): void {
    const payload: RelayControlMessage = {
      type: "relay.control",
      payload: {
        sessionId: session.session.sessionId,
        controllerClientId: session.controllerClientId,
        viewerRole: sessionStore.getViewerRole(session, clientId),
        canWrite: sessionStore.canWrite(session, clientId),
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

  function broadcastControl(session: SessionRecord): void {
    for (const [clientId, client] of session.clients.entries()) {
      sendControl(client, session, clientId);
    }
  }

  function sendSnapshot(socket: WebSocket, session: SessionRecord): void {
    if (!session.lastSnapshot) return;

    sendRaw(
      socket,
      JSON.stringify({
        type: "relay.client.server_message",
        message: session.lastSnapshot,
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

function normalizeHttpError(error: unknown): {
  statusCode: number;
  code: string;
  message: string;
  extra: Record<string, unknown>;
} {
  if (typeof error === "object" && error !== null) {
    const statusCode =
      "statusCode" in error && typeof (error as { statusCode?: unknown }).statusCode === "number"
        ? ((error as { statusCode: number }).statusCode ?? 400)
        : 400;
    const code =
      "code" in error && typeof (error as { code?: unknown }).code === "string"
        ? ((error as { code: string }).code ?? "bad_request")
        : "bad_request";
    const message =
      "message" in error && typeof (error as { message?: unknown }).message === "string"
        ? ((error as { message: string }).message ?? "Unexpected relay error.")
        : "Unexpected relay error.";
    const extra =
      "extra" in error && typeof (error as { extra?: unknown }).extra === "object" && (error as { extra?: unknown }).extra
        ? ((error as { extra: Record<string, unknown> }).extra ?? {})
        : {};

    return {
      statusCode,
      code,
      message,
      extra,
    };
  }

  return {
    statusCode: 400,
    code: "bad_request",
    message: "Unexpected relay error.",
    extra: {},
  };
}

function jsonError(
  res: ServerResponse,
  statusCode: number,
  code: string,
  message: string,
  extra: Record<string, unknown> = {},
): void {
  json(res, statusCode, {
    ok: false,
    code,
    message,
    ...extra,
  });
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
  writeCors(res);

  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
  });

  res.end(payload);
}

function text(res: ServerResponse, statusCode: number, body: string): void {
  writeCors(res);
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

function writeCors(res: ServerResponse, req?: IncomingMessage): void {
  const origin = req?.headers.origin;
  res.setHeader("access-control-allow-origin", origin || "*");
  res.setHeader("access-control-allow-methods", "GET,POST,OPTIONS");
  res.setHeader("access-control-allow-headers", "content-type,authorization");
  res.setHeader("access-control-allow-credentials", "true");
  res.setHeader("vary", "origin");
}
