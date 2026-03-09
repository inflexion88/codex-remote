import {
  relayClientIncomingMessageSchema,
  type ClientMessage,
  type RelayClientIncomingMessage,
  type RelayStatusMessage,
  type RemoteSessionInfo,
  type ServerMessage,
} from "@codex-remote/shared";

export type RelaySocketStatus = "idle" | "connecting" | "connected" | "reconnecting" | "disconnected" | "error";

interface RemoteSocketOptions {
  websocketUrl: string;
  sessionId: string;
  joinToken: string;
  clientId: string;
  onReady: (session: RemoteSessionInfo, connectedClients: number) => void;
  onMessage: (message: ServerMessage | RelayStatusMessage) => void;
  onStatusChange: (status: RelaySocketStatus) => void;
  onError: (message: string) => void;
}

export class RemoteSocket {
  private ws: WebSocket | null = null;
  private shouldReconnect = true;
  private reconnectTimer: number | null = null;
  private hasConnected = false;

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
    this.clearReconnectTimer();
    this.ws?.close();
    this.ws = null;
  }

  private open(status: RelaySocketStatus): void {
    this.options.onStatusChange(status);
    this.ws = new WebSocket(this.options.websocketUrl);

    this.ws.onopen = () => {
      this.ws?.send(
        JSON.stringify({
          type: "relay.client.connect",
          sessionId: this.options.sessionId,
          joinToken: this.options.joinToken,
          clientId: this.options.clientId,
        }),
      );
    };

    this.ws.onmessage = (event) => {
      try {
        const parsed = this.parseMessage(event.data as string);
        this.handleMessage(parsed);
      } catch (error) {
        this.options.onError(error instanceof Error ? error.message : "Invalid relay message.");
        this.options.onStatusChange("error");
      }
    };

    this.ws.onerror = () => {
      this.options.onStatusChange("error");
    };

    this.ws.onclose = () => {
      this.ws = null;
      if (!this.shouldReconnect) {
        this.options.onStatusChange("disconnected");
        return;
      }

      this.options.onStatusChange(this.hasConnected ? "reconnecting" : "error");
      this.scheduleReconnect();
    };
  }

  private handleMessage(message: RelayClientIncomingMessage): void {
    switch (message.type) {
      case "relay.client.ready":
        this.hasConnected = true;
        this.options.onReady(message.payload.session, message.payload.connectedClients);
        this.options.onStatusChange("connected");
        return;

      case "relay.client.server_message":
        this.options.onMessage(message.message);
        return;

      case "relay.status":
        this.options.onMessage(message);
        return;

      case "relay.system.error":
        this.options.onError(message.payload.message);
        this.options.onStatusChange("error");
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
    this.reconnectTimer = window.setTimeout(() => {
      if (!this.shouldReconnect) return;
      this.open("reconnecting");
    }, 1500);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer == null) return;
    window.clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }
}
