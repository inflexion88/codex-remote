import { randomUUID } from "node:crypto";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import type {
  ActivityEntry,
  ApprovalRequest,
  ClientMessage,
  ConversationItem,
  RemoteThreadSummary,
  ServerMessage,
  WorkspaceSnapshot,
} from "@codex-remote/shared";
import { EVENT_TYPES } from "@codex-remote/shared";

interface AppServerHostSessionOptions {
  sessionId: string;
  sessionTitle: string;
  codexCommand: string;
  cwd?: string;
  initialTask?: string;
  onMessage: (message: ServerMessage) => void;
  onError: (error: Error) => void;
}

interface PendingRequest {
  resolve: (value: any) => void;
  reject: (reason?: unknown) => void;
}

interface PendingApproval {
  requestId: string;
  prompt: ApprovalRequest;
}

export class AppServerHostSession {
  private readonly sessionId: string;
  private readonly sessionTitle: string;
  private readonly codexCommand: string;
  private readonly cwd?: string;
  private readonly initialTask?: string;
  private readonly onMessage: (message: ServerMessage) => void;
  private readonly onError: (error: Error) => void;

  private child: ChildProcessWithoutNullStreams | null = null;
  private nextRequestId = 1;
  private readonly pendingRequests = new Map<number, PendingRequest>();
  private stdoutBuffer = "";
  private threads: RemoteThreadSummary[] = [];
  private items: ConversationItem[] = [];
  private activities: ActivityEntry[] = [];
  private activeThreadId: string | null = null;
  private activeTurnId: string | null = null;
  private activeTurnStatus: string | null = null;
  private canSteer = false;
  private pendingApproval: PendingApproval | null = null;
  private itemIndex = new Map<string, ConversationItem>();

  constructor(options: AppServerHostSessionOptions) {
    this.sessionId = options.sessionId;
    this.sessionTitle = options.sessionTitle;
    this.codexCommand = options.codexCommand;
    this.cwd = options.cwd;
    this.initialTask = options.initialTask;
    this.onMessage = options.onMessage;
    this.onError = options.onError;
  }

  async start(): Promise<void> {
    if (this.child) {
      throw new Error("App-server host session already started.");
    }

    this.child = spawn(this.codexCommand, ["app-server"], {
      cwd: this.cwd,
      env: process.env,
      stdio: "pipe",
    });

    this.child.stdout.on("data", (chunk: Buffer) => {
      this.handleStdout(chunk.toString("utf8"));
    });

    this.child.stderr.on("data", (chunk: Buffer) => {
      this.pushActivity({
        kind: "stderr",
        title: "app-server stderr",
        detail: chunk.toString("utf8").trim() || null,
      });
    });

    this.child.on("error", (error) => {
      this.onError(error);
    });

    this.child.on("close", (code) => {
      if (code !== 0) {
        this.onError(new Error(`Codex app-server exited with code ${code ?? "unknown"}.`));
      }
    });

    await this.initialize();
    await this.refreshThreads();

    const firstThread = this.threads.at(0);
    if (firstThread) {
      await this.openThread(firstThread.id);
    } else {
      await this.createThread();
    }

    if (this.initialTask?.trim()) {
      await this.startTurn(this.initialTask.trim());
    } else {
      this.publishSnapshot();
    }
  }

  async close(): Promise<void> {
    this.child?.kill("SIGTERM");
    this.child = null;
  }

