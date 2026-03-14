import {
  authLoginResponseSchema,
  hostRegistrationResponseSchema,
  type AuthLoginRequest,
  type HostRegistrationRequest,
  type HostRegistrationResponse,
} from "@codex-remote/shared";

function buildRelayUrl(baseUrl: string, pathname: string): string {
  const root = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  return new URL(pathname.replace(/^\//, ""), root).toString();
}

export async function loginRelayOwner(
  relayHttpUrl: string,
  input: AuthLoginRequest,
): Promise<{ accessToken: string }> {
  const response = await fetch(buildRelayUrl(relayHttpUrl, "/api/auth/login"), {
    method: "POST",
    headers: {
      "content-type": "application/json",
    },
    body: JSON.stringify(input),
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Relay login failed (${response.status}): ${text || response.statusText}`);
  }

  const json = await response.json();
  const parsed = authLoginResponseSchema.parse(json);
  return {
    accessToken: parsed.accessToken,
  };
}

export async function registerRemoteSession(
  relayHttpUrl: string,
  accessToken: string,
  input: HostRegistrationRequest,
): Promise<HostRegistrationResponse> {
  const response = await fetch(buildRelayUrl(relayHttpUrl, "/api/sessions"), {
    method: "POST",
    headers: {
      authorization: `Bearer ${accessToken}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(input),
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Relay registration failed (${response.status}): ${text || response.statusText}`);
  }

  const json = await response.json();
  return hostRegistrationResponseSchema.parse(json);
}
