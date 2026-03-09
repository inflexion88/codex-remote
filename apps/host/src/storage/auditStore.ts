import { appendFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";

export class AuditStore {
  constructor(private readonly filePath: string) {}

  async append(event: unknown): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    await appendFile(this.filePath, `${JSON.stringify(event)}\n`, "utf8");
  }
}
