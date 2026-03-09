export interface HostConfig {
  adapterMode: "fake" | "codex-cli" | "codex-app-server";
  codexCommand: string;
  codexArgs: string[];
  codexCwd?: string;
  maxLogEntries: number;
  requestedSessionId?: string;
  sessionTitle: string;
  initialTask?: string;
  auditLogPath: string;
  relayHttpUrl: string;
}

function parseNumber(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseArgs(value: string | undefined): string[] {
  if (!value?.trim()) return [];
  return value
    .split(" ")
    .map((part) => part.trim())
    .filter(Boolean);
}

export function loadConfig(): HostConfig {
  const rawMode = process.env.ADAPTER_MODE?.trim();

  return {
    adapterMode: rawMode === "fake" || rawMode === "codex-app-server" ? rawMode : "codex-cli",
    codexCommand: process.env.CODEX_COMMAND?.trim() || "codex",
    codexArgs: parseArgs(process.env.CODEX_ARGS),
    codexCwd: process.env.CODEX_CWD?.trim() || undefined,
    maxLogEntries: parseNumber(process.env.MAX_LOG_ENTRIES, 500),
    requestedSessionId: process.env.SESSION_ID?.trim() || undefined,
    sessionTitle: process.env.SESSION_TITLE?.trim() || "Codex Remote session",
    initialTask: process.env.INITIAL_TASK?.trim() || undefined,
    auditLogPath: process.env.AUDIT_LOG_PATH?.trim() || ".codex-remote/audit.log",
    relayHttpUrl: process.env.RELAY_HTTP_URL?.trim() || "http://127.0.0.1:8788",
  };
}