  async handleClientMessage(message: ClientMessage): Promise<void> {
    switch (message.type) {
      case "workspace.refresh":
      case "session.attach":
      case "session.claim_control":
      case "session.release_control":
        if (!this.child) {
          this.publishSnapshot();
          return;
        }
        await this.refreshThreads();
        if (this.activeThreadId) {
          await this.readThread(this.activeThreadId);
        } else {
          this.publishSnapshot();
        }
        return;

      case "thread.open":
        await this.openThread(message.threadId);
        return;

      case "thread.new":
        await this.createThread();
        if (message.input?.trim()) {
          await this.startTurn(message.input.trim());
        } else {
          this.publishSnapshot();
        }
        return;

      case "turn.start":
        await this.startTurn(message.input);
        return;

      case "turn.steer":
        await this.steerTurn(message.input);
        return;

      case "turn.interrupt":
      case "session.stop":
        await this.interruptTurn();
        return;

      case "approval.respond":
        await this.respondToApproval(message.approvalId, message.decision);
        return;

      case "approval.approve":
        await this.respondToApproval(message.approvalId, "approved");
        return;

      case "approval.reject":
        await this.respondToApproval(message.approvalId, "denied");
        return;

      case "instruction.send":
      case "terminal.input":
      case "terminal.resize":
      case "session.resume":
      case "system.ping":
        return;
    }
  }

  private async initialize(): Promise<void> {
    await this.request("initialize", {
      clientInfo: {
        name: "codex_remote",
        title: "Codex Remote",
        version: "0.1.0",
      },
      capabilities: {
        experimentalApi: true,
        optOutNotificationMethods: [],
      },
    });

    this.notify("initialized");
    this.pushActivity({
      kind: "system",
      title: "Initialized app-server connection",
      detail: null,
    });
  }

  private async refreshThreads(): Promise<void> {
    const response = await this.request("thread/list", {
      limit: 50,
      sortKey: "updated_at",
    });

    const data = Array.isArray(response?.data) ? response.data : [];
    this.threads = data.map((thread: any) => ({
      id: String(thread.id),
      name: typeof thread.name === "string" ? thread.name : null,
      preview: typeof thread.preview === "string" ? thread.preview : "",
      cwd: typeof thread.cwd === "string" ? thread.cwd : "",
      updatedAt: Number(thread.updatedAt ?? thread.createdAt ?? 0),
      status: typeof thread.status === "string" ? thread.status : "unknown",
      agentNickname: typeof thread.agentNickname === "string" ? thread.agentNickname : null,
      agentRole: typeof thread.agentRole === "string" ? thread.agentRole : null,
    }));
  }

  private async createThread(): Promise<void> {
    const response = await this.request("thread/start", {
      cwd: this.cwd ?? process.cwd(),
      experimentalRawEvents: true,
      persistExtendedHistory: true,
    });

    const threadId = String(response?.thread?.id ?? response?.id ?? "");
    if (!threadId) {
      throw new Error("thread/start did not return a thread id.");
    }

    this.activeThreadId = threadId;
    this.activeTurnId = null;
    this.activeTurnStatus = null;
    this.canSteer = false;
    this.items = [];
    this.itemIndex.clear();
    this.pendingApproval = null;
    await this.refreshThreads();
  }

  private async openThread(threadId: string): Promise<void> {
    await this.request("thread/resume", {
      threadId,
      persistExtendedHistory: true,
    });

    this.activeThreadId = threadId;
    await this.readThread(threadId);
  }

  private async readThread(threadId: string): Promise<void> {
    const response = await this.request("thread/read", {
      threadId,
      includeTurns: true,
    });

    const thread = response?.thread;
    const turns = Array.isArray(thread?.turns) ? thread.turns : [];
    const latestTurn = turns.at(-1) ?? null;

    this.items = [];
    this.itemIndex.clear();

    for (const turn of turns) {
      const turnItems = Array.isArray(turn?.items) ? turn.items : [];
      for (const item of turnItems) {
        const normalized = normalizeThreadItem(item);
        this.items.push(normalized);
        this.itemIndex.set(normalized.id, normalized);
      }
    }

    this.activeThreadId = threadId;
    this.activeTurnId = latestTurn?.id ? String(latestTurn.id) : null;
    this.activeTurnStatus = latestTurn?.status ? String(latestTurn.status) : null;
    this.canSteer = this.activeTurnStatus === "inProgress";
    this.pendingApproval = null;
    this.publishSnapshot();
  }

