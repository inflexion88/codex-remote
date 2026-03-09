# AGENTS.md

## Purpose

This repo is a reconstructed prototype of "Codex Remote," not a fully bootstrapped production app. Treat the code as the source of truth and avoid assuming missing tooling, generated files, or finished product behavior.

## Repo Map

- `apps/relay`: self-hostable relay that registers remote sessions and routes host/client WebSocket traffic.
- `apps/host`: local bridge that runs near Codex, owns the active session, and connects outbound to the relay.
- `apps/client`: web-first React/Vite console that joins a relay session by URL token and mirrors host state.
- `packages/shared`: shared protocol, types, event names, and zod schemas. Update this first when changing wire contracts.
- `packages/codex-protocol`: wrapper around generated Codex app-server types. `src/generated` is expected to be absent until schemas are generated locally.
- `codex-remote-from-dump-snippets.md`: source dump that this repo was reconstructed from. Useful for provenance, not runtime.

## Runtime Model

- The host is the system owner. It creates and tracks one active session summary, log buffer, pending approval, and client count.
- The relay is the transport layer. Hosts register a session over HTTP, then authenticate to `/ws` as the session owner. Clients join with the session URL token and receive forwarded server events.
- The client is mostly a projection surface. It shows session status, logs, one pending approval, and connection state, and can send instruction, approve, reject, and stop messages.
- Public remote use should be outbound-only from the host. Do not add new inbound host ports unless you are intentionally restoring a local-only dev mode.
- Adapter modes:
  - `fake`: scripted demo adapter for flow validation.
  - `codex-cli`: wraps a local `codex` CLI process and infers approvals from stdout/stderr.
  - `codex-app-server`: talks JSON-RPC over stdio to `codex app-server`.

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
- `RELAY_HOST`
- `RELAY_PORT`
- `RELAY_PUBLIC_BASE_URL`
- `RELAY_SESSION_TTL_MS`
- `CODEX_COMMAND`
- `CODEX_ARGS`
- `CODEX_CWD`
- `MAX_LOG_ENTRIES`
- `AUDIT_LOG_PATH`

The client currently reads session details from the browser URL and a small amount of local storage:

- `codex_remote_client_id`
- `codex_remote_relay`

The relay-generated URL is the main attach flow. If you change connection semantics, update the client bootstrap path in `apps/client/src/App.tsx`.

## Editing Rules

- When changing protocol messages or payload shape, update these together:
  - `packages/shared/src/types.ts`
  - `packages/shared/src/protocol.ts`
  - `packages/shared/src/schemas.ts`
- Keep host and client behavior aligned. A new server message or state must have both a host emitter and client reducer/rendering path.
- Keep relay, host, and client handshake shapes aligned. If you change session registration or WebSocket auth, update all three sides together.
- `session.resume` is defined in shared types but is currently a stub on the host and unused in the client. Do not assume resume works.
- The client is not a real PWA yet. There is no manifest, service worker, install flow, or offline support.
- The relay keeps session state in memory only. Do not assume durable storage or multi-node coordination exists.
- Avoid documenting or shipping "production-ready remote control" claims without first adding dependency install, build verification, reconnect handling, and stronger transport/auth hardening.

## Verification

- For relay-only changes, run `pnpm build:relay`.
- For host-only changes, run `pnpm build:host`.
- For client-only changes, run `pnpm build:client`.
- For protocol or cross-app changes, run `pnpm build`.
- When changing session flow, verify at least one end-to-end pass in `fake` mode before touching real Codex adapter behavior.
- If you modify adapter behavior, test the specific adapter you changed. Do not assume `fake`, `codex-cli`, and `codex-app-server` behave the same.
- When working on attach flow, test the relay-generated session URL path rather than a hand-built local socket URL.

## Current Gaps

- No test suite is present.
- No lint scripts are defined.
- The repo is reconstructed from a dump, so some bootstrap files were inferred rather than authored in the original source.
- `packages/codex-protocol` is a placeholder until local schema generation is added.
