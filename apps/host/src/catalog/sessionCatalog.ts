import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import type { ConversationItem, RemoteThreadSummary, WorkspaceSnapshot } from "@codex-remote/shared";
import { findAppleTerminalTtyBySessionId } from "../live/appleTerminal.js";

interface SessionIndexEntry {
  id: string;
  thread_name?: string;
  updated_at?: string;
}

interface HistoryEntry {
  session_id?: string;
}

interface SharedCurrentRecord {
  sessionId: string;
  tty: string | null;
  termProgram: string | null;
  termSessionId: string | null;
  cwd: string;
  sessionLogPath: string | null;
  updatedAt: string;
}

interface TerminalSessionRecord {
  termSessionId: string;
  termProgram: string;
  tty: string;
  updatedAt: string;
}

export class LocalSessionCatalog {
  private readonly codexHome: string;
  private readonly sharedCurrentPath: string;
  private readonly terminalSessionsPath: string;

  constructor(codexHome = path.join(os.homedir(), ".codex")) {
    this.codexHome = codexHome;
    this.sharedCurrentPath = path.join(this.codexHome, "codex-remote", "shared-current.json");
    this.terminalSessionsPath = path.join(this.codexHome, "codex-remote", "terminal-sessions.json");
  }

  loadWorkspaceSnapshot(sessionId: string, sessionTitle: string): WorkspaceSnapshot {
    const entries = this.loadEntries();
    const sharedCurrent = this.loadSharedCurrent();
    const latestSessionId = this.loadLatestHistorySessionId();

    const threads = dedupeThreads(
      entries.map((entry) => {
        const status =
          entry.id === sharedCurrent?.sessionId ? "current" : entry.id === latestSessionId ? "recent-active" : "recent";

        return {
          id: entry.id,
          name: entry.thread_name?.trim() || "Untitled Codex session",
          preview:
            entry.id === sharedCurrent?.sessionId
              ? "Shared from an active Codex terminal"
              : "Resume this existing Codex conversation",
          cwd: this.codexHome,
          updatedAt: Date.parse(entry.updated_at ?? "") || 0,
          status,
        } satisfies RemoteThreadSummary;
      }),
    );

    if (sharedCurrent?.sessionId && !threads.some((thread) => thread.id === sharedCurrent.sessionId)) {
      threads.unshift({
        id: sharedCurrent.sessionId,
        name: "Current shared Codex session",
        preview: "Shared from an active Codex terminal",
        cwd: this.codexHome,
        updatedAt: Date.parse(sharedCurrent.updatedAt) || Date.now(),
        status: "current",
      });
    }

    const items: ConversationItem[] = [
      {
        id: "catalog-intro",
        kind: "context",
        title: "Choose a Codex session",
        text:
          "Pick an existing Codex conversation to resume remotely, or start a fresh session. Run `codex-remote share-current` inside an active Codex terminal to pin that exact session here.",
      },
    ];

    if (sharedCurrent?.sessionId) {
      items.push({
        id: "catalog-current",
        kind: "context",
        title: "Current shared session",
        text: sharedCurrent.sessionId,
      });
    }

    return {
      sessionId,
      sessionTitle,
      activeThreadId: sharedCurrent?.sessionId ?? null,
      activeTurnId: null,
      activeTurnStatus: null,
      canSteer: false,
      threads,
      items,
      activities: [],
      pendingApproval: null,
      updatedAt: new Date().toISOString(),
    };
  }

  listRecentSessions(limit = 20): RemoteThreadSummary[] {
    return this.loadWorkspaceSnapshot("catalog", "CODEX").threads.slice(0, limit);
  }

  shareCurrent(sessionId?: string): { sessionId: string; source: "argument" | "history" } {
    const resolved =
      sessionId?.trim() || process.env.CODEX_THREAD_ID?.trim() || this.loadLatestHistorySessionId();
    if (!resolved) {
      throw new Error("Unable to resolve a Codex session id. Pass one explicitly or run after activity in Codex.");
    }

    const termProgram = process.env.TERM_PROGRAM?.trim() || null;
    const termSessionId = process.env.TERM_SESSION_ID?.trim() || null;
    const tty = this.resolveTty(resolved, termProgram, termSessionId);

    if (tty && termProgram === "Apple_Terminal" && termSessionId) {
      this.saveTerminalSession({
        termSessionId,
        termProgram,
        tty,
        updatedAt: new Date().toISOString(),
      });
    }

    mkdirSync(path.dirname(this.sharedCurrentPath), { recursive: true });
    writeFileSync(
      this.sharedCurrentPath,
      JSON.stringify(
        {
          sessionId: resolved,
          tty,
          termProgram,
          termSessionId,
          cwd: process.cwd(),
          sessionLogPath: this.findSessionLogPath(resolved),
          updatedAt: new Date().toISOString(),
        } satisfies SharedCurrentRecord,
        null,
        2,
      ),
      "utf8",
    );

    return {
      sessionId: resolved,
      source: sessionId?.trim() ? "argument" : process.env.CODEX_THREAD_ID?.trim() ? "argument" : "history",
    };
  }