  private async startTurn(input: string): Promise<void> {
    if (!this.activeThreadId) {
      await this.createThread();
    }

    if (!this.activeThreadId) {
      throw new Error("No active thread available.");
    }

    const response = await this.request("turn/start", {
      threadId: this.activeThreadId,
      input: [makeTextInput(input)],
    });

    this.activeTurnId = response?.turn?.id ? String(response.turn.id) : this.activeTurnId;
    this.activeTurnStatus = response?.turn?.status ? String(response.turn.status) : "inProgress";
    this.canSteer = true;
    this.pushLocalUserMessage(input);
    this.publishSnapshot();
  }

  private async steerTurn(input: string): Promise<void> {
    if (!this.activeThreadId || !this.activeTurnId) {
      await this.startTurn(input);
      return;
    }

    await this.request("turn/steer", {
      threadId: this.activeThreadId,
      expectedTurnId: this.activeTurnId,
      input: [makeTextInput(input)],
    });

    this.pushLocalUserMessage(input);
    this.publishSnapshot();
  }

  private async interruptTurn(): Promise<void> {
    if (!this.activeThreadId || !this.activeTurnId) {
      return;
    }

    await this.request("turn/interrupt", {
      threadId: this.activeThreadId,
      turnId: this.activeTurnId,
    });

    this.pushActivity({
      kind: "turn",
      title: "Interrupt requested",
      detail: this.activeTurnId,
      threadId: this.activeThreadId,
      turnId: this.activeTurnId,
    });
  }

  private async respondToApproval(approvalId: string, decision: string): Promise<void> {
    if (!this.pendingApproval || this.pendingApproval.prompt.id !== approvalId) {
      throw new Error(`Unknown approval ${approvalId}.`);
    }

    const requestId = Number(this.pendingApproval.requestId);
    this.sendRaw({
      id: requestId,
      result: {
        decision: mapApprovalDecision(decision),
      },
    });

    this.pendingApproval = null;
    this.publishSnapshot();
  }

  private handleStdout(chunk: string): void {
    this.stdoutBuffer += chunk;

    while (true) {
      const newlineIndex = this.stdoutBuffer.indexOf("\n");
      if (newlineIndex === -1) break;

      const line = this.stdoutBuffer.slice(0, newlineIndex).trim();
      this.stdoutBuffer = this.stdoutBuffer.slice(newlineIndex + 1);

      if (!line) continue;

      let message: any;
      try {
        message = JSON.parse(line);
      } catch {
        this.pushActivity({
          kind: "system",
          title: "Non-JSON app-server output",
          detail: line,
        });
        continue;
      }

      if (typeof message.id === "number" && this.pendingRequests.has(message.id)) {
        const pending = this.pendingRequests.get(message.id)!;
        this.pendingRequests.delete(message.id);

        if (message.error) {
          pending.reject(new Error(message.error.message ?? "RPC request failed."));
        } else {
          pending.resolve(message.result);
        }
        continue;
      }

      if (message.method && typeof message.id !== "undefined") {
        this.handleServerRequest(message);
        continue;
      }

      this.handleNotification(message);
    }
  }

