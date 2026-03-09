# Codex Remote - reconstructed from dump

FILE: .env.example

```bash
ADAPTER_MODE=fake
CODEX_REMOTE_TOKEN=your_token_here
PORT=8787
HOST=0.0.0.0
SESSION_ID=main
INITIAL_TASK=Refactor auth layer
CODEX_COMMAND=codex
CODEX_ARGS=
CODEX_CWD=
MAX_LOG_ENTRIES=500
AUDIT_LOG_PATH=.codex-remote/audit.log

```

FILE: .gitignore

```gitignore
.DS_Store
node_modules
dist
.codex-remote
packages/codex-protocol/src/generated
packages/codex-protocol/schemas

```

FILE: README.md

```md
# Codex Remote

Reconstructed from the conversation dump into a file-by-file monorepo.

## Workspace

- `apps/host` - local bridge that runs on the home machine
- `apps/client` - phone-first PWA client
- `packages/shared` - protocol and domain contracts
- `packages/codex-protocol` - local schema-lock wrapper for generated Codex app-server types

## Suggested flow

1. Run fake mode first.
2. Confirm the phone UI works.
3. Switch to `codex-app-server` mode.
4. Generate local Codex schemas into `packages/codex-protocol`.

## Notes

`apps/client/index.html`, `.env.example`, `.gitignore`, and this README were added as minimal inferred bootstrap files because they were not explicitly emitted in the dump, but the repo needs them.

```

FILE: apps/client/index.html

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Codex Remote</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>

```

FILE: apps/client/package.json

```json
{
  "name": "@codex-remote/client",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "tsc -p tsconfig.json && vite build"
  },
  "dependencies": {
    "@codex-remote/shared": "workspace:*",
    "react": "^19.0.0",
    "react-dom": "^19.0.0"
  },
  "devDependencies": {
    "@types/react": "^19.0.10",
    "@types/react-dom": "^19.0.4",
    "@vitejs/plugin-react": "^4.3.4",
    "typescript": "^5.8.2",
    "vite": "^6.2.1"
  }
}

```

FILE: apps/client/src/App.tsx

```tsx
import { useEffect, useMemo, useReducer } from "react";
import { RemoteSocket } from "./api/websocket";
import { ApprovalCard } from "./components/ApprovalCard";
import { InstructionBox } from "./components/InstructionBox";
import { LogStream } from "./components/LogStream";
import { SessionStatus } from "./components/SessionStatus";
import { initialState, reduceState } from "./store/sessionStore";
import type { ClientMessage } from "@codex-remote/shared";

const TOKEN = localStorage.getItem("codex_remote_token") || "";
const HOST = localStorage.getItem("codex_remote_host") || window.location.hostname || "localhost";
const PORT = localStorage.getItem("codex_remote_port") || "8787";
const SESSION_ID = localStorage.getItem("codex_remote_session") || "main";
const CLIENT_ID = localStorage.getItem("codex_remote_client_id") || crypto.randomUUID();

localStorage.setItem("codex_remote_client_id", CLIENT_ID);

export function App() {
  const [state, dispatch] = useReducer(reduceState, {
    ...initialState,
    sessionId: SESSION_ID,
  });

  const socket = useMemo(() => {
    const url = `ws://${HOST}:${PORT}/ws?token=${encodeURIComponent(TOKEN)}`;

    return new RemoteSocket(
      url,
      (message) => dispatch(message),
      () => {
        dispatch({
          type: "session.state",
          eventType: "system.connected" as any,
          payload: {
            sessionId: SESSION_ID,
            status: state.status,
            updatedAt: new Date().toISOString(),
            currentTask: state.currentTask,
          },
        });
      },
    );
  }, []);

  useEffect(() => {
    socket.connect();

    const attach: ClientMessage = {
      type: "session.attach",
      sessionId: SESSION_ID,
      authToken: TOKEN,
      clientId: CLIENT_ID,
    };

    const t = setTimeout(() => {
      try {
        socket.send(attach);
      } catch {}
    }, 300);

    return () => {
      clearTimeout(t);
      socket.disconnect();
    };
  }, [socket]);

  const send = (message: ClientMessage) => socket.send(message);

  return (
    <main className="app">
      <header className="hero">
        <h1>Codex Remote</h1>
        <div className="muted">
          {HOST}:{PORT}
        </div>
      </header>

      <SessionStatus status={state.status} currentTask={state.currentTask} />

      <ApprovalCard
        approval={state.pendingApproval}
        onApprove={(approvalId) =>
          send({
            type: "approval.approve",
            sessionId: state.sessionId,
            approvalId,
            clientId: CLIENT_ID,
          })
        }
        onReject={(approvalId) =>
          send({
            type: "approval.reject",
            sessionId: state.sessionId,
            approvalId,
            clientId: CLIENT_ID,
            reason: "Rejected from mobile console",
          })
        }
      />

      <InstructionBox
        onSend={(instruction) =>
          send({
            type: "instruction.send",
            sessionId: state.sessionId,
            instruction,
            clientId: CLIENT_ID,
          })
        }
      />

      <section className="card">
        <div className="actions">
          <button
            className="secondary"
            onClick={() =>
              send({
                type: "session.stop",
                sessionId: state.sessionId,
                clientId: CLIENT_ID,
              })
            }
          >
            Stop
          </button>
        </div>
      </section>

      <LogStream logs={state.logs} />
    </main>
  );
}

```

FILE: apps/client/src/api/websocket.ts

```ts
import type { ClientMessage, ServerMessage } from "@codex-remote/shared";

export class RemoteSocket {
  private ws: WebSocket | null = null;

  constructor(
    private readonly url: string,
    private readonly onMessage: (message: ServerMessage) => void,
    private readonly onOpen?: () => void,
    private readonly onClose?: () => void,
  ) {}

  connect(): void {
    this.ws = new WebSocket(this.url);

    this.ws.onopen = () => {
      this.onOpen?.();
    };

    this.ws.onmessage = (event) => {
      const message = JSON.parse(event.data as string) as ServerMessage;
      this.onMessage(message);
    };

    this.ws.onclose = () => {
      this.onClose?.();
    };
  }

  send(message: ClientMessage): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error("Socket is not connected.");
    }

    this.ws.send(JSON.stringify(message));
  }

  disconnect(): void {
    this.ws?.close();
  }
}

```

FILE: apps/client/src/components/ApprovalCard.tsx

```tsx
import type { ApprovalRequest } from "@codex-remote/shared";

interface Props {
  approval: ApprovalRequest | null;
  onApprove: (approvalId: string) => void;
  onReject: (approvalId: string) => void;
}

export function ApprovalCard({ approval, onApprove, onReject }: Props) {
  if (!approval) {
    return (
      <section className="card">
        <div className="label">Approval</div>
        <div className="muted">No pending approval.</div>
      </section>
    );
  }

  return (
    <section className="card">
      <div className="label">Approval required</div>
      <h3>{approval.title}</h3>
      <p>{approval.summary}</p>

      {approval.details?.files?.length ? (
        <div className="muted">Files: {approval.details.files.join(", ")}</div>
      ) : null}

      {approval.details?.diffPreview ? <pre className="diff">{approval.details.diffPreview}</pre> : null}

      <div className="actions">
        <button onClick={() => onApprove(approval.id)}>Approve</button>
        <button className="secondary" onClick={() => onReject(approval.id)}>
          Reject
        </button>
      </div>
    </section>
  );
}

```

FILE: apps/client/src/components/InstructionBox.tsx

```tsx
import { useState } from "react";

export function InstructionBox({ onSend }: { onSend: (text: string) => void }) {
  const [value, setValue] = useState("");

  return (
    <section className="card">
      <div className="label">Instruction</div>
      <textarea
        value={value}
        onChange={(e) => setValue(e.target.value)}
        rows={4}
        placeholder="Send a follow-up instruction..."
      />
      <div className="actions">
        <button
          onClick={() => {
            const text = value.trim();
            if (!text) return;
            onSend(text);
            setValue("");
          }}
        >
          Send
        </button>
      </div>
    </section>
  );
}

```

FILE: apps/client/src/components/LogStream.tsx

```tsx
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

```

FILE: apps/client/src/components/SessionStatus.tsx

```tsx
import type { SessionStatus as Status } from "@codex-remote/shared";

export function SessionStatus({ status, currentTask }: { status: Status; currentTask: string | null }) {
  return (
    <section className="card">
      <div className="label">Status</div>
      <div className="status">{status}</div>
      <div className="muted">{currentTask ?? "No active task"}</div>
    </section>
  );
}

```

FILE: apps/client/src/main.tsx

```tsx
import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./App";
import "./styles.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

```

FILE: apps/client/src/store/sessionStore.ts

```ts
import type { ApprovalRequest, LogEntry, ServerMessage, SessionStatus } from "@codex-remote/shared";

export interface ClientState {
  sessionId: string;
  status: SessionStatus;
  currentTask: string | null;
  logs: LogEntry[];
  pendingApproval: ApprovalRequest | null;
  connected: boolean;
}

export const initialState: ClientState = {
  sessionId: "main",
  status: "idle",
  currentTask: null,
  logs: [],
  pendingApproval: null,
  connected: false,
};

export function reduceState(state: ClientState, message: ServerMessage): ClientState {
  switch (message.type) {
    case "session.snapshot":
      return {
        ...state,
        sessionId: message.payload.session.id,
        status: message.payload.session.status,
        currentTask: message.payload.session.currentTask,
        logs: message.payload.logs,
        pendingApproval: message.payload.pendingApproval,
      };

    case "session.state":
      return {
        ...state,
        sessionId: message.payload.sessionId,
        status: message.payload.status,
        currentTask: message.payload.currentTask,
      };

    case "session.output":
      return {
        ...state,
        logs: [...state.logs, message.payload.entry].slice(-500),
      };

    case "approval.request":
      return {
        ...state,
        pendingApproval: message.payload.approval,
      };

    case "approval.resolved":
      return {
        ...state,
        pendingApproval:
          state.pendingApproval?.id === message.payload.resolution.approvalId
            ? null
            : state.pendingApproval,
      };

    default:
      return state;
  }
}

