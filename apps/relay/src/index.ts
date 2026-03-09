import { createRelayServer } from "./server.js";
import { loadConfig } from "./config.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const relay = createRelayServer(config);

  await relay.listen();

  process.stdout.write(
    [
      "[relay] codex-remote relay listening",
      `[relay] http://${config.host}:${config.port}`,
      `[relay] public=${config.publicBaseUrl}`,
      `[relay] ws=${config.websocketBaseUrl}/ws`,
      `[relay] ttl_ms=${config.sessionTtlMs}`,
    ].join("\n") + "\n",
  );

  const shutdown = async (signal: string) => {
    process.stdout.write(`[relay] shutdown ${signal}\n`);
    await relay.close().catch((error) => {
      process.stderr.write(
        `[relay] close error: ${error instanceof Error ? error.message : String(error)}\n`,
      );
    });
    process.exit(0);
  };

  process.on("SIGINT", () => {
    void shutdown("SIGINT");
  });

  process.on("SIGTERM", () => {
    void shutdown("SIGTERM");
  });
}

void main().catch((error) => {
  process.stderr.write(`[relay] startup failed: ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
  process.exit(1);
});
