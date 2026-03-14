import { randomBytes, randomUUID } from "node:crypto";
import type { WebSocket } from "ws";
import type { AuthUser, RemoteSessionInfo, ServerMessage, ViewerRole } from "@codex-remote/shared";

export interface SessionRegistration {
  session: RemoteSessionInfo;
  hostToken: string;
  pairingCode: string;
  pairingCodeExpiresAt: string;
  relayWebSocketUrl: string;
}

export interface AuthSessionRecord {
  accessToken: string;
  user: AuthUser;
  deviceName?: string;
  expiresAt: string;
}

export interface ViewerGrant {
  token: string;
  userId: string;
  issuedAt: string;
  expiresAt: string;
}

export interface SessionRecord {
  session: RemoteSessionInfo;
  ownerUserId: string;
  hostToken: string;
  pairingCode: string;
  pairingCodeExpiresAt: string;
  hostSocket: WebSocket | null;
  clients: Map<string, WebSocket>;
  viewerTokens: Map<string, ViewerGrant>;
  controllerClientId: string | null;
  lastSnapshot: ServerMessage | null;
  lastSeenAt: string;
}

interface CreateSessionInput {
  ownerUserId: string;
  requestedSessionId?: string;
  title?: string;
  publicBaseUrl: string;
  clientBaseUrl: string;
  websocketBaseUrl: string;
  ttlMs: number;
  pairingCodeTtlMs: number;
}

export class SessionStore {
  private readonly sessions = new Map<string, SessionRecord>();
  private readonly hostTokenIndex = new Map<string, string>();
  private readonly viewerTokenIndex = new Map<string, string>();
  private readonly accessTokenIndex = new Map<string, AuthSessionRecord>();

  issueAccessToken(user: AuthUser, ttlMs: number, deviceName?: string): AuthSessionRecord {
    const issuedAt = new Date();
    const record: AuthSessionRecord = {
      accessToken: createToken(),
      user,
      deviceName,
      expiresAt: new Date(issuedAt.getTime() + ttlMs).toISOString(),
    };

    this.accessTokenIndex.set(record.accessToken, record);
    return record;
  }

  getAccessToken(token: string): AuthSessionRecord | null {
    const record = this.accessTokenIndex.get(token);
    if (!record) return null;

    if (Date.parse(record.expiresAt) <= Date.now()) {
      this.accessTokenIndex.delete(token);
      return null;
    }

    return record;
  }

  createSession(input: CreateSessionInput): SessionRegistration {
    const now = new Date();
    const sessionId = input.requestedSessionId?.trim() || randomUUID();
    const nowIso = now.toISOString();
    const pairingCodeExpiresAt = new Date(now.getTime() + input.pairingCodeTtlMs).toISOString();
    const title = input.title?.trim() || "CODEX";
    const existing = input.requestedSessionId ? this.sessions.get(sessionId) ?? null : null;

    if (existing) {
      if (existing.ownerUserId !== input.ownerUserId) {
        throw createSessionError(403, "forbidden", "User does not own this session.", {
          sessionId,
        });
      }

      this.hostTokenIndex.delete(existing.hostToken);
      existing.hostToken = createToken();
      existing.pairingCode = createPairingCode();
      existing.pairingCodeExpiresAt = pairingCodeExpiresAt;
      existing.session = {
        ...existing.session,
        title,
        expiresAt: null,
        sessionUrl: buildSessionUrl(input.clientBaseUrl, sessionId, existing.pairingCode, input.publicBaseUrl),
      };
      existing.lastSeenAt = nowIso;
      this.hostTokenIndex.set(existing.hostToken, sessionId);

      return {
        session: existing.session,
        hostToken: existing.hostToken,
        pairingCode: existing.pairingCode,
        pairingCodeExpiresAt: existing.pairingCodeExpiresAt,
        relayWebSocketUrl: `${input.websocketBaseUrl}/ws`,
      };
    }

    const createdAt = nowIso;
    const hostToken = createToken();
    const pairingCode = createPairingCode();

    const session: RemoteSessionInfo = {
      sessionId,
      title,
      createdAt,
      expiresAt: null,
      sessionUrl: buildSessionUrl(input.clientBaseUrl, sessionId, pairingCode, input.publicBaseUrl),
    };

    const record: SessionRecord = {
      session,
      ownerUserId: input.ownerUserId,
      hostToken,
      pairingCode,
      pairingCodeExpiresAt,
      hostSocket: null,
      clients: new Map(),
      viewerTokens: new Map(),
      controllerClientId: null,
      lastSnapshot: null,
      lastSeenAt: createdAt,
    };

    this.sessions.set(sessionId, record);
    this.hostTokenIndex.set(hostToken, sessionId);

    return {
      session,
      hostToken,
      pairingCode,
      pairingCodeExpiresAt,
      relayWebSocketUrl: `${input.websocketBaseUrl}/ws`,
    };
  }