```

FILE: apps/client/src/styles.css

```css
:root {
  color-scheme: dark;
  font-family: Inter, ui-sans-serif, system-ui, sans-serif;
  background: #0a0a0a;
  color: #f5f5f5;
}

* {
  box-sizing: border-box;
}

body {
  margin: 0;
  background: #0a0a0a;
}

.app {
  padding: 16px;
  max-width: 720px;
  margin: 0 auto;
}

.hero {
  margin-bottom: 16px;
}

.card {
  background: #151515;
  border: 1px solid #252525;
  border-radius: 16px;
  padding: 14px;
  margin-bottom: 12px;
}

.label {
  font-size: 12px;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: #9a9a9a;
  margin-bottom: 8px;
}

.status {
  font-size: 24px;
  font-weight: 700;
}

.muted {
  color: #a3a3a3;
}

.logs {
  max-height: 50vh;
  overflow: auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.log {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  white-space: pre-wrap;
  word-break: break-word;
}

.log-ts {
  color: #7c7c7c;
  margin-right: 8px;
}

.diff {
  overflow: auto;
  white-space: pre-wrap;
  background: #0d0d0d;
  border-radius: 12px;
  padding: 12px;
  border: 1px solid #262626;
}

.actions {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}

button,
textarea {
  font: inherit;
}

button {
  appearance: none;
  border: 0;
  border-radius: 12px;
  padding: 12px 16px;
  background: #ffffff;
  color: #000;
  font-weight: 700;
}

button.secondary {
  background: #2a2a2a;
  color: #fff;
}

textarea {
  width: 100%;
  margin-bottom: 10px;
  background: #0d0d0d;
  color: #fff;
  border: 1px solid #262626;
  border-radius: 12px;
  padding: 12px;
}

```

FILE: apps/client/tsconfig.json

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "jsx": "react-jsx",
    "outDir": "dist",
    "rootDir": "src",
    "lib": ["ES2022", "DOM", "DOM.Iterable"]
  },
  "include": ["src/**/*.ts", "src/**/*.tsx"]
}

```

FILE: apps/client/vite.config.ts

```ts
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    host: "0.0.0.0",
    port: 4173,
  },
});

```

FILE: apps/host/package.json

```json
{
  "name": "@codex-remote/host",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "tsx watch src/index.ts",
    "start": "node dist/index.js",
    "build": "tsc -p tsconfig.json"
  },
  "dependencies": {
    "@codex-remote/shared": "workspace:*",
    "ws": "^8.18.1"
  },
  "devDependencies": {
    "@types/node": "^22.13.10",
    "@types/ws": "^8.5.14",
    "tsx": "^4.19.3",
    "typescript": "^5.8.2"
  }
}

```

FILE: apps/host/src/adapters/agentAdapter.ts

```ts
import type { ApprovalRequest, LogEntry } from "@codex-remote/shared";

export type AgentEvent =
  | {
      type: "agent.started";
      payload: {
        sessionId: string;
        task: string | null;
        ts: string;
      };
    }
  | {
      type: "agent.output";
      payload: {
        sessionId: string;
        entry: LogEntry;
      };
    }
  | {
      type: "agent.approval_required";
      payload: {
        sessionId: string;
        approval: ApprovalRequest;
      };
    }
  | {
      type: "agent.completed";
      payload: {
        sessionId: string;
        ts: string;
      };
    }
  | {
      type: "agent.failed";
      payload: {
        sessionId: string;
        message: string;
        code?: string;
        details?: unknown;
        ts: string;
      };
    }
  | {
      type: "agent.stopped";
      payload: {
        sessionId: string;
        ts: string;
      };
    };

export interface StartSessionInput {
  sessionId: string;
  task?: string;
}

export interface AgentAdapter {
  startSession(input: StartSessionInput): Promise<void>;
  sendInstruction(sessionId: string, instruction: string): Promise<void>;
  approve(sessionId: string, approvalId: string): Promise<void>;
  reject(sessionId: string, approvalId: string, reason?: string): Promise<void>;
  stop(sessionId: string): Promise<void>;
  onEvent(listener: (event: AgentEvent) => void): () => void;
}

```

FILE: apps/host/src/adapters/codexAppServerAdapter.ts

```ts
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import type { ApprovalRequest, LogEntry } from "@codex-remote/shared";
import type { AgentAdapter, AgentEvent, StartSessionInput } from "./agentAdapter";

interface CodexAppServerAdapterOptions {
  codexCommand?: string;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
}

interface PendingRpcRequest {
  resolve: (value: unknown) => void;
  reject: (reason?: unknown) => void;
}

export class CodexAppServerAdapter implements AgentAdapter {
  private readonly emitter = new EventEmitter();
  private readonly codexCommand: string;
  private readonly cwd?: string;
  private readonly env?: NodeJS.ProcessEnv;

  private child: ChildProcessWithoutNullStreams | null = null;
  private sessionId: string | null = null;
  private threadId: string | null = null;
  private requestMap = new Map<string, PendingRpcRequest>();
  private stdoutBuffer = "";

  constructor(options: CodexAppServerAdapterOptions = {}) {
    this.codexCommand = options.codexCommand ?? "codex";
    this.cwd = options.cwd;
    this.env = options.env;
  }

  async startSession(input: StartSessionInput): Promise<void> {
    if (this.child) {
      throw new Error("Codex App Server already running.");
    }

    this.sessionId = input.sessionId;

    this.child = spawn(this.codexCommand, ["app-server", "--listen", "stdio://"], {
      cwd: this.cwd,
      env: {
        ...process.env,
        ...this.env,
      },
      stdio: "pipe",
    });

    this.child.stdout.on("data", (chunk: Buffer) => {
      this.handleStdout(chunk.toString("utf8"));
    });

    this.child.stderr.on("data", (chunk: Buffer) => {
      this.emitLog("stderr", chunk.toString("utf8"));
    });

    this.child.on("error", (error) => {
      this.emit({
        type: "agent.failed",
        payload: {
          sessionId: input.sessionId,
          message: error.message,
          details: { stack: error.stack },
          ts: new Date().toISOString(),
        },
      });
      this.cleanup();
    });

    this.child.on("close", (code) => {
      const sessionId = this.sessionId ?? input.sessionId;

      if (code === 0) {
        this.emit({
          type: "agent.completed",
          payload: {
            sessionId,
            ts: new Date().toISOString(),
          },
        });
      } else {
        this.emit({
          type: "agent.failed",
          payload: {
            sessionId,
            message: `App Server exited with code ${code ?? "unknown"}.`,
            code: code == null ? undefined : String(code),
            ts: new Date().toISOString(),
          },
        });
      }

      this.cleanup();
    });

    this.emit({
      type: "agent.started",
      payload: {
        sessionId: input.sessionId,
        task: input.task ?? null,
        ts: new Date().toISOString(),
      },
    });

    const startResult = await this.rpc("thread/start", {
      cwd: this.cwd,
    });

    const threadId =
      typeof startResult === "object" &&
      startResult !== null &&
      "thread_id" in startResult &&
      typeof (startResult as any).thread_id === "string"
        ? (startResult as any).thread_id
        : input.sessionId;

    this.threadId = threadId;

    if (input.task?.trim()) {
      await this.rpc("thread/input", {
        thread_id: this.threadId,
        input: input.task.trim(),
      });
    }
  }

  async sendInstruction(sessionId: string, instruction: string): Promise<void> {
    this.ensureSession(sessionId);
    this.ensureThread();

    await this.rpc("thread/input", {
      thread_id: this.threadId,
      input: instruction,
    });
  }

  async approve(sessionId: string, approvalId: string): Promise<void> {
    this.ensureSession(sessionId);
    this.ensureThread();

    await this.rpc("thread/approve", {
      thread_id: this.threadId,
      approval_id: approvalId,
      decision: "approve",
    });
  }

  async reject(sessionId: string, approvalId: string, reason?: string): Promise<void> {
    this.ensureSession(sessionId);
    this.ensureThread();

    await this.rpc("thread/approve", {
      thread_id: this.threadId,
      approval_id: approvalId,
      decision: "reject",
      reason,
    });
  }

  async stop(sessionId: string): Promise<void> {
    this.ensureSession(sessionId);
    if (this.threadId) {
      await this.rpc("thread/stop", {
        thread_id: this.threadId,
      }).catch(() => {});
    }
    this.child?.kill("SIGTERM");
  }

  onEvent(listener: (event: AgentEvent) => void): () => void {
    this.emitter.on("event", listener);
    return () => this.emitter.off("event", listener);
  }

  private emit(event: AgentEvent): void {
    this.emitter.emit("event", event);
  }

  private emitLog(stream: "stdout" | "stderr" | "system", chunk: string): void {
    const sessionId = this.sessionId;
    if (!sessionId) return;

    const lines = chunk
      .split(/\r?\n/)
      .map((line) => line.trimEnd())
      .filter(Boolean);

    for (const line of lines) {
      const entry: LogEntry = {
        id: randomUUID(),
        ts: new Date().toISOString(),
        stream,
        line,
      };

      this.emit({
        type: "agent.output",
        payload: {
          sessionId,
          entry,
        },
      });
    }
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
        this.emitLog("system", line);
        continue;
      }

      if (message.id && this.requestMap.has(message.id)) {
        const pending = this.requestMap.get(message.id)!;
        this.requestMap.delete(message.id);

        if (message.error) {
          pending.reject(new Error(message.error.message ?? "RPC request failed."));
        } else {
          pending.resolve(message.result);
        }
        continue;
      }

      this.handleNotification(message);
    }
  }

  private handleNotification(message: any): void {
    const sessionId = this.sessionId;
    if (!sessionId) return;

    const method = message.method ?? message.type ?? "unknown";
    const params = message.params ?? message.payload ?? {};

    this.emitLog("system", `[rpc] ${method}`);

    if (method.includes("approval")) {
      const approvalId = params.approval_id ?? params.id ?? randomUUID();

      const approval: ApprovalRequest = {
        id: String(approvalId),
        kind: "unknown",
        title: params.title ?? "Approval required",
        summary: params.summary ?? params.message ?? method,
        details: {
          raw: params,
          files: Array.isArray(params.files) ? params.files : undefined,
          diffPreview: typeof params.diff === "string" ? params.diff : undefined,
          command: typeof params.command === "string" ? params.command : undefined,
        },
        createdAt: new Date().toISOString(),
        expiresAt: null,
      };

      this.emit({
        type: "agent.approval_required",
        payload: {
          sessionId,
          approval,
        },
      });

      return;
    }

    if (method.includes("completed") || method.includes("done")) {
      this.emit({
        type: "agent.completed",
        payload: {
          sessionId,
          ts: new Date().toISOString(),
        },
      });
      return;
    }

    if (typeof params.message === "string") {
      this.emitLog("stdout", params.message);
    }
  }

  private rpc(method: string, params: Record<string, unknown>): Promise<unknown> {
    if (!this.child) {
      throw new Error("App Server process is not running.");
    }

    const id = randomUUID();
    const payload = {
      id,
      method,
      params,
    };

    return new Promise((resolve, reject) => {
      this.requestMap.set(id, { resolve, reject });
      this.child!.stdin.write(`${JSON.stringify(payload)}\n`);
    });
  }

  private ensureSession(sessionId: string): void {
    if (!this.sessionId || this.sessionId !== sessionId) {
      throw new Error(`Session ${sessionId} is not active.`);
    }
  }

  private ensureThread(): void {
    if (!this.threadId) {
      throw new Error("No active Codex thread.");
    }
  }

  private cleanup(): void {
    for (const pending of this.requestMap.values()) {
      pending.reject(new Error("App Server shut down."));
    }
    this.requestMap.clear();
    this.child = null;
    this.sessionId = null;
    this.threadId = null;
    this.stdoutBuffer = "";
  }
}

```

FILE: apps/host/src/adapters/codexCliAdapter.ts

```ts
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import type { ApprovalKind, ApprovalRequest, LogEntry } from "@codex-remote/shared";
import type { AgentAdapter, AgentEvent, StartSessionInput } from "./agentAdapter";

interface PendingApprovalController {
  approval: ApprovalRequest;
  resolve: (decision: "approved" | "rejected", reason?: string) => void;
}

interface CodexCliAdapterOptions {
  codexCommand?: string;
  codexArgs?: string[];
  cwd?: string;
  env?: NodeJS.ProcessEnv;
}

export class CodexCliAdapter implements AgentAdapter {
  private readonly emitter = new EventEmitter();
  private readonly codexCommand: string;
  private readonly codexArgs: string[];
  private readonly cwd?: string;
  private readonly env?: NodeJS.ProcessEnv;

  private child: ChildProcessWithoutNullStreams | null = null;
  private activeSessionId: string | null = null;
  private pendingApproval: PendingApprovalController | null = null;

  constructor(options: CodexCliAdapterOptions = {}) {
    this.codexCommand = options.codexCommand ?? "codex";
    this.codexArgs = options.codexArgs ?? [];
    this.cwd = options.cwd;
    this.env = options.env;
  }

  async startSession(input: StartSessionInput): Promise<void> {
    if (this.child) {
      throw new Error("Codex process already running.");
    }

    this.activeSessionId = input.sessionId;

    const args = [...this.codexArgs];
    if (input.task?.trim()) {
      args.push(input.task.trim());
    }

    this.child = spawn(this.codexCommand, args, {
      cwd: this.cwd,
      env: {
        ...process.env,
        ...this.env,
      },
      stdio: "pipe",
    });

    this.emit({
      type: "agent.started",
      payload: {
        sessionId: input.sessionId,
        task: input.task ?? null,
        ts: new Date().toISOString(),
      },
    });

    this.child.stdout.on("data", (chunk: Buffer) => {
      this.handleOutput("stdout", chunk.toString("utf8"));
    });

    this.child.stderr.on("data", (chunk: Buffer) => {
      this.handleOutput("stderr", chunk.toString("utf8"));
    });

    this.child.on("error", (error) => {
      this.emit({
        type: "agent.failed",
        payload: {
          sessionId: input.sessionId,
          message: error.message,
          details: { stack: error.stack },
          ts: new Date().toISOString(),
        },
      });

      this.cleanup();
    });

    this.child.on("close", (code, signal) => {
      const sessionId = this.activeSessionId ?? input.sessionId;

      if (signal) {
        this.emit({
          type: "agent.stopped",
          payload: {
            sessionId,
            ts: new Date().toISOString(),
          },
        });
      } else if (code === 0) {
        this.emit({
          type: "agent.completed",
          payload: {
            sessionId,
            ts: new Date().toISOString(),
          },
        });
      } else {
        this.emit({
          type: "agent.failed",
          payload: {
            sessionId,
            message: `Codex exited with code ${code ?? "unknown"}.`,
            code: code == null ? undefined : String(code),
            ts: new Date().toISOString(),
          },
        });
      }

      this.cleanup();
    });
  }

  async sendInstruction(sessionId: string, instruction: string): Promise<void> {
    this.ensureSession(sessionId);
    this.ensureChild();

    this.child!.stdin.write(`${instruction.trim()}\n`);
  }

  async approve(sessionId: string, approvalId: string): Promise<void> {
    this.ensureSession(sessionId);

    if (!this.pendingApproval || this.pendingApproval.approval.id !== approvalId) {
      throw new Error(`No matching pending approval for ${approvalId}.`);
    }

    const controller = this.pendingApproval;
    this.pendingApproval = null;
    controller.resolve("approved");
  }

  async reject(sessionId: string, approvalId: string, reason?: string): Promise<void> {
    this.ensureSession(sessionId);

    if (!this.pendingApproval || this.pendingApproval.approval.id !== approvalId) {
      throw new Error(`No matching pending approval for ${approvalId}.`);
    }

    const controller = this.pendingApproval;
    this.pendingApproval = null;
    controller.resolve("rejected", reason);
  }

  async stop(sessionId: string): Promise<void> {
    this.ensureSession(sessionId);
    this.ensureChild();

    this.child!.kill("SIGTERM");
  }

  onEvent(listener: (event: AgentEvent) => void): () => void {
    this.emitter.on("event", listener);
    return () => {
      this.emitter.off("event", listener);
    };
  }

  private emit(event: AgentEvent): void {
    this.emitter.emit("event", event);
  }

  private handleOutput(stream: "stdout" | "stderr", rawText: string): void {
    const sessionId = this.activeSessionId;
    if (!sessionId) return;

    const lines = rawText
      .split(/\r?\n/)
      .map((line) => line.trimEnd())
      .filter((line) => line.length > 0);

    for (const line of lines) {
      const logEntry: LogEntry = {
        id: randomUUID(),
        ts: new Date().toISOString(),
        stream,
        line,
      };

      this.emit({
        type: "agent.output",
        payload: {
          sessionId,
          entry: logEntry,
        },
      });

      const approval = this.parseApprovalRequest(line);
      if (approval && !this.pendingApproval) {
        this.pauseForApproval(sessionId, approval).catch((error: unknown) => {
          this.emit({
            type: "agent.failed",
            payload: {
              sessionId,
              message: error instanceof Error ? error.message : "Approval loop failed.",
              details: error,
              ts: new Date().toISOString(),
            },
          });
        });
      }
    }
  }

  private parseApprovalRequest(line: string): ApprovalRequest | null {
    const lower = line.toLowerCase();

    if (!lower.includes("[approval]")) {
      return null;
    }

    const kind = this.inferApprovalKind(lower);
    const title = line.replace(/\[approval\]\s*/i, "").trim() || "Approval required";

    return {
      id: randomUUID(),
      kind,
      title,
      summary: title,
      details: {
        raw: { line },
      },
      createdAt: new Date().toISOString(),
      expiresAt: null,
    };
  }

  private inferApprovalKind(line: string): ApprovalKind {
    if (line.includes("patch")) return "patch_apply";
    if (line.includes("write")) return "file_write";
    if (line.includes("delete") || line.includes("remove") || line.includes("rm ")) {
      return "destructive_action";
    }
    if (line.includes("command") || line.includes("run")) return "command_execute";
    return "unknown";
  }

  private async pauseForApproval(sessionId: string, approval: ApprovalRequest): Promise<void> {
    this.ensureChild();

    const decision = await new Promise<{ decision: "approved" | "rejected"; reason?: string }>(
      (resolve) => {
        this.pendingApproval = {
          approval,
          resolve: (decision, reason) => resolve({ decision, reason }),
        };

        this.emit({
          type: "agent.approval_required",
          payload: {
            sessionId,
            approval,
          },
        });
      },
    );

    if (decision.decision === "approved") {
      this.child!.stdin.write("yes\n");
      return;
    }

    this.child!.stdin.write("no\n");
    if (decision.reason?.trim()) {
      this.child!.stdin.write(`${decision.reason.trim()}\n`);
    }
  }

  private ensureChild(): void {
    if (!this.child) {
      throw new Error("Codex process is not running.");
    }
  }

  private ensureSession(sessionId: string): void {
    if (!this.activeSessionId || this.activeSessionId !== sessionId) {
      throw new Error(`Session ${sessionId} is not active.`);
    }
  }

  private cleanup(): void {
    this.pendingApproval = null;
    this.child = null;
    this.activeSessionId = null;
  }
}

```

FILE: apps/host/src/adapters/codexRpcParser.ts

```ts
export interface ParsedApprovalEvent {
  approvalId: string;
  title: string;
  summary: string;
  files?: string[];
  diffPreview?: string;
  command?: string;
  raw: unknown;
}

export interface ParsedOutputEvent {
  message: string;
}

export interface ParsedCompletionEvent {
  done: boolean;
}

export function isRpcResponse(message: any): boolean {
  return !!message && typeof message === "object" && "id" in message;
}

export function extractApprovalEvent(message: any): ParsedApprovalEvent | null {
  const method = message?.method ?? message?.type ?? "";
  const params = message?.params ?? message?.payload ?? {};

  if (!String(method).toLowerCase().includes("approval")) {
    return null;
  }

  return {
    approvalId: String(params.approval_id ?? params.id ?? "unknown"),
    title: params.title ?? "Approval required",
    summary: params.summary ?? params.message ?? String(method),
    files: Array.isArray(params.files) ? params.files : undefined,
    diffPreview: typeof params.diff === "string" ? params.diff : undefined,
    command: typeof params.command === "string" ? params.command : undefined,
    raw: params,
  };
}

export function extractOutputEvent(message: any): ParsedOutputEvent | null {
  const params = message?.params ?? message?.payload ?? {};
  if (typeof params.message !== "string") return null;
  return { message: params.message };
}

export function extractCompletionEvent(message: any): ParsedCompletionEvent | null {
  const method = String(message?.method ?? message?.type ?? "").toLowerCase();
  if (method.includes("completed") || method.includes("done")) {
    return { done: true };
  }
  return null;
}

```

FILE: apps/host/src/adapters/fakeAgentAdapter.ts

```ts
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import type { ApprovalRequest, LogEntry } from "@codex-remote/shared";
import type { AgentAdapter, AgentEvent, StartSessionInput } from "./agentAdapter";

export class FakeAgentAdapter implements AgentAdapter {
  private readonly emitter = new EventEmitter();
  private sessionId: string | null = null;
  private timers = new Set<NodeJS.Timeout>();
  private pendingApproval: ApprovalRequest | null = null;

  async startSession(input: StartSessionInput): Promise<void> {
    if (this.sessionId) {
      throw new Error("Fake session already running.");
    }

    this.sessionId = input.sessionId;

    this.emit({
      type: "agent.started",
      payload: {
        sessionId: input.sessionId,
        task: input.task ?? "Fake task",
        ts: new Date().toISOString(),
      },
    });

    this.queueLog("stdout", `Starting fake agent for: ${input.task ?? "no task provided"}`, 100);
    this.queueLog("stdout", "Scanning files...", 500);
    this.queueLog("stdout", "Drafting patch...", 1100);

    const approvalTimer = setTimeout(() => {
      if (!this.sessionId) return;

      this.pendingApproval = {
        id: randomUUID(),
        kind: "patch_apply",
        title: "Apply patch to src/auth.ts",
        summary: "Fake adapter wants approval to modify 2 files.",
        details: {
          files: ["src/auth.ts", "src/session.ts"],
          diffPreview: [
            "--- a/src/auth.ts",
            "+++ b/src/auth.ts",
            "@@ -1,3 +1,6 @@",
            "+ export function isAuthorized() {",
            "+   return true;",
            "+ }",
          ].join("\n"),
        },
        createdAt: new Date().toISOString(),
        expiresAt: null,
      };

      this.emit({
        type: "agent.approval_required",
        payload: {
          sessionId: this.sessionId,
          approval: this.pendingApproval,
        },
      });
    }, 1700);

    this.timers.add(approvalTimer);
  }

  async sendInstruction(sessionId: string, instruction: string): Promise<void> {
    this.ensureSession(sessionId);

    this.emitLog("system", `Instruction received: ${instruction}`);

    const t = setTimeout(() => {
      if (!this.sessionId) return;
      this.emitLog("stdout", `Processed instruction: ${instruction}`);
    }, 300);

    this.timers.add(t);
  }

  async approve(sessionId: string, approvalId: string): Promise<void> {
    this.ensureSession(sessionId);

    if (!this.pendingApproval || this.pendingApproval.id !== approvalId) {
      throw new Error("No matching fake approval.");
    }

    this.pendingApproval = null;
    this.emitLog("system", "Approval accepted.");

    const t1 = setTimeout(() => {
      if (!this.sessionId) return;
      this.emitLog("stdout", "Applying patch...");
    }, 250);

    const t2 = setTimeout(() => {
      if (!this.sessionId) return;
      this.emit({
        type: "agent.completed",
        payload: {
          sessionId,
          ts: new Date().toISOString(),
        },
      });
      this.cleanup();
    }, 900);

    this.timers.add(t1);
    this.timers.add(t2);
  }

  async reject(sessionId: string, approvalId: string, reason?: string): Promise<void> {
    this.ensureSession(sessionId);

    if (!this.pendingApproval || this.pendingApproval.id !== approvalId) {
      throw new Error("No matching fake approval.");
    }

    this.pendingApproval = null;
    this.emitLog("system", `Approval rejected${reason ? `: ${reason}` : "."}`);

    const t = setTimeout(() => {
      if (!this.sessionId) return;
      this.emit({
        type: "agent.failed",
        payload: {
          sessionId,
          message: "Fake run aborted after rejection.",
          ts: new Date().toISOString(),
        },
      });
      this.cleanup();
    }, 500);

    this.timers.add(t);
  }

  async stop(sessionId: string): Promise<void> {
    this.ensureSession(sessionId);

    this.emit({
      type: "agent.stopped",
      payload: {
        sessionId,
        ts: new Date().toISOString(),
      },
    });

    this.cleanup();
  }

  onEvent(listener: (event: AgentEvent) => void): () => void {
    this.emitter.on("event", listener);
    return () => this.emitter.off("event", listener);
  }

  private emit(event: AgentEvent): void {
    this.emitter.emit("event", event);
  }

  private emitLog(stream: "stdout" | "stderr" | "system", line: string): void {
    if (!this.sessionId) return;

    const entry: LogEntry = {
      id: randomUUID(),
      ts: new Date().toISOString(),
      stream,
      line,
    };

    this.emit({
      type: "agent.output",
      payload: {
        sessionId: this.sessionId,
        entry,
      },
    });
  }

  private queueLog(stream: "stdout" | "stderr" | "system", line: string, delay: number): void {
    const t = setTimeout(() => this.emitLog(stream, line), delay);
    this.timers.add(t);
  }

  private ensureSession(sessionId: string): void {
    if (!this.sessionId || this.sessionId !== sessionId) {
      throw new Error(`Session ${sessionId} is not active.`);
    }
  }

  private cleanup(): void {
    for (const timer of this.timers) {
      clearTimeout(timer);
    }
    this.timers.clear();
    this.pendingApproval = null;
    this.sessionId = null;
  }
}

```

FILE: apps/host/src/config.ts

```ts
export interface HostConfig {
  port: number;
  host: string;
  authToken?: string;
  adapterMode: "fake" | "codex-cli" | "codex-app-server";
  codexCommand: string;
  codexArgs: string[];
  codexCwd?: string;
  maxLogEntries: number;
  initialSessionId: string;
  initialTask?: string;
  auditLogPath: string;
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
    port: parseNumber(process.env.PORT, 8787),
    host: process.env.HOST?.trim() || "0.0.0.0",
    authToken: process.env.CODEX_REMOTE_TOKEN?.trim() || undefined,
    adapterMode: rawMode === "fake" || rawMode === "codex-app-server" ? rawMode : "codex-cli",
    codexCommand: process.env.CODEX_COMMAND?.trim() || "codex",
    codexArgs: parseArgs(process.env.CODEX_ARGS),
    codexCwd: process.env.CODEX_CWD?.trim() || undefined,
    maxLogEntries: parseNumber(process.env.MAX_LOG_ENTRIES, 500),
    initialSessionId: process.env.SESSION_ID?.trim() || "main",
    initialTask: process.env.INITIAL_TASK?.trim() || undefined,
    auditLogPath: process.env.AUDIT_LOG_PATH?.trim() || ".codex-remote/audit.log",
  };
}

```

FILE: apps/host/src/index.ts

```ts
import { AuthService } from "./server/auth";
import { createRemoteWebSocketServer } from "./server/websocket";
import { createHttpServer } from "./server/http";
import { loadConfig } from "./config";
import { CodexCliAdapter } from "./adapters/codexCliAdapter";
import { SessionManager } from "./session/sessionManager";
import { FakeAgentAdapter } from "./adapters/fakeAgentAdapter";
import { AuditStore } from "./storage/auditStore";
import { CodexAppServerAdapter } from "./adapters/codexAppServerAdapter";

async function main(): Promise<void> {
  const config = loadConfig();

  const authService = new AuthService(config.authToken);
  const auditStore = new AuditStore(config.auditLogPath);

  const adapter =
    config.adapterMode === "fake"
      ? new FakeAgentAdapter()
      : config.adapterMode === "codex-app-server"
        ? new CodexAppServerAdapter({
            codexCommand: config.codexCommand,
            cwd: config.codexCwd,
          })
        : new CodexCliAdapter({
            codexCommand: config.codexCommand,
            codexArgs: config.codexArgs,
            cwd: config.codexCwd,
          });

  const sessionManager = new SessionManager({
    adapter,
    maxLogEntries: config.maxLogEntries,
    auditStore,
  });

  sessionManager.init();

  const wsServer = createRemoteWebSocketServer({
    sessionManager,
    authService,
  });

  const httpServer = createHttpServer({
    host: config.host,
    port: config.port,
    handleUpgrade: (request, socket, head) => {
      const url = new URL(request.url ?? "/", "http://localhost");
      if (url.pathname !== "/ws") {
        socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
        socket.destroy();
        return;
      }

      wsServer.handleUpgrade(request, socket, head);
    },
    sessionManager,
  });

  await httpServer.listen();

  process.stdout.write(
    [
      `[host] codex-remote listening`,
      `[host] http://${config.host}:${config.port}`,
      `[host] ws://${config.host}:${config.port}/ws?token=<token>`,
      `[host] adapter=${config.adapterMode}`,
      `[host] session=${config.initialSessionId}`,
      `[host] audit=${config.auditLogPath}`,
    ].join("\n") + "\n",
  );

  if (config.initialTask?.trim()) {
    await sessionManager.startSession(config.initialSessionId, config.initialTask);
    process.stdout.write(`[session] started with initial task\n`);
  }

  const shutdown = async (signal: string) => {
    process.stdout.write(`[shutdown] received ${signal}\n`);

    try {
      const summary = sessionManager.getSummary();
      if (summary && (summary.status === "running" || summary.status === "waiting_for_approval")) {
        await sessionManager.stopSession();
      }
    } catch (error) {
      process.stderr.write(
        `[shutdown] stop error: ${error instanceof Error ? error.message : String(error)}\n`,
      );
    }

    try {
      wsServer.destroy();
      await httpServer.close();
      sessionManager.destroy();
    } catch (error) {
      process.stderr.write(
        `[shutdown] close error: ${error instanceof Error ? error.message : String(error)}\n`,
      );
    } finally {
      process.exit(0);
    }
  };

  process.on("SIGINT", () => {
    void shutdown("SIGINT");
  });

  process.on("SIGTERM", () => {
    void shutdown("SIGTERM");
  });

  process.on("uncaughtException", (error) => {
    process.stderr.write(`[fatal] uncaughtException: ${error.stack ?? error.message}\n`);
  });

  process.on("unhandledRejection", (reason) => {
    process.stderr.write(`[fatal] unhandledRejection: ${String(reason)}\n`);
  });
}

