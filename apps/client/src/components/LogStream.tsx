import type { LogEntry } from "@codex-remote/shared";

export function LogStream({ logs }: { logs: LogEntry[] }) {
  return (
    <section className="card">
      <div className="label">Logs</div>
      <div className="logs">
        {logs.length === 0 ? (
          <div className="muted">No logs yet.</div>
        ) : (
          logs.map((log) => (
            <div key={log.id} className={`log log-${log.stream}`}>
              <span className="log-ts">{new Date(log.ts).toLocaleTimeString()}</span>
              <span className="log-line">{log.line}</span>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