  redeemPairingCode(
    session: SessionRecord,
    userId: string,
    viewerTokenTtlMs: number,
  ): { viewerToken: string; viewerRole: ViewerRole } {
    const now = new Date();
    if (Date.parse(session.pairingCodeExpiresAt) <= now.getTime()) {
      throw createSessionError(410, "pairing_code_expired", "Pairing code expired.", {
        sessionId: session.session.sessionId,
        pairingCodeExpiresAt: session.pairingCodeExpiresAt,
        sessionExpiresAt: session.session.expiresAt,
      });
    }

    return this.issueViewerGrant(session, userId, viewerTokenTtlMs, now);
  }

  attachOwner(
    session: SessionRecord,
    userId: string,
    viewerTokenTtlMs: number,
  ): { viewerToken: string; viewerRole: ViewerRole } {
    return this.issueViewerGrant(session, userId, viewerTokenTtlMs);
  }

  getSessionById(sessionId: string): SessionRecord | null {
    return this.sessions.get(sessionId) ?? null;
  }

  getSessionByHostToken(token: string): SessionRecord | null {
    return this.getIndexed(this.hostTokenIndex, token);
  }

  getSessionByViewerToken(token: string): SessionRecord | null {
    return this.getIndexed(this.viewerTokenIndex, token);
  }

  getViewerGrant(session: SessionRecord, token: string): ViewerGrant | null {
    const grant = session.viewerTokens.get(token) ?? null;
    if (!grant) return null;

    if (Date.parse(grant.expiresAt) <= Date.now()) {
      session.viewerTokens.delete(token);
      this.viewerTokenIndex.delete(token);
      return null;
    }

    return grant;
  }

  touch(session: SessionRecord, _ttlMs: number): void {
    const now = new Date();
    session.lastSeenAt = now.toISOString();
  }

  attachHost(session: SessionRecord, socket: WebSocket): WebSocket | null {
    const previous = session.hostSocket;
    session.hostSocket = socket;
    return previous;
  }

  detachHost(session: SessionRecord, socket: WebSocket): void {
    if (session.hostSocket === socket) {
      session.hostSocket = null;
    }
  }

  attachClient(session: SessionRecord, clientId: string, socket: WebSocket): WebSocket | null {
    const previous = session.clients.get(clientId) ?? null;
    session.clients.set(clientId, socket);
    if (!session.controllerClientId) {
      session.controllerClientId = clientId;
    }
    return previous;
  }

  detachClient(session: SessionRecord, socket: WebSocket): string | null {
    for (const [clientId, candidate] of session.clients.entries()) {
      if (candidate === socket) {
        session.clients.delete(clientId);
        if (session.controllerClientId === clientId) {
          session.controllerClientId = session.clients.keys().next().value ?? null;
        }
        return clientId;
      }
    }

    return null;
  }

