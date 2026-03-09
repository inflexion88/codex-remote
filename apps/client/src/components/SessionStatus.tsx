import type { SessionStatus as Status } from "@codex-remote/shared";
import type { RelaySocketStatus } from "../api/websocket";

interface SessionStatusProps {
  status: Status;
  currentTask: string | null;
  sessionId: string;
  connectedClients: number;
  connectionStatus: RelaySocketStatus;
  relayOnline: boolean;
}

export function SessionStatus({
  status,
  currentTask,
  sessionId,
  connectedClients,
  connectionStatus,
  relayOnline,
}: SessionStatusProps) {
  return (
    <section className="card">
      <div className="label">Session</div>
      <div className="status-grid">
        <div>
          <div className="muted">Remote status</div>
          <div className="status">{status}</div>
        </div>

        <div>
          <div className="muted">Transport</div>
          <div className="status-detail">{connectionStatus}</div>
        </div>

        <div>
          <div className="muted">Host</div>
          <div className="status-detail">
            {connectionStatus === "connected" ? (relayOnline ? "online" : "offline") : "checking"}
          </div>
        </div>

        <div>
          <div className="muted">Clients</div>
          <div className="status-detail">{connectedClients}</div>
        </div>

        <div>
          <div className="muted">Session ID</div>
          <div className="status-detail">{sessionId || "pending"}</div>
        </div>
      </div>

      <div className="muted">{currentTask ?? "No active task"}</div>
    </section>
  );
}
