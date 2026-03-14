import test from "node:test";
import assert from "node:assert/strict";
import { SessionStore } from "../dist/sessionStore.js";

test("createSession builds client URLs with relay override when needed", () => {
  const store = new SessionStore();
  const registration = store.createSession({
    ownerUserId: "owner",
    title: "Demo",
    publicBaseUrl: "http://127.0.0.1:8788",
    clientBaseUrl: "http://localhost:4173",
    websocketBaseUrl: "ws://127.0.0.1:8788",
    ttlMs: 60_000,
    pairingCodeTtlMs: 60_000,
  });

  const sessionUrl = new URL(registration.session.sessionUrl);
  assert.equal(sessionUrl.origin, "http://localhost:4173");
  assert.equal(sessionUrl.searchParams.get("sessionId"), registration.session.sessionId);
  assert.equal(sessionUrl.searchParams.get("pair"), registration.pairingCode);
  assert.equal(sessionUrl.searchParams.get("relay"), "http://127.0.0.1:8788");
});

test("tracks host and client presence without losing the latest snapshot", () => {
  const store = new SessionStore();
  const registration = store.createSession({
    ownerUserId: "owner",
    title: "Presence",
    publicBaseUrl: "http://127.0.0.1:8788",
    clientBaseUrl: "http://127.0.0.1:8788",
    websocketBaseUrl: "ws://127.0.0.1:8788",
    ttlMs: 60_000,
    pairingCodeTtlMs: 60_000,
  });

  const session = store.getSessionById(registration.session.sessionId);
  assert.ok(session);

  const firstHost = {};
  const secondHost = {};
  const firstClient = {};
  const replacementClient = {};
  const secondClient = {};

  assert.equal(store.attachHost(session, firstHost), null);
  assert.equal(store.attachHost(session, secondHost), firstHost);
  assert.equal(store.attachClient(session, "client-a", firstClient), null);
  assert.equal(store.attachClient(session, "client-a", replacementClient), firstClient);
  assert.equal(store.attachClient(session, "client-b", secondClient), null);

  store.setSnapshot(session, {
    session: {
      id: registration.session.sessionId,
      status: "running",
      createdAt: "2026-03-09T12:00:00.000Z",
      updatedAt: "2026-03-09T12:00:00.000Z",
      currentTask: "Wait for approval",
      connectedClients: 2,
    },
    logs: [],
    terminal: {
      mode: "pty",
      cols: 96,
      rows: 28,
      scrollback: "codex>\r\n",
      maxScrollbackChars: 120000,
    },
    pendingApproval: null,
  });

  assert.deepEqual(store.getStats(), {
    sessions: 1,
    onlineHosts: 1,
    connectedClients: 2,
  });
  assert.equal(session.lastSnapshot?.session.status, "running");
  assert.equal(store.detachClient(session, replacementClient), "client-a");

  store.detachHost(session, secondHost);

  assert.deepEqual(store.getStats(), {
    sessions: 1,
    onlineHosts: 0,
    connectedClients: 1,
  });
  assert.equal(session.controllerClientId, "client-b");
});

test("sweepExpired prunes stale auth grants without deleting the session", () => {
  const store = new SessionStore();
  const auth = store.issueAccessToken(
    {
      userId: "owner",
      email: "owner@localhost",
    },
    10,
    "phone",
  );
  const registration = store.createSession({
    ownerUserId: "owner",
    title: "Expiring",
    publicBaseUrl: "http://127.0.0.1:8788",
    clientBaseUrl: "http://127.0.0.1:8788",
    websocketBaseUrl: "ws://127.0.0.1:8788",
    ttlMs: 10,
    pairingCodeTtlMs: 10,
  });

  const session = store.getSessionById(registration.session.sessionId);
  assert.ok(store.getSessionByHostToken(registration.hostToken));
  assert.ok(session);
  const viewer = store.attachOwner(session, "owner", 10);
  assert.ok(store.getSessionByViewerToken(viewer.viewerToken));
  assert.ok(store.getAccessToken(auth.accessToken));

  const removed = store.sweepExpired(new Date(Date.now() + 5_000));
  assert.equal(removed.length, 0);
  assert.ok(store.getSessionById(registration.session.sessionId));
  assert.ok(store.getSessionByHostToken(registration.hostToken));
  assert.equal(store.getSessionByViewerToken(viewer.viewerToken), null);
  assert.equal(store.getAccessToken(auth.accessToken), null);
});