void main().catch((error) => {
  process.stderr.write(`[fatal] startup failed: ${error.stack ?? error.message}\n`);
  process.exit(1);
});

```

FILE: apps/host/src/server/auth.ts

```ts
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export interface AuthContext {
  token: string;
  hashedToken: string;
}

export class AuthService {
  private readonly hashedToken: string;
  private readonly context: AuthContext;

  constructor(token?: string) {
    const resolvedToken = token?.trim() || randomBytes(24).toString("hex");
    this.hashedToken = this.hashToken(resolvedToken);

    if (!token) {
      process.stdout.write(`[auth] Generated pairing token for this run:\n${resolvedToken}\n`);
    }

    this.context = {
      token: resolvedToken,
      hashedToken: this.hashedToken,
    };
  }

  getContext(): AuthContext {
    return this.context;
  }

  verify(rawToken: string | null | undefined): boolean {
    if (!rawToken) return false;

    const providedHash = this.hashToken(rawToken.trim());
    const left = Buffer.from(providedHash, "utf8");
    const right = Buffer.from(this.hashedToken, "utf8");

    if (left.length !== right.length) return false;
    return timingSafeEqual(left, right);
  }

  extractBearerToken(headerValue: string | string[] | undefined): string | null {
    if (!headerValue) return null;

    const value = Array.isArray(headerValue) ? headerValue[0] : headerValue;
    const match = value.match(/^Bearer\s+(.+)$/i);

    return match?.[1]?.trim() ?? null;
  }

