import {
  hostRegistrationResponseSchema,
  type HostRegistrationRequest,
  type HostRegistrationResponse,
} from "@codex-remote/shared";

function buildRelayUrl(baseUrl: string, pathname: string): string {
  const root = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  return new URL(pathname.replace(/^\//, ""), root).toString();
}

export async function registerRemoteSession(
  relayHttpUrl: string,
  input: HostRegistrationRequest,
): Promise<HostRegistrationResponse> {
  const response = await fetch(buildRelayUrl(relayHttpUrl, "/api/sessions"), {
    method: "POST",
    headers: {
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
