# Codex Remote

Secure remote terminal for a local Codex session.

`codex-remote` keeps Codex running on your machine, connects the host outbound to a relay, and exposes the same tmux-backed session in a browser. The current product direction is terminal-first: one host-owned Codex session, one local visible terminal, and one secure remote browser surface.

## Current Architecture

- `apps/relay` - HTTP/WebSocket relay for auth, session registration, and host/client fanout
- `apps/host` - local bridge that logs into the relay, launches Codex inside `tmux`, and streams a terminal session
- `apps/client` - browser terminal UI for desktop and mobile
- `packages/shared` - protocol, schemas, shared types, and message contracts

### Primary runtime path

- Host mode: `ADAPTER_MODE=codex-cli`
- Session ownership: `tmux`
- Browser surface: `xterm`
- Access model: relay login plus owner attach
- Networking: outbound-only from the host

`tmux` is the current architectural fix for multi-client continuity. It prevents phone/browser resizing from directly resizing the one real Codex process. Right now `tmux` must exist on the machine. Long-term, this should be bundled or embedded so users do not need to install it manually.

## Quickstart

1. Install dependencies:

   ```bash
   pnpm install
   ```

2. Start the relay:

   ```bash
   RELAY_HOST=127.0.0.1 \
   RELAY_PUBLIC_BASE_URL=http://127.0.0.1:8788 \
   RELAY_CLIENT_BASE_URL=http://localhost:4177 \
   pnpm dev:relay
   ```

3. Start the client:

   ```bash
   pnpm dev:client
   ```

4. Start the host from the project directory you want Codex to work in:

   ```bash
   cd apps/host
   ADAPTER_MODE=codex-cli \
   HOST_SESSION_MODE=launch-new \
   CODEX_COMMAND=codex \
   CODEX_CWD=/absolute/path/to/project \
   RELAY_HTTP_URL=http://127.0.0.1:8788 \
   RELAY_AUTH_EMAIL=you@example.com \
   RELAY_AUTH_PASSWORD=your-local-password \
   SESSION_TITLE="CODEX" \
   node dist/index.js
   ```

5. Open the URL printed by the host.

   Example:

   ```text
   http://127.0.0.1:4177/?sessionId=<session-id>&pair=<pair-code>&relay=http%3A%2F%2F127.0.0.1%3A8788
   ```

6. Log in with the relay credentials and attach.

## What Works Today

- Secure relay login before browser attach
- Host-owned Codex session on the local machine
- Local visible terminal plus browser terminal attached to the same tmux-backed session
- Remote input and output through the browser terminal
- Desktop browser terminal flow
- Mobile terminal flow with reduced PTY resize churn
- Durable owner re-entry by session ID

## Runtime Notes

- The default session ID is stable per machine hostname.
- The host prints a pair URL and pair code, but owner re-entry should work through authenticated attach even after the initial pair flow.
- `scripts/fix-node-pty.mjs` runs on install to repair the bundled `node-pty` helper permissions on macOS.
- The browser terminal intentionally keeps a bounded live tail. It is not meant to render unlimited full-session scrollback by default.

## Verification

Build and test:

```bash
pnpm build
pnpm test
```

Manual smoke test:

1. Start relay, client, and host.
2. Open the host-generated URL.
3. Confirm login is required.
4. Confirm the browser terminal attaches and shows the live Codex session.
5. Type a short prompt in the browser terminal and confirm it appears in the local terminal too.
6. Confirm `Enter`, `Ctrl+C`, arrows, and Backspace work.
7. Refresh the browser and confirm the session reattaches.
8. On mobile, open and close the keyboard and confirm the terminal remains usable.

## Known Limitations

- `tmux` is currently an external dependency. It should be bundled later.
- The relay is still in-memory only.
- Auth is still single-account via environment variables, not a real multi-user account system.
- Mobile resize behavior is improved, but still needs hardening before calling it finished.
- The client is a browser terminal, not a packaged native mobile app.
- `ADAPTER_MODE=codex-app-server`, `codex-live`, and `fake` still exist in the codebase, but they are not the primary product path.
