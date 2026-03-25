# AGENTS.md

## Purpose

This repo is a working prototype of `codex-remote`: a secure remote terminal for a local Codex session. The current source of truth is the tmux-backed `codex-cli` host path, not the older app-server shell experiments.

## Repo Map

- `apps/relay`: relay for login, attach, session registration, and host/client websocket traffic
- `apps/host`: local bridge that launches Codex inside tmux and streams a browser terminal
- `apps/client`: React/Vite browser terminal UI
- `packages/shared`: shared protocol, schemas, event names, and wire types
- `packages/codex-protocol`: placeholder wrapper for generated Codex app-server types

## Runtime Model

- The host is the owner of the active remote session.
- The primary runtime path is:
  - `ADAPTER_MODE=codex-cli`
  - `HOST_SESSION_MODE=launch-new`
  - Codex launched locally inside `tmux`
  - browser attached through relay auth plus viewer token
- `tmux` is currently the session multiplexer that lets a local visible terminal and a remote browser coexist without direct PTY-size coupling.
- The client is terminal-first. `xterm` is the main UX.
- The relay is outbound-only from the host. Do not add inbound host ports for the main product path.

## Adapter Modes

- `codex-cli`: primary product path
- `fake`: demo/testing path only
- `codex-app-server`: experimental/legacy path, not the main runtime
- `codex-live`: experimental/legacy path, not the main runtime

If you change default behavior, keep the docs and env examples aligned with the actual default in `apps/host/src/config.ts`.

## Commands

- Install dependencies: `pnpm install`
- Run relay: `pnpm dev:relay`
- Run client: `pnpm dev:client`
- Run host dev server: `pnpm dev:host`
- Build everything: `pnpm build`
- Build host only: `pnpm build:host`
- Run tests: `pnpm test`

The repo does not include a packaged runtime. Commands require local dependencies to be installed first.

## Configuration

Primary environment variables live in `.env.example`:

- `ADAPTER_MODE`
- `HOST_SESSION_MODE`
- `SESSION_TITLE`
- `SESSION_ID`
- `INITIAL_TASK`
- `RELAY_HTTP_URL`
- `RELAY_AUTH_EMAIL`
- `RELAY_AUTH_PASSWORD`
- `RELAY_HOST`
- `RELAY_PORT`
- `RELAY_PUBLIC_BASE_URL`
- `RELAY_CLIENT_BASE_URL`
- `RELAY_PAIRING_TTL_MS`
- `RELAY_ACCESS_TOKEN_TTL_MS`
- `RELAY_VIEWER_TOKEN_TTL_MS`
- `RELAY_SESSION_TTL_MS`
- `CODEX_COMMAND`
- `CODEX_ARGS`
- `CODEX_CWD`
- `CODEX_RESUME_LAST`
- `CODEX_RESUME_ID`
- `TMUX_COMMAND`
- `TMUX_OPEN_LOCAL_CLIENT`
- `MAX_LOG_ENTRIES`
- `MAX_TERMINAL_CHARS`
- `TERMINAL_COLS`
- `TERMINAL_ROWS`
- `AUDIT_LOG_PATH`

Relay credentials are intentionally not checked in. Keep them local.

## Editing Rules

- When changing protocol shape, update these together:
  - `packages/shared/src/types.ts`
  - `packages/shared/src/protocol.ts`
  - `packages/shared/src/schemas.ts`
- Keep relay, host, and client handshake behavior aligned.
- Keep terminal transport behavior aligned across:
  - `session.snapshot`
  - `terminal.output`
  - `terminal.input`
  - `terminal.resize`
- Do not reintroduce transcript-as-terminal fallback as the primary UX.
- Do not document `codex-app-server` as the main product path unless the runtime actually switches back.
- If you change tmux ownership behavior, validate both:
  - local visible terminal continuity
  - remote browser continuity

## Verification

- For host-only changes: `pnpm build:host`
- For client-only changes: `pnpm build:client`
- For protocol or cross-app changes: `pnpm build`
- For relay/auth/control changes: `pnpm build && pnpm test`

Manual validation matters for this repo:

1. Start relay, client, and host.
2. Attach in the browser.
3. Verify browser input reaches the local Codex terminal.
4. Verify local output reaches the browser.
5. Refresh the browser and reattach.
6. Test mobile resize and keyboard behavior.
7. Confirm the host remains the same tmux-owned session during reconnects.

## Current Gaps

- Relay state is still in-memory only.
- Auth is still single-account via env vars.
- `tmux` is still an external dependency and should be bundled later.
- Mobile resize behavior is still the biggest remaining usability risk.
- There are only protocol/session-store tests today; there is no end-to-end automation for the live terminal flow.
