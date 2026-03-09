import { randomBytes, randomUUID } from "node:crypto";
import type { WebSocket } from "ws";
import type { RemoteSessionInfo, SessionSnapshot } from "@codex-remote/shared";

export interface SessionRegistration {
  session: RemoteSessionInfo;
  hostToken: string;
  clientToken: string;
  relayWebSocketUrl: string;
}

export interface SessionRecord {
  session: RemoteSessionInfo;
  hostToken: string;
  clientToken: string;
  hostSocket: WebSocket | null;
  clients: Map<string, WebSocket>;
  lastSnapshot: SessionSnapshot | null;
  lastSeenAt: string;
}

interface CreateSessionInput {
  requestedSessionId?: string;
  title?: string;
  publicBaseUrl: string;
  clientBaseUrl: string;
  websocketBaseUrl: string;
  ttlMs: number;
}

export class SessionStore {
  private readonly sessions = new Map<string, SessionRecord>();
  private readonly hostTokenIndex = new Map<string, string>();
  private readonly clientTokenIndex = new Map<string, string>();

  createSession(input: CreateSessionInput): SessionRegistration {
    const now = new Date();
    const sessionId = input.requestedSessionId?.trim() || randomUUID();
    const createdAt = now.toISOString();
    const expiresAt = new Date(now.getTime() + input.ttlMs).toISOString();
    const title = input.title?.trim() || "Codex Remote session";
    const hostToken = createToken();
    const clientToken = createToken();

    const session: RemoteSessionInfo = {
      sessionId,
      title,
      createdAt,
      expiresAt,
      sessionUrl: buildSessionUrl(input.clientBaseUrl, sessionId, clientToken, input.publicBaseUrl),
    };

    const record: SessionRecord = {
      session,
      hostToken,
      clientToken,
      hostSocket: null,
      clients: new Map(),
      lastSnapshot: null,
      lastSeenAt: createdAt,
    };

    this.sessions.set(sessionId, record);
    this.hostTokenIndex.set(hostToken, sessionId);
    this.clientTokenIndex.set(clientToken, sessionId);

    return {
      session,
      hostToken,
      clientToken,
      relayWebSocketUrl: `${input.websocketBaseUrl}/ws`,
    };
  }

  getSessionById(sessionId: string): SessionRecord | null {
    return this.sessions.get(sessionId) ?? null;
  }

  getSessionByHostToken(token: string): SessionRecord | null {
    return this.getIndexed(this.hostTokenIndex, token);
  }

  getSessionByClientToken(token: string): SessionRecord | null {
    return this.getIndexed(this.clientTokenIndex, token);
  }

  touch(session: SessionRecord, ttlMs: number): void {
    const now = new Date();
    session.lastSeenAt = now.toISOString();
    session.session.expiresAt = new Date(now.getTime() + ttlMs).toISOString();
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
    return previous;
  }

  detachClient(session: SessionRecord, socket: WebSocket): string | null {
    for (const [clientId, candidate] of session.clients.entries()) {
      if (candidate === socket) {
        session.clients.delete(clientId);
        return clientId;
      }
    }

    return null;
  }

  setSnapshot(session: SessionRecord, snapshot: SessionSnapshot): void {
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
      if (Date.parse(session.session.expiresAt ?? now.toISOString()) > now.getTime()) {
        continue;
      }

      removed.push(session);
      this.hostTokenIndex.delete(session.hostToken);
      this.clientTokenIndex.delete(session.clientToken);
      this.sessions.delete(sessionId);
    }

    return removed;
  }

  private getIndexed(index: Map<string, string>, token: string): SessionRecord | null {
    const sessionId = index.get(token);
    if (!sessionId) return null;
    return this.sessions.get(sessionId) ?? null;
  }
}

function createToken(): string {
  return randomBytes(24).toString("hex");
}

function buildSessionUrl(
  clientBaseUrl: string,
  sessionId: string,
  clientToken: string,
  relayBaseUrl: string,
): string {
  const url = new URL(clientBaseUrl.endsWith("/") ? clientBaseUrl : `${clientBaseUrl}/`);
  url.searchParams.set("sessionId", sessionId);
  url.searchParams.set("token", clientToken);

  if (clientBaseUrl.replace(/\/$/, "") !== relayBaseUrl.replace(/\/$/, "")) {
    url.searchParams.set("relay", relayBaseUrl);
  }

  return url.toString();
}