  private hashToken(token: string): string {
    return createHash("sha256").update(token).digest("hex");
  }
}

```

FILE: apps/host/src/server/http.ts

```ts
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import type { SessionManager } from "../session/sessionManager";

interface HttpServerOptions {
  host: string;
  port: number;
  handleUpgrade: (request: IncomingMessage, socket: any, head: Buffer) => void;
  sessionManager: SessionManager;
}

export function createHttpServer(options: HttpServerOptions) {
  const server = http.createServer((req, res) => {
    handleHttpRequest(req, res, options.sessionManager);
  });

  server.on("upgrade", (request, socket, head) => {
    options.handleUpgrade(request, socket, head);
  });

  function listen(): Promise<void> {
    return new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(options.port, options.host, () => {
        server.off("error", reject);
        resolve();
      });
    });
  }

  function close(): Promise<void> {
    return new Promise((resolve, reject) => {
      server.close((error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });
  }

  return {
    server,
    listen,
    close,
  };
}

function handleHttpRequest(
  req: IncomingMessage,
  res: ServerResponse,
  sessionManager: SessionManager,
): void {
  const url = new URL(req.url ?? "/", "http://localhost");

  if (req.method === "GET" && url.pathname === "/health") {
    json(res, 200, {
      ok: true,
      ts: new Date().toISOString(),
      hasSession: !!sessionManager.getSummary(),
    });
    return;
  }

  if (req.method === "GET" && url.pathname === "/session") {
    const snapshot = sessionManager.getSnapshot();

    if (!snapshot) {
      json(res, 404, {
        ok: false,
        message: "No active session.",
      });
      return;
    }

    json(res, 200, {
      ok: true,
      snapshot,
    });
    return;
  }

  if (req.method === "GET" && url.pathname === "/") {
    text(
      res,
      200,
      ["codex-remote host online", "GET /health", "GET /session", "WS  /ws?token=..."].join("\n"),
    );
    return;
  }

  json(res, 404, {
    ok: false,
    message: "Not found.",
  });
}

function json(res: ServerResponse, statusCode: number, body: unknown): void {
  const payload = JSON.stringify(body);

  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
  });

  res.end(payload);
}

