export interface RelayConfig {
  host: string;
  port: number;
  publicBaseUrl: string;
  clientBaseUrl: string;
  websocketBaseUrl: string;
  sessionTtlMs: number;
}

function parsePositiveInt(value: string | undefined, fallback: number): number {
  if (!value?.trim()) return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function loadConfig(): RelayConfig {
  const host = process.env.RELAY_HOST?.trim() || "0.0.0.0";
  const port = parsePositiveInt(process.env.RELAY_PORT, 8788);
  const defaultPublicBaseUrl = `http://localhost:${port}`;
  const publicBaseUrl = (process.env.RELAY_PUBLIC_BASE_URL?.trim() || defaultPublicBaseUrl).replace(
    /\/$/,
    "",
  );
  const clientBaseUrl = (process.env.RELAY_CLIENT_BASE_URL?.trim() || publicBaseUrl).replace(/\/$/, "");
  const websocketBaseUrl = publicBaseUrl.replace(/^http/i, "ws");

  return {
    host,
    port,
    publicBaseUrl,
    clientBaseUrl,
    websocketBaseUrl,
    sessionTtlMs: parsePositiveInt(process.env.RELAY_SESSION_TTL_MS, 10 * 60 * 1000),
  };
}
