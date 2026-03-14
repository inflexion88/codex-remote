import {
  relayClientIncomingMessageSchema,
  type ClientMessage,
  type RelayControlMessage,
  type RelayClientIncomingMessage,
  type RelayStatusMessage,
  type RemoteSessionInfo,
  type ServerMessage,
} from "@codex-remote/shared";

export type RelaySocketStatus = "idle" | "connecting" | "connected" | "reconnecting" | "disconnected" | "error";
export interface RelaySocketError {
  code: string;
  message: string;
  fatal?: boolean;
}

interface RemoteSocketOptions {
  websocketUrl: string;
  sessionId: string;
  viewerToken: string;
  clientId: string;
  onReady: (
    session: RemoteSessionInfo,
    connectedClients: number,
    viewerRole: "viewer" | "controller",
    canWrite: boolean,
  ) => void;
  onMessage: (message: ServerMessage | RelayStatusMessage | RelayControlMessage) => void;
  onStatusChange: (status: RelaySocketStatus) => void;
  onError: (error: RelaySocketError) => void;
}

export class RemoteSocket {
  private ws: WebSocket | null = null;
  private shouldReconnect = true;
  private reconnectTimer: number | null = null;
  private heartbeatTimer: number | null = null;
  private hasConnected = false;
  private reconnectAttempts = 0;
  private lastErrorCode: string | null = null;

  constructor(private readonly options: RemoteSocketOptions) {}

  connect(): void {
    this.shouldReconnect = true;
    this.open(this.hasConnected ? "reconnecting" : "connecting");
  }

  send(message: ClientMessage): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error("Remote session is not connected.");
    }

    this.ws.send(
      JSON.stringify({
        type: "relay.client.publish",
        message,
      }),
    );
  }

  disconnect(): void {
    this.shouldReconnect = false;
    this.lastErrorCode = null;
    this.clearReconnectTimer();
    this.clearHeartbeatTimer();
    this.ws?.close();
    this.ws = null;
  }

  private open(status: RelaySocketStatus): void {
    this.options.onStatusChange(status);
    const socket = new WebSocket(this.options.websocketUrl);
    this.ws = socket;

    socket.onopen = () => {
      if (this.ws !== socket) {
        socket.close();
        return;
      }

      this.clearReconnectTimer();
      socket.send(
        JSON.stringify({
          type: "relay.client.connect",
          sessionId: this.options.sessionId,
          viewerToken: this.options.viewerToken,
          clientId: this.options.clientId,
        }),
      );
    };

    socket.onmessage = (event) => {
      if (this.ws !== socket) {
        return;
      }

      try {
        const parsed = this.parseMessage(event.data as string);
        this.handleMessage(parsed);
      } catch (error) {
        this.lastErrorCode = "invalid_message";
        this.options.onError({
          code: "invalid_message",
          message: error instanceof Error ? error.message : "Invalid relay message.",
        });
        this.options.onStatusChange("error");
      }
    };

    socket.onerror = () => {
      if (this.ws !== socket) {
        return;
      }

      if (this.hasConnected) {
        return;
      }

      if (!this.lastErrorCode) {
        this.options.onError({
          code: "transport_error",
          message: this.hasConnected
            ? "Relay transport interrupted. Attempting to reconnect."
            : "Failed to reach the relay.",
        });
      }
      this.options.onStatusChange("error");
    };

    socket.onclose = () => {
      if (this.ws !== socket) {
        return;
      }

      this.ws = null;
      this.clearHeartbeatTimer();
      if (!this.shouldReconnect) {
        this.options.onStatusChange("disconnected");
        return;
      }

      this.lastErrorCode = null;
      this.options.onStatusChange(this.hasConnected ? "reconnecting" : "error");
      this.scheduleReconnect();
    };
  }

  private handleMessage(message: RelayClientIncomingMessage): void {
    switch (message.type) {
      case "relay.client.ready":
        this.hasConnected = true;
        this.reconnectAttempts = 0;
        this.lastErrorCode = null;
        this.startHeartbeat();
        this.options.onReady(
          message.payload.session,
          message.payload.connectedClients,
          message.payload.viewerRole,
          message.payload.canWrite,
        );
        this.options.onStatusChange("connected");
        return;

      case "relay.client.server_message":
        this.options.onMessage(message.message);
        return;

      case "relay.status":
      case "relay.control":
        this.options.onMessage(message);
        return;

      case "relay.system.error":
        this.lastErrorCode = message.payload.code;
        this.options.onError({
          code: message.payload.code,
          message: message.payload.message,
          fatal: isTerminalRelayError(message.payload.code),
        });
        this.options.onStatusChange("error");
        if (isTerminalRelayError(message.payload.code)) {
          this.shouldReconnect = false;
          this.clearReconnectTimer();
          this.ws?.close(1008, "Fatal relay error");
        }
        return;

      case "system.pong":
        return;
    }
  }

  private parseMessage(raw: string): RelayClientIncomingMessage {
    const json = JSON.parse(raw);
    return relayClientIncomingMessageSchema.parse(json);
  }

  private scheduleReconnect(): void {
    this.clearReconnectTimer();
    const delayMs = Math.min(1_500 * 2 ** this.reconnectAttempts, 8_000);
    this.reconnectAttempts += 1;
    this.reconnectTimer = window.setTimeout(() => {
      if (!this.shouldReconnect) return;
      this.open("reconnecting");
    }, delayMs);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer == null) return;
    window.clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }

  private startHeartbeat(): void {
    this.clearHeartbeatTimer();
    this.heartbeatTimer = window.setInterval(() => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        return;
      }

      this.ws.send(
        JSON.stringify({
          type: "system.ping",
          ts: new Date().toISOString(),
        }),
      );
    }, 20_000);
  }

  private clearHeartbeatTimer(): void {
    if (this.heartbeatTimer == null) return;
    window.clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
  }
}

function isTerminalRelayError(code: string): boolean {
  return code === "unauthorized" || code === "unknown_session";
}