function text(res: ServerResponse, statusCode: number, body: string): void {
  res.writeHead(statusCode, {
    "content-type": "text/plain; charset=utf-8",
    "content-length": Buffer.byteLength(body),
  });

  res.end(body);
}

```

FILE: apps/host/src/server/websocket.ts

```ts
import type { IncomingMessage } from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import {
  EVENT_TYPES,
  clientMessageSchema,
  type ClientMessage,
  type ServerMessage,
} from "@codex-remote/shared";
import type { SessionManager } from "../session/sessionManager";
import type { AuthService } from "./auth";

interface WebSocketServerOptions {
  sessionManager: SessionManager;
  authService: AuthService;
}

interface AuthedSocket extends WebSocket {
  clientId?: string;
}

export function createRemoteWebSocketServer(options: WebSocketServerOptions) {
  const wss = new WebSocketServer({ noServer: true });

  const sessionManager = options.sessionManager;
  const authService = options.authService;

  const unsubscribeFns = [
    sessionManager.onEvent(EVENT_TYPES.SESSION_STARTED, (event) => {
      broadcast(wss, {
        type: "session.state",
        eventType: event.type,
        payload: {
          sessionId: event.payload.id,
          status: event.payload.status,
          updatedAt: event.payload.updatedAt,
          currentTask: event.payload.currentTask,
        },
      });
    }),

    sessionManager.onEvent(EVENT_TYPES.SESSION_STATE_CHANGED, (event) => {
      broadcast(wss, {
        type: "session.state",
        eventType: event.type,
        payload: {
          sessionId: event.payload.id,
          status: event.payload.status,
          updatedAt: event.payload.updatedAt,
          currentTask: event.payload.currentTask,
        },
      });
    }),

    sessionManager.onEvent(EVENT_TYPES.OUTPUT, (event) => {
      broadcast(wss, {
        type: "session.output",
        eventType: event.type,
        payload: event.payload,
      });
    }),

    sessionManager.onEvent(EVENT_TYPES.APPROVAL_REQUESTED, (event) => {
      broadcast(wss, {
        type: "approval.request",
        eventType: event.type,
        payload: event.payload,
      });
    }),

    sessionManager.onEvent(EVENT_TYPES.APPROVAL_RESOLVED, (event) => {
      broadcast(wss, {
        type: "approval.resolved",
        eventType: event.type,
        payload: event.payload,
      });
    }),

    sessionManager.onEvent(EVENT_TYPES.SESSION_SNAPSHOT, (event) => {
      broadcast(wss, {
        type: "session.snapshot",
        eventType: event.type,
        payload: event.payload,
      });
    }),

    sessionManager.onEvent(EVENT_TYPES.SESSION_FAILED, (event) => {
      broadcast(wss, {
        type: "session.error",
        eventType: event.type,
        payload: event.payload,
      });
    }),

    sessionManager.onEvent(EVENT_TYPES.SESSION_COMPLETED, (event) => {
      broadcast(wss, {
        type: "session.state",
        eventType: event.type,
        payload: {
          sessionId: event.payload.id,
          status: event.payload.status,
          updatedAt: event.payload.updatedAt,
          currentTask: event.payload.currentTask,
        },
      });
    }),

    sessionManager.onEvent(EVENT_TYPES.SESSION_STOPPED, (event) => {
      broadcast(wss, {
        type: "session.state",
        eventType: event.type,
        payload: {
          sessionId: event.payload.id,
          status: event.payload.status,
          updatedAt: event.payload.updatedAt,
          currentTask: event.payload.currentTask,
        },
      });
    }),
  ];

  wss.on("connection", (socket: AuthedSocket) => {
    socket.on("message", async (raw) => {
      try {
        const parsed = parseClientMessage(raw.toString());
        await handleClientMessage(parsed, socket, sessionManager);
        send(socket, {
          type: "system.ack",
          payload: {
            requestType: parsed.type,
            ok: true,
            ts: new Date().toISOString(),
          },
        });
      } catch (error) {
        send(socket, {
          type: "system.ack",
          payload: {
            requestType: "unknown",
            ok: false,
            ts: new Date().toISOString(),
          },
        });

        send(socket, {
          type: "session.error",
          eventType: EVENT_TYPES.ERROR,
          payload: {
            sessionId: "unknown",
            message: error instanceof Error ? error.message : "Invalid client message.",
            ts: new Date().toISOString(),
          },
        });
      }
    });

    socket.on("close", () => {
      const summary = sessionManager.getSummary();
      if (summary) {
        sessionManager.decrementClientCount();
      }
    });

    const snapshot = sessionManager.getSnapshot();
    if (snapshot) {
      send(socket, {
        type: "session.snapshot",
        eventType: EVENT_TYPES.SESSION_SNAPSHOT,
        payload: snapshot,
      });
    }
  });

  function handleUpgrade(request: IncomingMessage, socket: any, head: Buffer): void {
    const bearer = authService.extractBearerToken(request.headers.authorization);
    const url = new URL(request.url ?? "/", "http://localhost");
    const token = bearer ?? url.searchParams.get("token");

    if (!authService.verify(token)) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit("connection", ws, request);
      const summary = sessionManager.getSummary();
      if (summary) {
        sessionManager.incrementClientCount();
      }
    });
  }

  function destroy(): void {
    for (const unsubscribe of unsubscribeFns) {
      unsubscribe();
    }
    wss.close();
  }

  return {
    wss,
    handleUpgrade,
    destroy,
  };
}

