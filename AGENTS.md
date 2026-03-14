# AGENTS.md

## Purpose

This repo is a reconstructed prototype of "Codex Remote," not a fully bootstrapped production app. Treat the code as the source of truth and avoid assuming missing tooling, generated files, or finished product behavior.

## Repo Map

- `apps/relay`: self-hostable relay that registers remote sessions and routes host/client WebSocket traffic.
- `apps/host`: local bridge that runs near Codex, owns the active session, and connects outbound to the relay.
- `apps/client`: web-first React/Vite Codex workspace that signs in, attaches to the relay as the owner, and renders threads, conversation items, approvals, and activity.
- `packages/shared`: shared protocol, types, event names, and zod schemas. Update this first when changing wire contracts.
- `packages/codex-protocol`: wrapper around generated Codex app-server types. `src/generated` is expected to be absent until schemas are generated locally.
- `codex-remote-from-dump-snippets.md`: source dump that this repo was reconstructed from. Useful for provenance, not runtime.

## Runtime Model

- The host is the system owner. It creates and tracks one active session summary, log buffer, pending approval, and client count.
- The relay is now both a control-plane stub and transport layer. Hosts log in over HTTP, register a session, and connect to `/ws` as the session owner. Clients log in, attach to the owned session, and then connect with a short-lived viewer token.
- The client is a structured Codex workbench. Threads and conversation items are primary, while terminal mirroring is a compatibility fallback rather than the default surface.
- Public remote use should be outbound-only from the host. Do not add new inbound host ports unless you are intentionally restoring a local-only dev mode.
- Adapter modes:
- `fake`: scripted demo adapter for flow validation only.
- `codex-cli`: wraps a dedicated local `codex` CLI PTY and is a compatibility path.
- `codex-app-server`: talks JSON-RPC over stdio to `codex app-server` and is the primary product path.

## Commands

- Install dependencies first: `pnpm install`
- Run relay: `pnpm dev:relay`
- Run host: `pnpm dev:host`
- Run client: `pnpm dev:client`
- Build relay: `pnpm build:relay`
- Build host: `pnpm build:host`
- Build client: `pnpm build:client`
- Build everything: `pnpm build`

The repo dump does not include `node_modules`. Commands that rely on `tsc`, `vite`, or `tsx` will fail until dependencies are installed.

## Configuration

Host config currently comes from environment variables in `.env.example`:

- `ADAPTER_MODE`
- `SESSION_TITLE`
- `SESSION_ID`
- `INITIAL_TASK`
- `RELAY_HTTP_URL`
- `RELAY_AUTH_EMAIL`
- `RELAY_AUTH_PASSWORD`
- `RELAY_HOST`
- `RELAY_PORT`
- `RELAY_PUBLIC_BASE_URL`
- `RELAY_PAIRING_TTL_MS`
- `RELAY_ACCESS_TOKEN_TTL_MS`
- `RELAY_VIEWER_TOKEN_TTL_MS`
- `RELAY_SESSION_TTL_MS`
- `CODEX_COMMAND`
- `CODEX_ARGS`
- `CODEX_CWD`
- `CODEX_RESUME_LAST`
- `CODEX_RESUME_ID`
- `MAX_LOG_ENTRIES`
- `AUDIT_LOG_PATH`

The client currently reads session details from the browser URL and browser storage:

- `codex_remote_client_id`
- `codex_remote_relay`
- `codex_remote_access_token`

Relay auth credentials are intentionally not checked into the repo. Set `RELAY_AUTH_EMAIL` and `RELAY_AUTH_PASSWORD` in your local environment before testing.

The relay-generated URL is now a durable session URL. Pairing can still exist for first attach, but owner re-entry should work through authenticated `/attach`. If you change login, pairing, or viewer-token semantics, update the client bootstrap path in `apps/client/src/App.tsx` and the relay HTTP endpoints together.

## Editing Rules

- When changing protocol messages or payload shape, update these together:
  - `packages/shared/src/types.ts`
  - `packages/shared/src/protocol.ts`
  - `packages/shared/src/schemas.ts`
- Keep host and client behavior aligned. A new server message or state must have both a host emitter and client reducer/rendering path.
- Keep relay, host, and client handshake shapes aligned. If you change session registration or WebSocket auth, update all three sides together.
- Keep viewer/control semantics aligned. Relay decides who can write, the client must render that state clearly, and the host should not assume every connected client can type.
- `session.resume` is a legacy message and should not drive new product work.
- The client is not a real PWA yet. There is no manifest, service worker, install flow, or offline support.
- The relay keeps session state in memory only. Do not assume durable storage or multi-node coordination exists.
- Avoid documenting or shipping "production-ready remote control" claims without first adding persistent identity/session storage, stronger secret handling, and a real multi-user account system.

## Verification

- For relay-only changes, run `pnpm build:relay`.
- For host-only changes, run `pnpm build:host`.
- For client-only changes, run `pnpm build:client`.
- For protocol or cross-app changes, run `pnpm build`.
- For auth/pairing/control changes, run both `pnpm build` and `pnpm test`.
- When changing workspace flow, validate the `codex-app-server` path first. `fake` is useful for relay/auth smoke tests only.
- If you modify adapter behavior, test the specific adapter you changed. Do not assume `fake`, `codex-cli`, and `codex-app-server` behave the same.
- When working on attach flow, test the host-generated session URL path rather than a hand-built local socket URL.

## Current Gaps

- Only protocol/session-store tests are present.
- No lint scripts are defined.
- The repo is reconstructed from a dump, so some bootstrap files were inferred rather than authored in the original source.
- `packages/codex-protocol` is a placeholder until local schema generation is added.
