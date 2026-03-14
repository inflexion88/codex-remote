import { closeSync, openSync, writeSync } from "node:fs";
import {
  EVENT_TYPES,
  type ClientMessage,
  type ServerMessage,
  type SessionSnapshot,
  type SessionSummary,
  type TerminalState,
} from "@codex-remote/shared";
import type { LocalSessionCatalog } from "../catalog/sessionCatalog.js";
import { readAppleTerminalSnapshot, submitAppleTerminalLine } from "./appleTerminal.js";

interface LiveSessionBridgeOptions {
  sessionId: string;
  sessionTitle: string;
  catalog: LocalSessionCatalog;
  onMessage: (message: ServerMessage) => void;
  onError: (error: Error) => void;
}

interface LiveSessionState {
  sessionId: string;
  tty: string | null;
  termProgram: string | null;
  termSessionId: string | null;
  cwd: string;
  sessionLogPath: string | null;
  updatedAt: string;
}

export class LiveSessionBridge {
  private readonly sessionId: string;
  private readonly sessionTitle: string;
  private readonly catalog: LocalSessionCatalog;
  private readonly onMessage: (message: ServerMessage) => void;
  private readonly onError: (error: Error) => void;

  private refreshTimer: NodeJS.Timeout | null = null;
  private currentSession: LiveSessionState | null = null;
  private connectedClients = 0;
  private terminal: TerminalState = createTerminalState();
  private activeTurnStatus: SessionSummary["status"] = "idle";
  private createdAt = new Date().toISOString();
  private lastSnapshotSignature = "";
  private lastRenderedScreen = "";
  private unsupportedReason: string | null = null;

  constructor(options: LiveSessionBridgeOptions) {
    this.sessionId = options.sessionId;
    this.sessionTitle = options.sessionTitle;
    this.catalog = options.catalog;
    this.onMessage = options.onMessage;
    this.onError = options.onError;
  }

  async start(): Promise<void> {
    await this.refresh(true);
    this.refreshTimer = setInterval(() => {
      void this.refresh().catch(this.onError);
    }, 900);
    this.refreshTimer.unref();
  }

  async close(): Promise<void> {
    if (this.refreshTimer) {
      clearInterval(this.refreshTimer);
      this.refreshTimer = null;
    }
  }

  setConnectedClients(count: number): void {
    this.connectedClients = Math.max(0, count);
  }

  async handleClientMessage(message: ClientMessage): Promise<void> {
    switch (message.type) {
      case "workspace.refresh":
      case "session.attach":
      case "session.resume":
        await this.refresh(true);
        return;

      case "turn.start":
      case "turn.steer":
      case "instruction.send":
        await this.sendToSharedTerminal(
          message.type === "instruction.send" ? message.instruction : message.input,
        );
        return;

      case "turn.interrupt":
      case "session.stop":
        await this.sendRawControl("\u0003");
        return;

      case "terminal.input":
        await this.sendRawControl(message.data);
        return;

      case "terminal.resize":
        return;

      case "thread.open":
      case "thread.new":
      case "approval.respond":
      case "approval.approve":
      case "approval.reject":
      case "session.claim_control":
      case "session.release_control":
      case "system.ping":
        return;
    }
  }

  private async refresh(force = false): Promise<void> {
    const shared = this.catalog.getSharedCurrent();
    if (!shared) {
      this.currentSession = null;
      this.terminal = createUnsupportedTerminal(
        "No live Codex session shared.\r\n\r\nRun `node apps/host/dist/index.js share-current` inside the Apple Terminal Codex session you want to control remotely.\r\n",
      );
      this.activeTurnStatus = "idle";
      this.lastRenderedScreen = "";
      this.unsupportedReason = this.terminal.unsupportedReason ?? null;
      this.publishSnapshot(force);
      return;
    }

    const nextSession: LiveSessionState = {
      sessionId: shared.sessionId,
      tty: shared.tty,
      termProgram: shared.termProgram,
      termSessionId: shared.termSessionId,
      cwd: shared.cwd,
      sessionLogPath: shared.sessionLogPath || this.catalog.findSessionLogPath(shared.sessionId),
      updatedAt: shared.updatedAt,
    };

    const sessionChanged =
      !this.currentSession ||
      this.currentSession.sessionId !== nextSession.sessionId ||
      this.currentSession.tty !== nextSession.tty ||
      this.currentSession.termSessionId !== nextSession.termSessionId;

    if (sessionChanged) {
      this.currentSession = nextSession;
      this.terminal = createTerminalState();
      this.activeTurnStatus = "idle";
      this.createdAt = new Date().toISOString();
      this.lastRenderedScreen = "";
      this.unsupportedReason = null;
    }

    this.currentSession = nextSession;

    const unsupportedReason = describeUnsupportedReason(nextSession);
    if (unsupportedReason) {
      this.unsupportedReason = unsupportedReason;
      this.terminal = createUnsupportedTerminal(unsupportedReason);
      this.activeTurnStatus = "disconnected";
      this.lastRenderedScreen = "";
      this.publishSnapshot(force);
      return;
    }

    const terminalSnapshot = readAppleTerminalSnapshot(nextSession.tty!);
    if (!terminalSnapshot) {
      this.unsupportedReason = "The shared Apple Terminal tab could not be found. Re-run `share-current` from the active Codex tab.";
      this.terminal = createUnsupportedTerminal(this.unsupportedReason);
      this.activeTurnStatus = "disconnected";
      this.lastRenderedScreen = "";
      this.publishSnapshot(force);
      return;
    }

    this.unsupportedReason = null;
    this.activeTurnStatus = terminalSnapshot.busy ? "running" : "completed";
    this.ingestTerminalScreen(terminalSnapshot.history, force || sessionChanged);
    this.publishSnapshot(force);
  }

