import { chmodSync, existsSync } from "node:fs";
import { join } from "node:path";

if (process.platform !== "darwin") {
  process.exit(0);
}

const candidates = [
  join(process.cwd(), "node_modules/.pnpm/node-pty@1.1.0/node_modules/node-pty/prebuilds/darwin-arm64/spawn-helper"),
  join(process.cwd(), "node_modules/.pnpm/node-pty@1.1.0/node_modules/node-pty/prebuilds/darwin-x64/spawn-helper"),
];

for (const candidate of candidates) {
  if (!existsSync(candidate)) {
    continue;
  }

  chmodSync(candidate, 0o755);
}
