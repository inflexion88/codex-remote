import test from "node:test";
import assert from "node:assert/strict";
import {
  EVENT_TYPES,
  relayClientIncomingMessageSchema,
  relayHostIncomingMessageSchema,
  relaySystemErrorMessageSchema,
  serverMessageSchema,
} from "../dist/index.js";

test("relay status messages parse for both client and host channels", () => {
  const message = {
    type: "relay.status",
    payload: {
      sessionId: "session-123",
      online: false,
      connectedClients: 2,
      ts: "2026-03-09T12:00:00.000Z",
    },
  };

  assert.deepEqual(relayClientIncomingMessageSchema.parse(message), message);
  assert.deepEqual(relayHostIncomingMessageSchema.parse(message), message);
});

test("session snapshot messages enforce canonical payload shape", () => {
  const message = {
    type: "session.snapshot",
    eventType: EVENT_TYPES.SESSION_SNAPSHOT,
    payload: {
      session: {
        id: "session-123",
        status: "running",
        createdAt: "2026-03-09T12:00:00.000Z",
        updatedAt: "2026-03-09T12:00:00.000Z",
        currentTask: "Review remote logs",
        connectedClients: 1,
      },
      logs: [],
      pendingApproval: null,
    },
  };

  assert.equal(serverMessageSchema.parse(message).type, "session.snapshot");

  assert.throws(() =>
    serverMessageSchema.parse({
      ...message,
      payload: {
        ...message.payload,
        session: {
          ...message.payload.session,
          connectedClients: -1,
        },
      },
    }),
  );
});

test("relay system error messages retain scoped codes and messages", () => {
  const message = {
    type: "relay.system.error",
    payload: {
      code: "host_offline",
      message: "Host is offline for this session.",
      ts: "2026-03-09T12:00:00.000Z",
    },
  };

  assert.deepEqual(relaySystemErrorMessageSchema.parse(message), message);
});