  private handleServerRequest(message: any): void {
    const method = String(message.method);
    const params = message.params ?? {};
    const requestId = String(message.id);

    if (method === "item/commandExecution/requestApproval" || method === "execCommandApproval") {
      const prompt: ApprovalRequest = {
        id: requestId,
        requestId,
        kind: "command_execute",
        title: "Command approval required",
        summary: Array.isArray(params.command) ? params.command.join(" ") : params.reason ?? "Command approval required",
        threadId: readString(params.threadId, params.thread_id) ?? undefined,
        turnId: readString(params.turnId, params.turn_id) ?? undefined,
        availableDecisions: normalizeDecisionList(params.availableDecisions ?? params.available_decisions),
        details: {
          command: Array.isArray(params.command) ? params.command.join(" ") : undefined,
          raw: params,
        },
        createdAt: new Date().toISOString(),
        expiresAt: null,
      };

      this.pendingApproval = {
        requestId,
        prompt,
      };
      this.publishSnapshot();
      return;
    }

    if (method === "item/fileChange/requestApproval" || method === "applyPatchApproval") {
      const files = extractPatchFiles(params.changes);
      const prompt: ApprovalRequest = {
        id: requestId,
        requestId,
        kind: "file_write",
        title: "Patch approval required",
        summary: files.length > 0 ? `Apply changes to ${files.join(", ")}` : "Apply proposed file changes",
        threadId: readString(params.threadId, params.thread_id) ?? undefined,
        turnId: readString(params.turnId, params.turn_id) ?? undefined,
        availableDecisions: normalizeDecisionList(params.availableDecisions ?? params.available_decisions),
        details: {
          files,
          raw: params,
        },
        createdAt: new Date().toISOString(),
        expiresAt: null,
      };

      this.pendingApproval = {
        requestId,
        prompt,
      };
      this.publishSnapshot();
      return;
    }

    this.pushActivity({
      kind: "server_request",
      title: method,
      detail: safeStringify(params),
    });
  }

  private handleNotification(message: any): void {
    const method = String(message.method ?? message.type ?? "unknown");
    const params = message.params ?? message;

    switch (method) {
      case "thread/started":
        void this.refreshThreads().then(() => this.publishSnapshot()).catch(this.onError);
        return;

      case "turn/started":
        this.activeTurnId = readString(params.turn?.id, params.turn_id) ?? this.activeTurnId;
        this.activeTurnStatus = "inProgress";
        this.canSteer = true;
        this.pushActivity({
          kind: "turn",
          title: "Turn started",
          detail: this.activeTurnId,
          threadId: this.activeThreadId,
          turnId: this.activeTurnId,
        });
        this.publishSnapshot();
        return;

      case "turn/completed":
      case "task_complete":
        this.activeTurnId = readString(params.turn?.id, params.turn_id) ?? this.activeTurnId;
        this.activeTurnStatus =
          readString(params.turn?.status, params.status) ??
          (method === "task_complete" ? "completed" : "completed");
        this.canSteer = false;
        this.pendingApproval = null;
        this.pushActivity({
          kind: "turn",
          title: "Turn completed",
          detail: readString(params.turn?.status, params.last_agent_message),
          threadId: this.activeThreadId,
          turnId: this.activeTurnId,
        });
        void this.refreshThreads().then(() => this.readThreadIfPossible()).catch(this.onError);
        return;

      case "item/started":
        this.applyItemUpdate(params.item, "inProgress");
        return;

      case "item/completed":
        this.applyItemUpdate(params.item, "completed");
        return;

      case "item/agentMessage/delta":
      case "agent_message_delta":
        this.applyTextDelta(readString(params.itemId, params.item_id), readString(params.delta) ?? "");
        return;

      case "item/reasoning/delta":
      case "reasoning_content_delta":
      case "agent_reasoning_delta":
        this.applyReasoningDelta(readString(params.itemId, params.item_id), readString(params.delta) ?? "");
        return;

      case "thread/status/changed":
        void this.refreshThreads().then(() => this.publishSnapshot()).catch(this.onError);
        return;

      case "thread/tokenUsage/updated":
      case "token_count":
      case "serverRequest/resolved":
        if (method === "serverRequest/resolved") {
          this.pendingApproval = null;
        }
        this.pushActivity({
          kind: "event",
          title: method,
          detail: safeStringify(params),
          threadId: this.activeThreadId,
          turnId: this.activeTurnId,
        });
        this.publishSnapshot();
        return;

      default:
        this.pushActivity({
          kind: "event",
          title: method,
          detail: safeStringify(params),
          threadId: this.activeThreadId,
          turnId: this.activeTurnId,
        });
        return;
    }
  }

