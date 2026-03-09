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

  constructor(private readonly options: RelayHostConnectionOptions) {}

  connect(): Promise<void> {
    if (this.socket) {
      throw new Error("Relay host connection already exists.");
    }

    return new Promise((resolve, reject) => {
      const socket = new WebSocket(this.options.relayWebSocketUrl);
      this.socket = socket;

      const cleanup = () => {
        socket.removeAllListeners("open");
        socket.removeAllListeners("error");
      };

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
        cleanup();
        reject(error);
      });

      socket.on("message", (raw) => {
        try {
          const parsed = this.parseMessage(raw.toString());
          this.handleMessage(parsed);

          if (parsed.type === "relay.host.ready" && !this.ready) {
            this.ready = true;
            cleanup();
            resolve();
          }
        } catch (error) {
          const resolved = error instanceof Error ? error : new Error(String(error));
          this.options.onError?.(resolved);
          if (!this.ready) {
            cleanup();
            reject(resolved);
          }
        }
      });

      socket.on("close", () => {
        this.ready = false;
        this.socket = null;
        this.options.onError?.(new Error("Relay host connection closed."));
      });
    });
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
    this.socket?.close();
    this.socket = null;
    this.ready = false;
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
}
