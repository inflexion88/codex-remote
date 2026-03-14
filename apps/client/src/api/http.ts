import {
  authLoginResponseSchema,
  relayHttpErrorSchema,
  viewerAttachResponseSchema,
  viewerRedeemResponseSchema,
  type AuthLoginResponse,
  type RelayHttpError,
  type ViewerAttachResponse,
  type ViewerRedeemResponse,
} from "@codex-remote/shared";

export class RelayHttpRequestError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: RelayHttpError | null;

  constructor(status: number, code: string, message: string, details: RelayHttpError | null = null) {
    super(message);
    this.name = "RelayHttpRequestError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export async function loginRelay(
  relayBaseUrl: string,
  email: string,
  password: string,
): Promise<AuthLoginResponse> {
  const response = await requestJson(`${relayBaseUrl}/api/auth/login`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      email,
      password,
      deviceName: resolveDeviceName(),
    }),
  });

  return authLoginResponseSchema.parse(response);
}

export async function redeemViewerToken(
  relayBaseUrl: string,
  accessToken: string,
  sessionId: string,
  pairingCode: string,
): Promise<ViewerRedeemResponse> {
  const response = await requestJson(`${relayBaseUrl}/api/sessions/${encodeURIComponent(sessionId)}/redeem`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      pairingCode,
      deviceName: resolveDeviceName(),
    }),
  });

  return viewerRedeemResponseSchema.parse(response);
}

export async function attachViewerSession(
  relayBaseUrl: string,
  accessToken: string,
  sessionId: string,
): Promise<ViewerAttachResponse> {
  const response = await requestJson(`${relayBaseUrl}/api/sessions/${encodeURIComponent(sessionId)}/attach`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  return viewerAttachResponseSchema.parse(response);
}

async function requestJson(url: string, init: RequestInit): Promise<unknown> {
  const response = await fetch(url, init);
  const rawBody = await response.text();
  const body = rawBody ? safeParseJson(rawBody) : null;

  if (!response.ok) {
    const details = body ? parseRelayError(body) : null;
    throw new RelayHttpRequestError(
      response.status,
      details?.code ?? "request_failed",
      details?.message ?? `Request failed (${response.status})`,
      details,
    );
  }

  return body;
}

function parseRelayError(body: unknown): RelayHttpError | null {
  const parsed = relayHttpErrorSchema.safeParse(body);
  return parsed.success ? parsed.data : null;
}

function safeParseJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function resolveDeviceName(): string {
  if (typeof navigator === "undefined") {
    return "browser";
  }

  return navigator.userAgent.includes("Mobile") ? "phone" : "browser";
}