  private applyItemUpdate(item: any, defaultStatus: string): void {
    if (!item) return;
    const normalized = normalizeThreadItem(item, defaultStatus);
    const existing = this.itemIndex.get(normalized.id);

    if (existing) {
      Object.assign(existing, {
        ...normalized,
        text: normalized.text || existing.text,
      });
    } else {
      this.items.push(normalized);
      this.itemIndex.set(normalized.id, normalized);
    }

    this.publishSnapshot();
  }

  private applyTextDelta(itemId: string | null, delta: string): void {
    if (!itemId || !delta) return;

    const existing = this.itemIndex.get(itemId);
    if (!existing) {
      const created: ConversationItem = {
        id: itemId,
        kind: "agent_message",
        title: null,
        text: delta,
        status: "inProgress",
      };
      this.items.push(created);
      this.itemIndex.set(itemId, created);
    } else {
      existing.text = `${existing.text}${delta}`;
      existing.status = existing.status ?? "inProgress";
    }

    this.publishSnapshot();
  }

  private applyReasoningDelta(itemId: string | null, delta: string): void {
    if (!itemId || !delta) return;

    const existing = this.itemIndex.get(itemId);
    if (!existing) {
      const created: ConversationItem = {
        id: itemId,
        kind: "reasoning",
        title: "Reasoning",
        text: delta,
        status: "inProgress",
      };
      this.items.push(created);
      this.itemIndex.set(itemId, created);
    } else {
      existing.text = `${existing.text}${delta}`;
    }

    this.publishSnapshot();
  }

  private pushLocalUserMessage(text: string): void {
    const item: ConversationItem = {
      id: `local-user-${randomUUID()}`,
      kind: "user_message",
      title: null,
      text,
      status: "completed",
    };
    this.items.push(item);
    this.publishSnapshot();
  }

  private pushActivity(input: {
    kind: string;
    title: string;
    detail: string | null;
    status?: string | null;
    threadId?: string | null;
    turnId?: string | null;
  }): void {
    this.activities = [
      {
        id: randomUUID(),
        kind: input.kind,
        title: input.title,
        detail: input.detail,
        status: input.status ?? null,
        ts: new Date().toISOString(),
        threadId: input.threadId ?? null,
        turnId: input.turnId ?? null,
      },
      ...this.activities,
    ].slice(0, 80);

    this.publishSnapshot();
  }

  private readThreadIfPossible(): Promise<void> {
    if (!this.activeThreadId) {
      this.publishSnapshot();
      return Promise.resolve();
    }

    return this.readThread(this.activeThreadId);
  }

  private publishSnapshot(): void {
    const snapshot: WorkspaceSnapshot = {
      sessionId: this.sessionId,
      sessionTitle: this.sessionTitle,
      activeThreadId: this.activeThreadId,
      activeTurnId: this.activeTurnId,
      activeTurnStatus: this.activeTurnStatus,
      canSteer: this.canSteer,
      threads: this.threads,
      items: this.items,
      activities: this.activities,
      pendingApproval: this.pendingApproval?.prompt ?? null,
      updatedAt: new Date().toISOString(),
    };

    this.onMessage({
      type: "workspace.snapshot",
      eventType: EVENT_TYPES.WORKSPACE_SNAPSHOT,
      payload: snapshot,
    });
  }

  private request(method: string, params: unknown): Promise<any> {
    const id = this.nextRequestId++;
    this.sendRaw({
      id,
      method,
      params,
    });

    return new Promise((resolve, reject) => {
      this.pendingRequests.set(id, { resolve, reject });
    });
  }

  private notify(method: string, params?: unknown): void {
    this.sendRaw(params === undefined ? { method } : { method, params });
  }

  private sendRaw(message: unknown): void {
    if (!this.child?.stdin.writable) {
      throw new Error("Codex app-server stdin is not writable.");
    }

    this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }
}

function makeTextInput(text: string) {
  return {
    type: "text",
    text,
    text_elements: [],
  };
}