function parseClientMessage(raw: string): ClientMessage {
  const json = JSON.parse(raw);
  return clientMessageSchema.parse(json);
}

async function handleClientMessage(
  message: ClientMessage,
  socket: AuthedSocket,
  sessionManager: SessionManager,
): Promise<void> {
  switch (message.type) {
    case "session.attach": {
      socket.clientId = message.clientId;
      const snapshot = sessionManager.getSnapshot();
      if (snapshot) {
        send(socket, {
          type: "session.snapshot",
          eventType: EVENT_TYPES.SESSION_SNAPSHOT,
          payload: snapshot,
        });
      }
      return;
    }

    case "instruction.send": {
      await sessionManager.sendInstruction(message.instruction);
      return;
    }

    case "approval.approve": {
      await sessionManager.approve(message.approvalId, message.clientId);
      return;
    }

    case "approval.reject": {
      await sessionManager.reject(message.approvalId, message.clientId, message.reason);
      return;
    }

    case "session.stop": {
      await sessionManager.stopSession();
      return;
    }

    case "session.resume": {
      return;
    }

    case "system.ping": {
      send(socket, {
        type: "system.pong",
        payload: {
          ts: new Date().toISOString(),
        },
      });
      return;
    }
  }
}

function send(socket: WebSocket, message: ServerMessage): void {
  if (socket.readyState !== socket.OPEN) return;
  socket.send(JSON.stringify(message));
}

function broadcast(wss: WebSocketServer, message: ServerMessage): void {
  const raw = JSON.stringify(message);

  for (const client of wss.clients) {
    if (client.readyState === client.OPEN) {
      client.send(raw);
    }
  }
}

```

FILE: apps/host/src/session/approvalManager.ts

```ts
import type { ApprovalRequest, ApprovalResolution } from "@codex-remote/shared";

export class ApprovalManager {
  private pendingApproval: ApprovalRequest | null = null;

  getPending(): ApprovalRequest | null {
    return this.pendingApproval;
  }

  setPending(approval: ApprovalRequest): void {
    if (this.pendingApproval) {
      throw new Error(
        `Approval already pending: ${this.pendingApproval.id}. Resolve it before setting a new one.`,
      );
    }

    this.pendingApproval = approval;
  }

  clearPending(): void {
    this.pendingApproval = null;
  }

  resolve(
    approvalId: string,
    resolvedBy: string,
    decision: "approved" | "rejected",
    reason?: string,
  ): ApprovalResolution {
    if (!this.pendingApproval) {
      throw new Error("No pending approval to resolve.");
    }

    if (this.pendingApproval.id !== approvalId) {
      throw new Error(
        `Approval mismatch. Expected ${this.pendingApproval.id}, received ${approvalId}.`,
      );
    }

    const resolution: ApprovalResolution = {
      approvalId,
      resolvedAt: new Date().toISOString(),
      resolvedBy,
      decision,
      reason,
    };

    this.pendingApproval = null;
    return resolution;
  }
}

```

FILE: apps/host/src/session/eventBus.ts

```ts
type EventHandler<T> = (event: T) => void;

export class EventBus<TEvent extends { type: string }> {
  private readonly handlers = new Map<string, Set<EventHandler<TEvent>>>();

  on(type: TEvent["type"], handler: EventHandler<TEvent>): () => void {
    const existing = this.handlers.get(type) ?? new Set<EventHandler<TEvent>>();
    existing.add(handler);
    this.handlers.set(type, existing);

    return () => {
      const set = this.handlers.get(type);
      if (!set) return;
      set.delete(handler);
      if (set.size === 0) {
        this.handlers.delete(type);
      }
    };
  }

  emit(event: TEvent): void {
    const set = this.handlers.get(event.type);
    if (!set) return;

    for (const handler of set) {
      handler(event);
    }
  }

  clear(): void {
    this.handlers.clear();
  }
}

```

FILE: apps/host/src/session/sessionManager.ts

```ts
import {
  EVENT_TYPES,
  type ApprovalRequest,
  type ApprovalResolution,
  type LogEntry,
  type SessionSnapshot,
  type SessionSummary,
} from "@codex-remote/shared";
import type { AgentAdapter, AgentEvent } from "../adapters/agentAdapter";
import { AuditStore } from "../storage/auditStore";
import { ApprovalManager } from "./approvalManager";
import { EventBus } from "./eventBus";
import { SessionStateMachine } from "./stateMachine";

type SessionManagerEvent =
  | {
      type: typeof EVENT_TYPES.SESSION_STARTED;
      payload: SessionSummary;
    }
  | {
      type: typeof EVENT_TYPES.SESSION_STATE_CHANGED;
      payload: SessionSummary;
    }
  | {
      type: typeof EVENT_TYPES.OUTPUT;
      payload: {
        sessionId: string;
        entry: LogEntry;
      };
    }
  | {
      type: typeof EVENT_TYPES.APPROVAL_REQUESTED;
      payload: {
        sessionId: string;
        approval: ApprovalRequest;
      };
    }
  | {
      type: typeof EVENT_TYPES.APPROVAL_RESOLVED;
      payload: {
        sessionId: string;
        resolution: ApprovalResolution;
      };
    }
  | {
      type: typeof EVENT_TYPES.SESSION_COMPLETED;
      payload: SessionSummary;
    }
  | {
      type: typeof EVENT_TYPES.SESSION_FAILED;
      payload: {
        sessionId: string;
        message: string;
        code?: string;
        details?: unknown;
        ts: string;
      };
    }
  | {
      type: typeof EVENT_TYPES.SESSION_STOPPED;
      payload: SessionSummary;
    }
  | {
      type: typeof EVENT_TYPES.SESSION_SNAPSHOT;
      payload: SessionSnapshot;
    };

interface CreateSessionManagerInput {
  adapter: AgentAdapter;
  maxLogEntries?: number;
  auditStore?: AuditStore;
}

export class SessionManager {
  private readonly adapter: AgentAdapter;
  private readonly stateMachine = new SessionStateMachine("idle");
  private readonly approvalManager = new ApprovalManager();
  private readonly bus = new EventBus<SessionManagerEvent>();
  private readonly maxLogEntries: number;
  private readonly auditStore?: AuditStore;

  private summary: SessionSummary | null = null;
  private logs: LogEntry[] = [];
  private unsubscribeAdapter: (() => void) | null = null;

  constructor(input: CreateSessionManagerInput) {
    this.adapter = input.adapter;
    this.maxLogEntries = input.maxLogEntries ?? 500;
    this.auditStore = input.auditStore;
  }

  init(): void {
    if (this.unsubscribeAdapter) return;

    this.unsubscribeAdapter = this.adapter.onEvent((event) => {
      this.handleAgentEvent(event);
    });
  }

  destroy(): void {
    this.unsubscribeAdapter?.();
    this.unsubscribeAdapter = null;
    this.bus.clear();
  }

  onEvent(type: SessionManagerEvent["type"], handler: (event: SessionManagerEvent) => void): () => void {
    return this.bus.on(type, handler);
  }

  getSummary(): SessionSummary | null {
    return this.summary;
  }

  getSnapshot(): SessionSnapshot | null {
    if (!this.summary) return null;

    return {
      session: this.summary,
      logs: [...this.logs],
      pendingApproval: this.approvalManager.getPending(),
    };
  }

  canStartFreshSession(): boolean {
    return this.summary === null || ["idle", "completed", "failed", "disconnected"].includes(this.stateMachine.getStatus());
  }

  reset(): void {
    this.stateMachine.force("idle");
    this.approvalManager.clearPending();
    this.logs = [];
    this.summary = null;
  }

  async startSession(sessionId: string, task?: string): Promise<void> {
    if (!this.canStartFreshSession()) {
      throw new Error(`Cannot start a new session while status=${this.stateMachine.getStatus()}.`);
    }

    if (this.summary) {
      this.reset();
    }

    const now = new Date().toISOString();

    this.stateMachine.force("starting");

    this.summary = {
      id: sessionId,
      status: this.stateMachine.getStatus(),
      createdAt: now,
      updatedAt: now,
      currentTask: task ?? null,
      connectedClients: 0,
    };

    this.logs = [];
    this.approvalManager.clearPending();

    this.emitStateChange(EVENT_TYPES.SESSION_STARTED);
    await this.writeAudit({
      type: "session.start_requested",
      sessionId,
      task: task ?? null,
      ts: now,
    });

    await this.adapter.startSession({ sessionId, task });
  }

  async sendInstruction(instruction: string): Promise<void> {
    this.requireSummary();
    await this.adapter.sendInstruction(this.summary!.id, instruction);
  }

