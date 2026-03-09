import test from "node:test";
import assert from "node:assert/strict";
import { SessionStore } from "../dist/sessionStore.js";

test("createSession builds client URLs with relay override when needed", () => {
  const store = new SessionStore();
  const registration = store.createSession({
    title: "Demo",
    publicBaseUrl: "http://127.0.0.1:8788",
    clientBaseUrl: "http://localhost:4173",
    websocketBaseUrl: "ws://127.0.0.1:8788",
    ttlMs: 60_000,
  });

  const sessionUrl = new URL(registration.session.sessionUrl);
  assert.equal(sessionUrl.origin, "http://localhost:4173");
  assert.equal(sessionUrl.searchParams.get("sessionId"), registration.session.sessionId);
  assert.equal(sessionUrl.searchParams.get("token"), registration.clientToken);
  assert.equal(sessionUrl.searchParams.get("relay"), "http://127.0.0.1:8788");
});

test("tracks host and client presence without losing the latest snapshot", () => {
  const store = new SessionStore();
  const registration = store.createSession({
    title: "Presence",
    publicBaseUrl: "http://127.0.0.1:8788",
    clientBaseUrl: "http://127.0.0.1:8788",
    websocketBaseUrl: "ws://127.0.0.1:8788",
    ttlMs: 60_000,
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
});

test("sweepExpired removes stale sessions and token indexes", () => {
  const store = new SessionStore();
  const registration = store.createSession({
    title: "Expiring",
    publicBaseUrl: "http://127.0.0.1:8788",
    clientBaseUrl: "http://127.0.0.1:8788",
    websocketBaseUrl: "ws://127.0.0.1:8788",
    ttlMs: 10,
  });

  assert.ok(store.getSessionByHostToken(registration.hostToken));
  assert.ok(store.getSessionByClientToken(registration.clientToken));

  const removed = store.sweepExpired(new Date(Date.now() + 5_000));
  assert.equal(removed.length, 1);
  assert.equal(store.getSessionById(registration.session.sessionId), null);
  assert.equal(store.getSessionByHostToken(registration.hostToken), null);
  assert.equal(store.getSessionByClientToken(registration.clientToken), null);
});
