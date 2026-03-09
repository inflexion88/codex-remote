# Codex Remote

Open-source remote control for a local Codex session.

The local host keeps Codex running on your machine, connects outbound to a relay, and the web client becomes a remote window into that local session. Logs, approvals, follow-up instructions, and stop events stay in sync through the relay.

## Workspace

- `apps/relay` - self-hostable HTTP/WebSocket relay for session registration and message fanout
- `apps/host` - local bridge that owns the active Codex session and connects outbound to the relay
- `apps/client` - web-first remote console for desktop or mobile browsers
- `packages/shared` - protocol, schemas, and shared domain types
- `packages/codex-protocol` - placeholder wrapper for generated Codex app-server types

## Quickstart

1. Install dependencies:

   ```bash
   pnpm install
   ```

2. Start the relay:

   ```bash
   RELAY_HOST=127.0.0.1 RELAY_PUBLIC_BASE_URL=http://127.0.0.1:8788 RELAY_CLIENT_BASE_URL=http://localhost:4173 pnpm dev:relay
   ```

3. Start the local host in another terminal. `fake` mode is the recommended first run:

   ```bash
   ADAPTER_MODE=fake RELAY_HTTP_URL=http://127.0.0.1:8788 pnpm dev:host
   ```

   The host registers a remote session and prints a join URL.

4. Start the web client:

   ```bash
   pnpm dev:client
   ```

5. Open the session URL from the host output. In local development, set `RELAY_CLIENT_BASE_URL=http://localhost:4173` so the relay prints a client URL with the relay override already included. A manual example looks like:

   ```text
   http://localhost:4173/?sessionId=<id>&token=<join-token>&relay=http://127.0.0.1:8788
   ```

## Notes

- `ADAPTER_MODE=fake` is the fastest way to validate the full remote loop.
- `ADAPTER_MODE=codex-app-server` is the primary structured integration path.
- `ADAPTER_MODE=codex-cli` remains available as a fallback wrapper.
- The relay keeps session state in memory for now.
- The host reconnects to the relay after transient disconnects and republishes a fresh snapshot on recovery.
- New clients receive the relay's latest cached snapshot immediately, even if the host is temporarily offline.

## Verification

```bash
pnpm build
pnpm test
```

Manual runtime checks still matter:

- Start the relay, host, and client with the commands above.
- Open the host-generated URL in a browser.
- Confirm logs stream in `fake` mode, approvals render, and approve/reject round-trip correctly.
- Refresh the client and confirm the session snapshot reloads.
- Stop the relay briefly and confirm the host reconnects after the relay returns.

## Known Limitations

- The relay is in-memory only. Restarting it drops registered sessions.
- The web client is responsive, but it is not a packaged native mobile app or a full PWA yet.
- The CLI and app-server adapters still need broader runtime validation outside `fake` mode.