  async approve(approvalId: string, clientId: string): Promise<ApprovalResolution> {
    this.requireSummary();

    const resolution = this.approvalManager.resolve(approvalId, clientId, "approved");
    this.stateMachine.transition("running");
    this.touchSummary({ status: this.stateMachine.getStatus() });

    await this.adapter.approve(this.summary!.id, approvalId);

    this.bus.emit({
      type: EVENT_TYPES.APPROVAL_RESOLVED,
      payload: {
        sessionId: this.summary!.id,
        resolution,
      },
    });

    this.emitStateChange(EVENT_TYPES.SESSION_STATE_CHANGED);
    void this.writeAudit({
      type: "approval.resolved",
      sessionId: this.summary!.id,
      resolution,
    });
    return resolution;
  }

  async reject(approvalId: string, clientId: string, reason?: string): Promise<ApprovalResolution> {
    this.requireSummary();

    const resolution = this.approvalManager.resolve(approvalId, clientId, "rejected", reason);
    this.stateMachine.transition("running");
    this.touchSummary({ status: this.stateMachine.getStatus() });

    await this.adapter.reject(this.summary!.id, approvalId, reason);

    this.bus.emit({
      type: EVENT_TYPES.APPROVAL_RESOLVED,
      payload: {
        sessionId: this.summary!.id,
        resolution,
      },
    });

    this.emitStateChange(EVENT_TYPES.SESSION_STATE_CHANGED);
    void this.writeAudit({
      type: "approval.resolved",
      sessionId: this.summary!.id,
      resolution,
    });
    return resolution;
  }

  async stopSession(): Promise<void> {
    this.requireSummary();

    if (this.stateMachine.canTransition("stopping")) {
      this.stateMachine.transition("stopping");
      this.touchSummary({ status: this.stateMachine.getStatus() });
      this.emitStateChange(EVENT_TYPES.SESSION_STATE_CHANGED);
    }

    await this.adapter.stop(this.summary!.id);
  }

  incrementClientCount(): void {
    this.requireSummary();
    this.touchSummary({ connectedClients: this.summary!.connectedClients + 1 });
    this.emitStateChange(EVENT_TYPES.SESSION_STATE_CHANGED);
  }

  decrementClientCount(): void {
    this.requireSummary();
    this.touchSummary({
      connectedClients: Math.max(0, this.summary!.connectedClients - 1),
    });
    this.emitStateChange(EVENT_TYPES.SESSION_STATE_CHANGED);
  }

  private handleAgentEvent(event: AgentEvent): void {
    switch (event.type) {
      case "agent.started": {
        this.stateMachine.force("running");
        this.touchSummary({
          status: this.stateMachine.getStatus(),
          currentTask: event.payload.task,
        });
        this.emitStateChange(EVENT_TYPES.SESSION_STATE_CHANGED);
        this.emitSnapshot();
        return;
      }

      case "agent.output": {
        this.pushLog(event.payload.entry);
        this.bus.emit({
          type: EVENT_TYPES.OUTPUT,
          payload: {
            sessionId: event.payload.sessionId,
            entry: event.payload.entry,
          },
        });
        return;
      }

      case "agent.approval_required": {
        this.stateMachine.transition("waiting_for_approval");
        this.approvalManager.setPending(event.payload.approval);
        this.touchSummary({ status: this.stateMachine.getStatus() });

        this.bus.emit({
          type: EVENT_TYPES.APPROVAL_REQUESTED,
          payload: {
            sessionId: event.payload.sessionId,
            approval: event.payload.approval,
          },
        });

        this.emitStateChange(EVENT_TYPES.SESSION_STATE_CHANGED);
        void this.writeAudit({
          type: "approval.requested",
          sessionId: event.payload.sessionId,
          approval: event.payload.approval,
        });
        return;
      }

      case "agent.completed": {
        this.stateMachine.force("completed");
        this.touchSummary({ status: this.stateMachine.getStatus() });

        this.bus.emit({
          type: EVENT_TYPES.SESSION_COMPLETED,
          payload: this.summary!,
        });

        void this.writeAudit({
          type: "session.completed",
          sessionId: event.payload.sessionId,
          ts: event.payload.ts,
        });
        return;
      }

      case "agent.failed": {
        this.stateMachine.force("failed");
        this.touchSummary({ status: this.stateMachine.getStatus() });

        this.bus.emit({
          type: EVENT_TYPES.SESSION_FAILED,
          payload: {
            sessionId: event.payload.sessionId,
            message: event.payload.message,
            code: event.payload.code,
            details: event.payload.details,
            ts: event.payload.ts,
          },
        });

        void this.writeAudit({
          type: "session.failed",
          sessionId: event.payload.sessionId,
          message: event.payload.message,
          code: event.payload.code,
          ts: event.payload.ts,
        });
        return;
      }

      case "agent.stopped": {
        this.stateMachine.force("completed");
        this.touchSummary({ status: this.stateMachine.getStatus() });

        this.bus.emit({
          type: EVENT_TYPES.SESSION_STOPPED,
          payload: this.summary!,
        });

        void this.writeAudit({
          type: "session.stopped",
          sessionId: event.payload.sessionId,
          ts: event.payload.ts,
        });
        return;
      }
    }
  }

  private requireSummary(): void {
    if (!this.summary) {
      throw new Error("No active session.");
    }
  }

  private touchSummary(patch: Partial<SessionSummary>): void {
    this.requireSummary();

    this.summary = {
      ...this.summary!,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
  }

  private pushLog(entry: LogEntry): void {
    this.logs.push(entry);

    if (this.logs.length > this.maxLogEntries) {
      this.logs = this.logs.slice(-this.maxLogEntries);
    }
  }

  private emitStateChange(type: typeof EVENT_TYPES.SESSION_STARTED | typeof EVENT_TYPES.SESSION_STATE_CHANGED): void {
    this.requireSummary();
    this.bus.emit({
      type,
      payload: this.summary!,
    });
  }

  private emitSnapshot(): void {
    const snapshot = this.getSnapshot();
    if (!snapshot) return;

    this.bus.emit({
      type: EVENT_TYPES.SESSION_SNAPSHOT,
      payload: snapshot,
    });
  }

  private async writeAudit(event: unknown): Promise<void> {
    if (!this.auditStore) return;
    await this.auditStore.append(event);
  }
}

```

FILE: apps/host/src/session/stateMachine.ts

```ts
import type { SessionStatus } from "@codex-remote/shared";

const ALLOWED_TRANSITIONS: Record<SessionStatus, SessionStatus[]> = {
  idle: ["starting", "disconnected"],
  starting: ["running", "failed", "stopping", "disconnected"],
  running: ["waiting_for_approval", "completed", "failed", "stopping", "disconnected"],
  waiting_for_approval: ["running", "failed", "stopping", "disconnected"],
  stopping: ["completed", "failed", "disconnected"],
  completed: ["idle"],
  failed: ["idle"],
  disconnected: ["idle", "starting"],
};

export class SessionStateMachine {
  private status: SessionStatus = "idle";

  constructor(initialStatus: SessionStatus = "idle") {
    this.status = initialStatus;
  }

  getStatus(): SessionStatus {
    return this.status;
  }

  canTransition(next: SessionStatus): boolean {
    return ALLOWED_TRANSITIONS[this.status].includes(next);
  }

  transition(next: SessionStatus): SessionStatus {
    if (!this.canTransition(next)) {
      throw new Error(`Invalid state transition: ${this.status} -> ${next}`);
    }

    this.status = next;
    return this.status;
  }