  claimControl(session: SessionRecord, clientId: string): ViewerRole {
    session.controllerClientId = clientId;
    return "controller";
  }

  releaseControl(session: SessionRecord, clientId: string): void {
    if (session.controllerClientId !== clientId) {
      return;
    }

    session.controllerClientId = session.clients.keys().next().value ?? null;
    if (session.controllerClientId === clientId) {
      session.controllerClientId = null;
    }
  }

  getViewerRole(session: SessionRecord, clientId: string): ViewerRole {
    return session.controllerClientId === clientId ? "controller" : "viewer";
  }

  canWrite(session: SessionRecord, clientId: string): boolean {
    return session.controllerClientId === clientId;
  }

  setSnapshot(session: SessionRecord, snapshot: ServerMessage): void {
    session.lastSnapshot = snapshot;
  }

  getStats(): { sessions: number; onlineHosts: number; connectedClients: number } {
    let onlineHosts = 0;
    let connectedClients = 0;

    for (const session of this.sessions.values()) {
      if (session.hostSocket) {
        onlineHosts += 1;
      }
      connectedClients += session.clients.size;
    }

    return {
      sessions: this.sessions.size,
      onlineHosts,
      connectedClients,
    };
  }

  sweepExpired(now = new Date()): SessionRecord[] {
    const removed: SessionRecord[] = [];

    for (const [sessionId, session] of this.sessions.entries()) {
      for (const [token, grant] of session.viewerTokens.entries()) {
        if (Date.parse(grant.expiresAt) <= now.getTime()) {
          session.viewerTokens.delete(token);
          this.viewerTokenIndex.delete(token);
        }
      }
    }

    for (const [accessToken, record] of this.accessTokenIndex.entries()) {
      if (Date.parse(record.expiresAt) <= now.getTime()) {
        this.accessTokenIndex.delete(accessToken);
      }
    }

    return removed;
  }

  private getIndexed(index: Map<string, string>, token: string): SessionRecord | null {
    const sessionId = index.get(token);
    if (!sessionId) return null;
    return this.sessions.get(sessionId) ?? null;
  }

  private issueViewerGrant(
    session: SessionRecord,
    userId: string,
    viewerTokenTtlMs: number,
    now = new Date(),
  ): { viewerToken: string; viewerRole: ViewerRole } {
    const viewerToken = createToken();
    const grant: ViewerGrant = {
      token: viewerToken,
      userId,
      issuedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + viewerTokenTtlMs).toISOString(),
    };

    session.viewerTokens.set(viewerToken, grant);
    this.viewerTokenIndex.set(viewerToken, session.session.sessionId);

    return {
      viewerToken,
      viewerRole: session.controllerClientId ? "viewer" : "controller",
    };
  }
}

function createToken(): string {
  return randomBytes(24).toString("hex");
}

function createPairingCode(): string {
  return randomBytes(4).toString("hex").slice(0, 6).toUpperCase();
}

function createSessionError(
  statusCode: number,
  code: string,
  message: string,
  extra: Record<string, unknown> = {},
): Error & {
  statusCode: number;
  code: string;
} {
  const error = new Error(message) as Error & {
    statusCode: number;
    code: string;
    extra?: Record<string, unknown>;
  };
  error.statusCode = statusCode;
  error.code = code;
  error.extra = extra;
  return error;
}

function buildSessionUrl(
  clientBaseUrl: string,
  sessionId: string,
  pairingCode: string,
  relayBaseUrl: string,
): string {
  const url = new URL(clientBaseUrl.endsWith("/") ? clientBaseUrl : `${clientBaseUrl}/`);
  url.searchParams.set("sessionId", sessionId);
  url.searchParams.set("pair", pairingCode);

  if (clientBaseUrl.replace(/\/$/, "") !== relayBaseUrl.replace(/\/$/, "")) {
    url.searchParams.set("relay", relayBaseUrl);
  }

  return url.toString();
}
