# Codex Remote

Open-source secure remote workbench for local Codex sessions.

The local host keeps Codex running on your machine, connects outbound to a relay, and the web client becomes a secure Farfield-class shell into that session. The primary path uses `codex app-server`, authenticated relay login, owner attach, and short-lived viewer tokens instead of exposing a local server or relying on a raw bearer control URL.

## Workspace

- `apps/relay` - self-hostable HTTP/WebSocket relay for session registration and message fanout
- `apps/host` - local bridge that owns the active Codex session and connects outbound to the relay
- `apps/client` - web-first remote Codex workspace for desktop or mobile browsers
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

3. Start the local host in another terminal. The primary path is the app-server-backed workspace:

   ```bash
   ADAPTER_MODE=codex-app-server RELAY_HTTP_URL=http://127.0.0.1:8788 pnpm dev:host
   ```

   The host authenticates to the relay, registers a session, and prints:
   - a pairing URL
   - a pairing code
   - a pairing expiry time

4. Start the web client:

   ```bash
   pnpm dev:client
   ```

5. Open the session URL from the host output.

   Before starting the relay and host, set `RELAY_AUTH_EMAIL` and `RELAY_AUTH_PASSWORD` in your shell or a local untracked env file. The repo does not ship a checked-in development password.

   After login, the client attaches as the owner, receives a short-lived viewer token, and connects over WebSocket. The session URL can still carry a pairing code for first attach, but owner re-entry does not depend on constantly refreshing that code. A manual URL example looks like:

   ```text
   http://localhost:4173/?sessionId=<id>&pair=<pair-code>&relay=http://127.0.0.1:8788
   ```

## Notes

- `ADAPTER_MODE=codex-app-server` is the primary product direction and default host path.
- `ADAPTER_MODE=codex-cli` remains available as a PTY compatibility path.
- `ADAPTER_MODE=fake` still exists for isolated flow testing, but it is no longer the primary setup.
- The client is now a Farfield-class shell with a thread sidebar, conversation center, and hidden utility drawer for activity/context.
- The relay requires login before a phone/browser can attach to a session.
- The first connected viewer gets control by default. Additional viewers are read-only until they take control.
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
- Open the host-generated pair URL in a browser.
- Confirm login is required before the workspace connects.
- Confirm attach yields the app-server shell, thread list, conversation history, and activity drawer.
- Confirm a second browser connects as read-only and must explicitly take control before typing.
- Refresh the client and confirm the session snapshot reloads.
- Stop the relay briefly and confirm the host reconnects after the relay returns.

## Known Limitations

- The relay is in-memory only. Restarting it drops registered sessions.
- The relay currently uses a single configured account from environment variables, not a multi-user account system or persistent identity store.
- The web client is responsive, but it is not a packaged native mobile app or a full PWA yet.
- Exact attach-to-this-already-running terminal tab is still not available. The supported foundation is a Codex app-server-backed session plus optional PTY compatibility mode.
- `command/exec` is not yet surfaced as a first-class drawer pane in the client.