  getSharedCurrentSessionId(): string | null {
    return this.loadSharedCurrent()?.sessionId ?? null;
  }

  getSharedCurrent(): SharedCurrentRecord | null {
    return this.loadSharedCurrent();
  }

  findSessionLogPath(sessionId: string): string | null {
    const sessionsDir = path.join(this.codexHome, "sessions");
    if (!existsSync(sessionsDir)) {
      return null;
    }

    const matches: Array<{ path: string; mtimeMs: number }> = [];
    walkDirectory(sessionsDir, (entryPath) => {
      if (!entryPath.endsWith(".jsonl") || !entryPath.includes(sessionId)) {
        return;
      }

      try {
        matches.push({
          path: entryPath,
          mtimeMs: statSync(entryPath).mtimeMs,
        });
      } catch {}
    });

    matches.sort((left, right) => right.mtimeMs - left.mtimeMs);
    return matches[0]?.path ?? null;
  }

  private loadEntries(): SessionIndexEntry[] {
    const indexPath = path.join(this.codexHome, "session_index.jsonl");
    if (!existsSync(indexPath)) {
      return [];
    }

    const raw = readFileSync(indexPath, "utf8");
    return raw
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => safeParseJson<SessionIndexEntry>(line))
      .filter((entry): entry is SessionIndexEntry => Boolean(entry?.id))
      .sort((left, right) => (Date.parse(right.updated_at ?? "") || 0) - (Date.parse(left.updated_at ?? "") || 0))
      .slice(0, 30);
  }

  private loadLatestHistorySessionId(): string | null {
    const historyPath = path.join(this.codexHome, "history.jsonl");
    if (!existsSync(historyPath)) {
      return null;
    }

    const raw = readFileSync(historyPath, "utf8");
    const lines = raw.split("\n").map((line) => line.trim()).filter(Boolean);
    for (let index = lines.length - 1; index >= 0; index -= 1) {
      const parsed = safeParseJson<HistoryEntry>(lines[index]!);
      if (parsed?.session_id?.trim()) {
        return parsed.session_id.trim();
      }
    }

    return null;
  }

  private loadSharedCurrent(): SharedCurrentRecord | null {
    if (!existsSync(this.sharedCurrentPath)) {
      return null;
    }

    return safeParseJson<SharedCurrentRecord>(readFileSync(this.sharedCurrentPath, "utf8"));
  }

  private resolveTty(sessionId: string, termProgram: string | null, termSessionId: string | null): string | null {
    try {
      const tty = execFileSync("tty", { encoding: "utf8" }).trim();
      if (!tty || tty === "not a tty") {
        throw new Error("missing tty");
      }
      return tty;
    } catch {
      if (termProgram === "Apple_Terminal" && termSessionId) {
        const mapped = this.loadTerminalSessions()[termSessionId]?.tty;
        if (mapped) {
          return mapped;
        }

        return findAppleTerminalTtyBySessionId(sessionId);
      }
      return null;
    }
  }

  private loadTerminalSessions(): Record<string, TerminalSessionRecord> {
    if (!existsSync(this.terminalSessionsPath)) {
      return {};
    }

    return safeParseJson<Record<string, TerminalSessionRecord>>(readFileSync(this.terminalSessionsPath, "utf8")) ?? {};
  }

  private saveTerminalSession(record: TerminalSessionRecord): void {
    const sessions = this.loadTerminalSessions();
    sessions[record.termSessionId] = record;
    mkdirSync(path.dirname(this.terminalSessionsPath), { recursive: true });
    writeFileSync(this.terminalSessionsPath, JSON.stringify(sessions, null, 2), "utf8");
  }
}

function safeParseJson<T>(raw: string): T | null {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function dedupeThreads(threads: RemoteThreadSummary[]): RemoteThreadSummary[] {
  const seen = new Set<string>();
  const next: RemoteThreadSummary[] = [];

  for (const thread of threads) {
    if (seen.has(thread.id)) {
      continue;
    }
    seen.add(thread.id);
    next.push(thread);
  }

  return next;
}

function walkDirectory(directory: string, visit: (entryPath: string) => void): void {
  let entries: string[] = [];
  try {
    entries = readdirSync(directory);
  } catch {
    return;
  }

  for (const entry of entries) {
    const nextPath = path.join(directory, entry);
    let stats;
    try {
      stats = statSync(nextPath);
    } catch {
      continue;
    }

    if (stats.isDirectory()) {
      walkDirectory(nextPath, visit);
    } else {
      visit(nextPath);
    }
  }
}
