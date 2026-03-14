export interface RelayConfig {
  host: string;
  port: number;
  publicBaseUrl: string;
  clientBaseUrl: string;
  websocketBaseUrl: string;
  sessionTtlMs: number;
  pairingCodeTtlMs: number;
  accessTokenTtlMs: number;
  viewerTokenTtlMs: number;
  authEmail: string;
  authPassword: string;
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

  const authEmail = process.env.RELAY_AUTH_EMAIL?.trim() || "";
  const authPassword = process.env.RELAY_AUTH_PASSWORD?.trim() || "";

  if (!authEmail || !authPassword) {
    throw new Error("Relay auth is not configured. Set RELAY_AUTH_EMAIL and RELAY_AUTH_PASSWORD.");
  }

  return {
    host,
    port,
    publicBaseUrl,
    clientBaseUrl,
    websocketBaseUrl,
    sessionTtlMs: parsePositiveInt(process.env.RELAY_SESSION_TTL_MS, 30 * 24 * 60 * 60 * 1000),
    pairingCodeTtlMs: parsePositiveInt(process.env.RELAY_PAIRING_TTL_MS, 30 * 60 * 1000),
    accessTokenTtlMs: parsePositiveInt(process.env.RELAY_ACCESS_TOKEN_TTL_MS, 365 * 24 * 60 * 60 * 1000),
    viewerTokenTtlMs: parsePositiveInt(process.env.RELAY_VIEWER_TOKEN_TTL_MS, 7 * 24 * 60 * 60 * 1000),
    authEmail,
    authPassword,
  };
}
