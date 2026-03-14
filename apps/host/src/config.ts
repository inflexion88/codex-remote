import os from "node:os";

export interface HostConfig {
  adapterMode: "fake" | "codex-cli" | "codex-app-server" | "codex-live";
  sessionMode: "portal" | "launch-new";
  codexCommand: string;
  codexArgs: string[];
  codexCwd?: string;
  codexResumeMode: "fresh" | "last" | "id";
  codexResumeId?: string;
  maxLogEntries: number;
  maxTerminalChars: number;
  terminalCols: number;
  terminalRows: number;
  requestedSessionId?: string;
  sessionTitle: string;
  initialTask?: string;
  auditLogPath: string;
  relayHttpUrl: string;
  ownerEmail: string;
  ownerPassword: string;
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
  const rawSessionMode = process.env.HOST_SESSION_MODE?.trim();
  const stableSessionId = `codex-remote-${os.hostname().toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;

  return {
    adapterMode:
      rawMode === "fake" || rawMode === "codex-cli" || rawMode === "codex-app-server" || rawMode === "codex-live"
        ? rawMode
        : "codex-cli",
    sessionMode: rawSessionMode === "portal" ? "portal" : "launch-new",
    codexCommand: process.env.CODEX_COMMAND?.trim() || "codex",
    codexArgs: parseArgs(process.env.CODEX_ARGS),
    codexCwd: process.env.CODEX_CWD?.trim() || process.cwd(),
    codexResumeMode: process.env.CODEX_RESUME_ID?.trim()
      ? "id"
      : process.env.CODEX_RESUME_LAST?.trim() === "true"
        ? "last"
        : "fresh",
    codexResumeId: process.env.CODEX_RESUME_ID?.trim() || undefined,
    maxLogEntries: parseNumber(process.env.MAX_LOG_ENTRIES, 500),
    maxTerminalChars: parseNumber(process.env.MAX_TERMINAL_CHARS, 120_000),
    terminalCols: parseNumber(process.env.TERMINAL_COLS, 96),
    terminalRows: parseNumber(process.env.TERMINAL_ROWS, 28),
    requestedSessionId: process.env.SESSION_ID?.trim() || stableSessionId,
    sessionTitle: process.env.SESSION_TITLE?.trim() || "CODEX",
    initialTask: process.env.INITIAL_TASK?.trim() || undefined,
    auditLogPath: process.env.AUDIT_LOG_PATH?.trim() || ".codex-remote/audit.log",
    relayHttpUrl: process.env.RELAY_HTTP_URL?.trim() || "http://127.0.0.1:8788",
    ownerEmail: process.env.RELAY_AUTH_EMAIL?.trim() || "",
    ownerPassword: process.env.RELAY_AUTH_PASSWORD?.trim() || "",
  };
}