function normalizeThreadItem(item: any, fallbackStatus?: string): ConversationItem {
  const rawType = String(item?.type ?? "");
  const type = rawType.toLowerCase();
  const id = String(item?.id ?? randomUUID());

  if (type === "usermessage" || type === "usermessage".toLowerCase() || rawType === "userMessage") {
    const content = Array.isArray(item?.content) ? item.content : [];
    const text = content
      .map((part: any) => (typeof part?.text === "string" ? part.text : typeof part === "string" ? part : ""))
      .filter(Boolean)
      .join("\n");
    return {
      id,
      kind: "user_message",
      title: null,
      text,
      status: "completed",
    };
  }

  if (type === "agentmessage" || rawType === "agentMessage") {
    return {
      id,
      kind: "agent_message",
      title: null,
      text: typeof item?.text === "string" ? item.text : "",
      status: readString(item?.status, item?.phase) ?? fallbackStatus ?? null,
      meta: item?.phase ? { phase: item.phase } : undefined,
    };
  }

  if (type === "reasoning") {
    const summary = Array.isArray(item?.summary) ? item.summary.join("\n") : "";
    const content = Array.isArray(item?.content) ? item.content.join("\n") : "";
    return {
      id,
      kind: "reasoning",
      title: "Reasoning",
      text: [summary, content].filter(Boolean).join("\n\n"),
      status: fallbackStatus ?? null,
    };
  }

  if (type === "plan") {
    return {
      id,
      kind: "plan",
      title: "Plan",
      text: typeof item?.text === "string" ? item.text : "",
      status: fallbackStatus ?? null,
    };
  }

  if (type === "commandexecution" || rawType === "commandExecution") {
    return {
      id,
      kind: "command_execution",
      title: typeof item?.command === "string" ? item.command : "Command execution",
      text: typeof item?.aggregatedOutput === "string" ? item.aggregatedOutput : "",
      status: readString(item?.status) ?? fallbackStatus ?? null,
      meta: {
        cwd: item?.cwd,
        exitCode: item?.exitCode,
      },
    };
  }

  if (type === "filechange" || rawType === "fileChange") {
    const changes = Array.isArray(item?.changes) ? item.changes : [];
    const summary = changes
      .map((change: any) => change?.path ?? change?.filePath ?? null)
      .filter(Boolean)
      .join("\n");

    return {
      id,
      kind: "file_change",
      title: "File changes",
      text: summary,
      status: readString(item?.status) ?? fallbackStatus ?? null,
      meta: {
        changes,
      },
    };
  }

  if (type === "mcptoolcall" || type === "dynamictoolcall" || type === "collabagenttoolcall") {
    return {
      id,
      kind: "tool_call",
      title: String(item?.tool ?? item?.server ?? "Tool call"),
      text: safeStringify(item?.arguments) ?? "",
      status: readString(item?.status) ?? fallbackStatus ?? null,
      meta: item,
    };
  }

  return {
    id,
    kind: "context",
    title: rawType || "Item",
    text: safeStringify(item) ?? "",
    status: fallbackStatus ?? null,
    meta: item ?? undefined,
  };
}

function safeStringify(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === "string") return value;

  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function readString(...candidates: unknown[]): string | null {
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim()) {
      return candidate;
    }
  }

  return null;
}

function normalizeDecisionList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const decisions = value
    .map((entry) => (typeof entry === "string" ? entry : safeStringify(entry)))
    .filter((entry): entry is string => Boolean(entry));
  return decisions.length > 0 ? decisions : undefined;
}

function extractPatchFiles(changes: unknown): string[] {
  if (!changes || typeof changes !== "object") {
    return [];
  }

  return Object.keys(changes as Record<string, unknown>);
}

function mapApprovalDecision(decision: string): string {
  switch (decision) {
    case "approved":
    case "accept":
      return "approved";
    case "approved_for_session":
    case "acceptForSession":
      return "approved_for_session";
    case "abort":
    case "cancel":
      return "abort";
    case "denied":
    case "decline":
    case "reject":
      return "denied";
    default:
      return decision;
  }
}