test("issues access tokens and redeems pairing codes into viewer grants", () => {
  const store = new SessionStore();
  const auth = store.issueAccessToken(
    {
      userId: "owner",
      email: "owner@localhost",
    },
    60_000,
    "phone",
  );
  const registration = store.createSession({
    ownerUserId: "owner",
    title: "Pairing",
    publicBaseUrl: "http://127.0.0.1:8788",
    clientBaseUrl: "http://127.0.0.1:8788",
    websocketBaseUrl: "ws://127.0.0.1:8788",
    ttlMs: 60_000,
    pairingCodeTtlMs: 60_000,
  });
  const session = store.getSessionById(registration.session.sessionId);

  assert.ok(store.getAccessToken(auth.accessToken));
  assert.ok(session);

  const grant = store.redeemPairingCode(session, "owner", 60_000);
  assert.equal(grant.viewerRole, "controller");
  assert.ok(store.getSessionByViewerToken(grant.viewerToken));
  assert.equal(store.getViewerGrant(session, grant.viewerToken)?.userId, "owner");
});

test("owner attach issues a viewer grant without requiring a fresh pairing code", () => {
  const store = new SessionStore();
  const registration = store.createSession({
    ownerUserId: "owner",
    title: "Attach",
    publicBaseUrl: "http://127.0.0.1:8788",
    clientBaseUrl: "http://127.0.0.1:8788",
    websocketBaseUrl: "ws://127.0.0.1:8788",
    ttlMs: 60_000,
    pairingCodeTtlMs: 10,
  });
  const session = store.getSessionById(registration.session.sessionId);

  assert.ok(session);

  const grant = store.attachOwner(session, "owner", 60_000);
  assert.equal(grant.viewerRole, "controller");
  assert.ok(store.getSessionByViewerToken(grant.viewerToken));
});

test("re-registering the same requested session id preserves session state", () => {
  const store = new SessionStore();
  const first = store.createSession({
    ownerUserId: "owner",
    requestedSessionId: "stable-session",
    title: "CODEX",
    publicBaseUrl: "http://127.0.0.1:8788",
    clientBaseUrl: "http://127.0.0.1:8788",
    websocketBaseUrl: "ws://127.0.0.1:8788",
    ttlMs: 60_000,
    pairingCodeTtlMs: 60_000,
  });
  const session = store.getSessionById("stable-session");
  assert.ok(session);

  store.setSnapshot(session, {
    type: "session.snapshot",
    eventType: "session.snapshot",
    payload: {
      session: {
        id: "stable-session",
        status: "running",
        createdAt: "2026-03-10T00:00:00.000Z",
        updatedAt: "2026-03-10T00:00:00.000Z",
        currentTask: "Waiting",
        connectedClients: 0,
      },
      logs: [],
      terminal: {
        mode: "pty",
        cols: 96,
        rows: 28,
        scrollback: "codex>\r\n",
        maxScrollbackChars: 120000,
      },
      pendingApproval: null,
    },
  });

  const second = store.createSession({
    ownerUserId: "owner",
    requestedSessionId: "stable-session",
    title: "CODEX 2",
    publicBaseUrl: "http://127.0.0.1:8788",
    clientBaseUrl: "http://127.0.0.1:8788",
    websocketBaseUrl: "ws://127.0.0.1:8788",
    ttlMs: 60_000,
    pairingCodeTtlMs: 60_000,
  });

  const updated = store.getSessionById("stable-session");
  assert.ok(updated);
  assert.equal(updated.lastSnapshot?.payload.terminal.scrollback, "codex>\r\n");
  assert.equal(updated.session.title, "CODEX 2");
  assert.notEqual(first.hostToken, second.hostToken);
  assert.notEqual(first.pairingCode, second.pairingCode);
  assert.equal(store.getSessionByHostToken(first.hostToken), null);
  assert.equal(store.getSessionByHostToken(second.hostToken)?.session.sessionId, "stable-session");
});