  force(next: SessionStatus): SessionStatus {
    this.status = next;
    return this.status;
  }
}

```

FILE: apps/host/src/storage/auditStore.ts

```ts
import { appendFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";

export class AuditStore {
  constructor(private readonly filePath: string) {}

  async append(event: unknown): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    await appendFile(this.filePath, `${JSON.stringify(event)}\n`, "utf8");
  }
}

```

FILE: apps/host/tsconfig.json

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "outDir": "dist",
    "rootDir": "src",
    "types": ["node"]
  },
  "include": ["src/**/*.ts"]
}

```

FILE: package.json

```json
{
  "name": "codex-remote",
  "version": "0.1.0",
  "private": true,
  "packageManager": "pnpm@10.6.3",
  "scripts": {
    "dev:host": "pnpm --filter @codex-remote/host dev",
    "build:host": "pnpm --filter @codex-remote/host build",
    "dev:client": "pnpm --filter @codex-remote/client dev",
    "build:client": "pnpm --filter @codex-remote/client build"
  }
}

```

FILE: packages/codex-protocol/package.json

```json
{
  "name": "@codex-remote/codex-protocol",
  "version": "0.1.0",
  "private": true,
  "type": "module"
}

```

FILE: packages/codex-protocol/schemas/.gitkeep

```

```

FILE: packages/codex-protocol/src/generated/.gitkeep

```

```

FILE: packages/codex-protocol/src/index.ts

```ts
export * from "./generated";

```

FILE: packages/shared/package.json

```json
{
  "name": "@codex-remote/shared",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "exports": {
    ".": "./src/index.ts"
  },
  "dependencies": {
    "zod": "^3.24.2"
  },
  "devDependencies": {
    "typescript": "^5.8.2"
  }
}

```

FILE: packages/shared/src/events.ts

```ts
export const EVENT_TYPES = {
  SESSION_STARTED: "session.started",
  SESSION_ATTACHED: "session.attached",
  SESSION_STATE_CHANGED: "session.state_changed",
  SESSION_SNAPSHOT: "session.snapshot",
  SESSION_STOPPED: "session.stopped",
  SESSION_COMPLETED: "session.completed",
  SESSION_FAILED: "session.failed",

  OUTPUT: "session.output",
  ERROR: "session.error",

  APPROVAL_REQUESTED: "approval.requested",
  APPROVAL_RESOLVED: "approval.resolved",

  INSTRUCTION_SENT: "instruction.sent",
  HEARTBEAT: "system.heartbeat",
} as const;

export type EventType = (typeof EVENT_TYPES)[keyof typeof EVENT_TYPES];

```

FILE: packages/shared/src/index.ts

```ts
export * from "./types";
export * from "./events";
export * from "./protocol";
export * from "./schemas";

```

FILE: packages/shared/src/protocol.ts

```ts
import type {
  ApprovalRequest,
  ApprovalResolution,
  LogEntry,
  SessionSnapshot,
  SessionStatus,
} from "./types";
import type { EventType } from "./events";

export type ClientMessage =
  | AttachSessionMessage
  | SendInstructionMessage
  | ApproveActionMessage
  | RejectActionMessage
  | StopSessionMessage
  | ResumeSessionMessage
  | PingMessage;

export type ServerMessage =
  | SessionSnapshotMessage
  | SessionStateMessage
  | SessionOutputMessage
  | SessionErrorMessage
  | ApprovalRequestMessage
  | ApprovalResolvedMessage
  | AckMessage
  | PongMessage;

export interface AttachSessionMessage {
  type: "session.attach";
  sessionId: string;
  authToken: string;
  clientId: string;
}

export interface SendInstructionMessage {
  type: "instruction.send";
  sessionId: string;
  instruction: string;
  clientId: string;
}

export interface ApproveActionMessage {
  type: "approval.approve";
  sessionId: string;
  approvalId: string;
  clientId: string;
}

export interface RejectActionMessage {
  type: "approval.reject";
  sessionId: string;
  approvalId: string;
  clientId: string;
  reason?: string;
}

export interface StopSessionMessage {
  type: "session.stop";
  sessionId: string;
  clientId: string;
}

export interface ResumeSessionMessage {
  type: "session.resume";
  sessionId: string;
  clientId: string;
}

export interface PingMessage {
  type: "system.ping";
  ts: string;
}

export interface SessionSnapshotMessage {
  type: "session.snapshot";
  eventType: EventType;
  payload: SessionSnapshot;
}

export interface SessionStateMessage {
  type: "session.state";
  eventType: EventType;
  payload: {
    sessionId: string;
    status: SessionStatus;
    updatedAt: string;
    currentTask: string | null;
  };
}

export interface SessionOutputMessage {
  type: "session.output";
  eventType: EventType;
  payload: {
    sessionId: string;
    entry: LogEntry;
  };
}

export interface SessionErrorMessage {
  type: "session.error";
  eventType: EventType;
  payload: {
    sessionId: string;
    message: string;
    code?: string;
    details?: unknown;
    ts: string;
  };
}

export interface ApprovalRequestMessage {
  type: "approval.request";
  eventType: EventType;
  payload: {
    sessionId: string;
    approval: ApprovalRequest;
  };
}

export interface ApprovalResolvedMessage {
  type: "approval.resolved";
  eventType: EventType;
  payload: {
    sessionId: string;
    resolution: ApprovalResolution;
  };
}

export interface AckMessage {
  type: "system.ack";
  payload: {
    requestType: ClientMessage["type"];
    ok: boolean;
    ts: string;
  };
}

export interface PongMessage {
  type: "system.pong";
  payload: {
    ts: string;
  };
}

```

FILE: packages/shared/src/schemas.ts

```ts
import { z } from "zod";

const sessionStatusSchema = z.enum([
  "idle",
  "starting",
  "running",
  "waiting_for_approval",
  "stopping",
  "completed",
  "failed",
  "disconnected",
]);

const approvalKindSchema = z.enum([
  "patch_apply",
  "command_execute",
  "file_write",
  "destructive_action",
  "unknown",
]);

export const logEntrySchema = z.object({
  id: z.string().min(1),
  ts: z.string().datetime(),
  stream: z.enum(["stdout", "stderr", "system"]),
  line: z.string(),
});

export const approvalRequestSchema = z.object({
  id: z.string().min(1),
  kind: approvalKindSchema,
  title: z.string().min(1),
  summary: z.string().min(1),
  details: z
    .object({
      files: z.array(z.string()).optional(),
      command: z.string().optional(),
      diffPreview: z.string().optional(),
      raw: z.unknown().optional(),
    })
    .optional(),
  createdAt: z.string().datetime(),
  expiresAt: z.string().datetime().nullable(),
});

export const approvalResolutionSchema = z.object({
  approvalId: z.string().min(1),
  resolvedAt: z.string().datetime(),
  resolvedBy: z.string().min(1),
  decision: z.enum(["approved", "rejected"]),
  reason: z.string().optional(),
});

export const sessionSummarySchema = z.object({
  id: z.string().min(1),
  status: sessionStatusSchema,
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  currentTask: z.string().nullable(),
  connectedClients: z.number().int().min(0),
});

export const sessionSnapshotSchema = z.object({
  session: sessionSummarySchema,
  logs: z.array(logEntrySchema),
  pendingApproval: approvalRequestSchema.nullable(),
});

export const clientMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("session.attach"),
    sessionId: z.string().min(1),
    authToken: z.string().min(1),
    clientId: z.string().min(1),
  }),
  z.object({
    type: z.literal("instruction.send"),
    sessionId: z.string().min(1),
    instruction: z.string().min(1),
    clientId: z.string().min(1),
  }),
  z.object({
    type: z.literal("approval.approve"),
    sessionId: z.string().min(1),
    approvalId: z.string().min(1),
    clientId: z.string().min(1),
  }),
  z.object({
    type: z.literal("approval.reject"),
    sessionId: z.string().min(1),
    approvalId: z.string().min(1),
    clientId: z.string().min(1),
    reason: z.string().optional(),
  }),
  z.object({
    type: z.literal("session.stop"),
    sessionId: z.string().min(1),
    clientId: z.string().min(1),
  }),
  z.object({
    type: z.literal("session.resume"),
    sessionId: z.string().min(1),
    clientId: z.string().min(1),
  }),
  z.object({
    type: z.literal("system.ping"),
    ts: z.string().datetime(),
  }),
]);

export const serverMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("session.snapshot"),
    eventType: z.string().min(1),
    payload: sessionSnapshotSchema,
  }),
  z.object({
    type: z.literal("session.state"),
    eventType: z.string().min(1),
    payload: z.object({
      sessionId: z.string().min(1),
      status: sessionStatusSchema,
      updatedAt: z.string().datetime(),
      currentTask: z.string().nullable(),
    }),
  }),
  z.object({
    type: z.literal("session.output"),
    eventType: z.string().min(1),
    payload: z.object({
      sessionId: z.string().min(1),
      entry: logEntrySchema,
    }),
  }),
  z.object({
    type: z.literal("session.error"),
    eventType: z.string().min(1),
    payload: z.object({
      sessionId: z.string().min(1),
      message: z.string().min(1),
      code: z.string().optional(),
      details: z.unknown().optional(),
      ts: z.string().datetime(),
    }),
  }),
  z.object({
    type: z.literal("approval.request"),
    eventType: z.string().min(1),
    payload: z.object({
      sessionId: z.string().min(1),
      approval: approvalRequestSchema,
    }),
  }),
  z.object({
    type: z.literal("approval.resolved"),
    eventType: z.string().min(1),
    payload: z.object({
      sessionId: z.string().min(1),
      resolution: approvalResolutionSchema,
    }),
  }),
  z.object({
    type: z.literal("system.ack"),
    payload: z.object({
      requestType: z.string().min(1),
      ok: z.boolean(),
      ts: z.string().datetime(),
    }),
  }),
  z.object({
    type: z.literal("system.pong"),
    payload: z.object({
      ts: z.string().datetime(),
    }),
  }),
]);

export type ClientMessageInput = z.infer<typeof clientMessageSchema>;
export type ServerMessageInput = z.infer<typeof serverMessageSchema>;

```

FILE: packages/shared/src/types.ts

```ts
export type SessionStatus =
  | "idle"
  | "starting"
  | "running"
  | "waiting_for_approval"
  | "stopping"
  | "completed"
  | "failed"
  | "disconnected";

export type ApprovalKind =
  | "patch_apply"
  | "command_execute"
  | "file_write"
  | "destructive_action"
  | "unknown";

export interface SessionSummary {
  id: string;
  status: SessionStatus;
  createdAt: string;
  updatedAt: string;
  currentTask: string | null;
  connectedClients: number;
}

export interface LogEntry {
  id: string;
  ts: string;
  stream: "stdout" | "stderr" | "system";
  line: string;
}

export interface ApprovalRequest {
  id: string;
  kind: ApprovalKind;
  title: string;
  summary: string;
  details?: {
    files?: string[];
    command?: string;
    diffPreview?: string;
    raw?: unknown;
  };
  createdAt: string;
  expiresAt: string | null;
}

export interface ApprovalResolution {
  approvalId: string;
  resolvedAt: string;
  resolvedBy: string;
  decision: "approved" | "rejected";
  reason?: string;
}

export interface SessionSnapshot {
  session: SessionSummary;
  logs: LogEntry[];
  pendingApproval: ApprovalRequest | null;
}

export interface PairingToken {
  token: string;
  issuedAt: string;
  expiresAt: string;
}

```

FILE: pnpm-workspace.yaml

```yaml
packages:
  - "apps/*"
  - "packages/*"

```

FILE: tsconfig.base.json

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "skipLibCheck": true,
    "resolveJsonModule": true,
    "declaration": false,
    "esModuleInterop": true,
    "allowSyntheticDefaultImports": true,
    "noUncheckedIndexedAccess": true,
    "forceConsistentCasingInFileNames": true,
    "baseUrl": ".",
    "paths": {
      "@codex-remote/shared": ["packages/shared/src/index.ts"],
      "@codex-remote/codex-protocol": ["packages/codex-protocol/src/index.ts"]
    }
  }
}

```