  private ingestTerminalScreen(history: string, forceSnapshot = false): void {
    const normalized = clipScrollback(normalizeScreen(history), this.terminal.maxScrollbackChars);
    if (!normalized) {
      return;
    }

    if (!this.lastRenderedScreen || forceSnapshot) {
      this.lastRenderedScreen = normalized;
      this.terminal = {
        ...createTerminalState(),
        scrollback: normalized,
      };
      return;
    }

    if (normalized === this.lastRenderedScreen) {
      return;
    }

    if (normalized.startsWith(this.lastRenderedScreen)) {
      const delta = normalized.slice(this.lastRenderedScreen.length);
      this.lastRenderedScreen = normalized;
      this.terminal = {
        ...this.terminal,
        scrollback: normalized,
      };
      if (delta) {
        this.onMessage({
          type: "terminal.output",
          eventType: EVENT_TYPES.TERMINAL_OUTPUT,
          payload: {
            sessionId: this.sessionId,
            data: delta,
            ts: new Date().toISOString(),
          },
        });
      }
      return;
    }

    this.lastRenderedScreen = normalized;
    this.terminal = {
      ...this.terminal,
      scrollback: normalized,
    };
    this.publishSnapshot(true);
  }

  private publishSnapshot(force = false, replacementScrollback?: string): void {
    const snapshot = this.makeSnapshot(replacementScrollback);
    const signature = JSON.stringify({
      sessionId: snapshot.session.id,
      updatedAt: snapshot.session.updatedAt,
      status: snapshot.session.status,
      scrollbackLength: snapshot.terminal.scrollback.length,
      connectedClients: snapshot.session.connectedClients,
      tty: this.currentSession?.tty ?? null,
    });

    if (!force && signature === this.lastSnapshotSignature) {
      return;
    }

    this.lastSnapshotSignature = signature;
    this.onMessage({
      type: "session.snapshot",
      eventType: EVENT_TYPES.SESSION_SNAPSHOT,
      payload: snapshot,
    });
  }

  private makeSnapshot(replacementScrollback?: string): SessionSnapshot {
    const summary: SessionSummary = {
      id: this.sessionId,
      status: this.currentSession ? this.activeTurnStatus : "idle",
      createdAt: this.createdAt,
      updatedAt: this.currentSession?.updatedAt ?? new Date().toISOString(),
      currentTask: null,
      connectedClients: this.connectedClients,
    };

    return {
      session: summary,
      logs: [],
      terminal: {
        ...this.terminal,
        mode: this.terminal.mode,
        scrollback: replacementScrollback ?? this.terminal.scrollback,
      },
      pendingApproval: null,
    };
  }

  private async sendToSharedTerminal(input: string): Promise<void> {
    if (!this.currentSession?.tty) {
      throw new Error("No live terminal is shared for this session. Run `share-current` from the actual Terminal tab.");
    }

    if (this.currentSession.termProgram === "Apple_Terminal") {
      const submitted = submitAppleTerminalLine(this.currentSession.tty, input);
      if (!submitted) {
        throw new Error("Failed to submit input to the shared Apple Terminal tab.");
      }
      return;
    }

    const normalizedInput = input.replace(/\r?\n/g, "\r");
    const normalized =
      normalizedInput.endsWith("\r") || normalizedInput.endsWith("\n")
        ? normalizedInput.replace(/\n/g, "\r")
        : `${normalizedInput}\r`;
    const fd = openSync(this.currentSession.tty, "w");
    try {
      writeSync(fd, normalized, undefined, "utf8");
    } finally {
      closeSync(fd);
    }
  }

  private async sendRawControl(value: string): Promise<void> {
    if (!this.currentSession?.tty) {
      throw new Error("No live terminal is shared for this session. Run `share-current` from the actual Terminal tab.");
    }

    if (this.currentSession.termProgram === "Apple_Terminal" && (value === "\r" || value === "\n")) {
      const submitted = submitAppleTerminalLine(this.currentSession.tty, "");
      if (!submitted) {
        throw new Error("Failed to submit the current prompt in the shared Apple Terminal tab.");
      }
      return;
    }

    const fd = openSync(this.currentSession.tty, "w");
    try {
      writeSync(fd, value, undefined, "utf8");
    } finally {
      closeSync(fd);
    }
  }
}

function createTerminalState(size: { cols: number; rows: number } = { cols: 96, rows: 28 }): TerminalState {
  return {
    mode: "pty",
    cols: size.cols,
    rows: size.rows,
    scrollback: "",
    maxScrollbackChars: 120_000,
    unsupportedReason: null,
  };
}

function createUnsupportedTerminal(reason: string): TerminalState {
  return {
    ...createTerminalState(),
    mode: "unsupported",
    unsupportedReason: reason,
  };
}

function normalizeScreen(value: string): string {
  return value.replace(/\r\n/g, "\n").replace(/\n/g, "\r\n");
}

function clipScrollback(value: string, maxChars: number): string {
  if (value.length <= maxChars) {
    return value;
  }

  return value.slice(value.length - maxChars);
}

function describeUnsupportedReason(session: LiveSessionState): string | null {
  if (session.termProgram && session.termProgram !== "Apple_Terminal") {
    return `Live terminal attach currently supports Apple Terminal only. Re-share this session from Apple Terminal to use the browser terminal.`;
  }

  if (!session.tty) {
    return "No live Apple Terminal tab is shared for this session. Run `node apps/host/dist/index.js share-current` inside the exact Codex Terminal tab you want to control.";
  }

  return null;
}
