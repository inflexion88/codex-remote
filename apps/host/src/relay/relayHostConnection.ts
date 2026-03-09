import { WebSocket } from "ws";
import {
  relayHostIncomingMessageSchema,
  type ClientMessage,
  type RelayHostIncomingMessage,
  type ServerMessage,
} from "@codex-remote/shared";

interface RelayHostConnectionOptions {
  relayWebSocketUrl: string;
  sessionId: string;
  hostToken: string;
  onClientMessage: (message: ClientMessage, clientId: string) => Promise<void> | void;
  onPresence: (connectedClients: number, clientId?: string) => void;
  onReady?: () => void;
  onError?: (error: Error) => void;
}

export class RelayHostConnection {
  private socket: WebSocket | null = null;
  private ready = false;
  private shouldReconnect = false;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private reconnectAttempts = 0;
  private connectPromise: Promise<void> | null = null;
  private resolveConnect: (() => void) | null = null;
  private rejectConnect: ((error: Error) => void) | null = null;
  private hasConnected = false;

  constructor(private readonly options: RelayHostConnectionOptions) {}

  connect(): Promise<void> {
    if (this.connectPromise) {
      return this.connectPromise;
    }

    if (this.socket || this.reconnectTimer) {
      throw new Error("Relay host connection already exists.");
    }

    this.shouldReconnect = true;
    this.connectPromise = new Promise((resolve, reject) => {
      this.resolveConnect = resolve;
      this.rejectConnect = reject;
      this.openSocket();
    });

    return this.connectPromise;
  }

  publish(message: ServerMessage): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      throw new Error("Relay host socket is not connected.");
    }

    this.socket.send(
      JSON.stringify({
        type: "relay.host.publish",
        message,
      }),
    );
  }

  close(): void {
    this.shouldReconnect = false;
    this.clearReconnectTimer();
    this.clearHeartbeatTimer();
    this.socket?.close();
    this.socket = null;
    this.ready = false;
    this.connectPromise = null;
    this.resolveConnect = null;
    this.rejectConnect = null;
  }

  private openSocket(): void {
    const socket = new WebSocket(this.options.relayWebSocketUrl);
    this.socket = socket;

    socket.once("open", () => {
      socket.send(
        JSON.stringify({
          type: "relay.host.connect",
          sessionId: this.options.sessionId,
          hostToken: this.options.hostToken,
        }),
      );
    });

    socket.once("error", (error) => {
      if (!this.hasConnected) {
        this.failInitialConnect(error instanceof Error ? error : new Error(String(error)));
        return;
      }

      this.options.onError?.(error instanceof Error ? error : new Error(String(error)));
    });

    socket.on("message", (raw) => {
      try {
        const parsed = this.parseMessage(raw.toString());
        this.handleMessage(parsed);

        if (parsed.type === "relay.host.ready") {
          this.ready = true;
          this.reconnectAttempts = 0;
          this.startHeartbeat();

          if (!this.hasConnected) {
            this.hasConnected = true;
            this.resolveConnect?.();
            this.resolveConnect = null;
            this.rejectConnect = null;
            this.connectPromise = null;
          }
        }
      } catch (error) {
        const resolved = error instanceof Error ? error : new Error(String(error));
        this.options.onError?.(resolved);

        if (!this.hasConnected) {
          this.failInitialConnect(resolved);
        }
      }
    });

    socket.on("close", (code, reasonBuffer) => {
      const reason = reasonBuffer.toString() || "Relay host connection closed.";

      if (this.socket === socket) {
        this.socket = null;
      }

      this.ready = false;
      this.clearHeartbeatTimer();

      if (!this.shouldReconnect) {
        return;
      }

      const error = new Error(`Relay host connection closed (${code}): ${reason}`);
      if (!this.hasConnected) {
        this.failInitialConnect(error);
        return;
      }

      this.options.onError?.(error);
      this.scheduleReconnect();
    });
  }

  private parseMessage(raw: string): RelayHostIncomingMessage {
    const json = JSON.parse(raw);
    return relayHostIncomingMessageSchema.parse(json);
  }

  private handleMessage(message: RelayHostIncomingMessage): void {
    switch (message.type) {
      case "relay.host.ready":
        this.options.onReady?.();
        return;

      case "relay.host.client_message":
        void this.options.onClientMessage(message.message, message.clientId);
        return;

      case "relay.host.presence":
        this.options.onPresence(message.payload.connectedClients, message.payload.clientId);
        return;

      case "relay.status":
        this.options.onPresence(message.payload.connectedClients);
        return;

      case "relay.system.error":
        this.options.onError?.(new Error(`${message.payload.code}: ${message.payload.message}`));
        return;

      case "system.pong":
        return;
    }
  }

  private scheduleReconnect(): void {
    this.clearReconnectTimer();
    const delayMs = Math.min(1_500 * 2 ** this.reconnectAttempts, 8_000);
    this.reconnectAttempts += 1;

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;

      if (!this.shouldReconnect || this.socket) {
        return;
      }

      this.openSocket();
    }, delayMs);
  }

  private clearReconnectTimer(): void {
    if (!this.reconnectTimer) return;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }

  private startHeartbeat(): void {
    this.clearHeartbeatTimer();
    this.heartbeatTimer = setInterval(() => {
      if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
        return;
      }

      this.socket.send(
        JSON.stringify({
          type: "system.ping",
          ts: new Date().toISOString(),
        }),
      );
    }, 20_000);
    this.heartbeatTimer.unref?.();
  }

  private clearHeartbeatTimer(): void {
    if (!this.heartbeatTimer) return;
    clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
  }

  private failInitialConnect(error: Error): void {
    this.shouldReconnect = false;
    this.clearReconnectTimer();
    this.clearHeartbeatTimer();
    this.socket?.close();
    this.socket = null;
    this.ready = false;
    this.connectPromise = null;
    this.rejectConnect?.(error);
    this.resolveConnect = null;
    this.rejectConnect = null;
  }
}
