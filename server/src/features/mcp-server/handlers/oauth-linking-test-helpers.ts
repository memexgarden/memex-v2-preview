import {
  VALID_SESSION_TOKEN,
  createPkcePair,
  createTestHarness,
  registerClient,
} from "./test-oauth-linking-harness";

export function extractResourceMetadataUrl(
  wwwAuthenticate: string | null,
): string {
  const match = wwwAuthenticate?.match(/resource_metadata="([^"]+)"/);
  if (!match?.[1]) {
    throw new Error(
      `Missing resource_metadata in WWW-Authenticate: ${String(wwwAuthenticate)}`,
    );
  }
  return match[1];
}

/**
 * One registered client that talks to the MCP server function directly, so a
 * test can look at the exact response of each OAuth endpoint.
 */
export async function createOAuthTestClient(params: {
  harness: ReturnType<typeof createTestHarness>;
  origin: string;
  redirectUri: string;
}) {
  const { harness, origin, redirectUri } = params;
  const send = harness.dispatchMcpServer;
  const { payload } = await registerClient(send, origin, {
    client_name: "Contract Client",
    redirect_uris: [redirectUri],
  });
  const clientId = String(payload.client_id);
  const pkce = createPkcePair();

  const post = (path: string, body: Record<string, unknown>, token?: string) =>
    send(
      new Request(`${origin}/api${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
      }),
    );

  const authorize = (query: Record<string, string>, path = "") =>
    send(
      new Request(
        `${origin}/api/oauth/authorize${path}?${new URLSearchParams(query)}`,
      ),
    );

  const complete = (
    overrides: Record<string, unknown> = {},
    sessionToken = VALID_SESSION_TOKEN,
  ) =>
    post(
      "/oauth/authorize/complete",
      {
        authorizationRequest: {
          client_id: clientId,
          redirect_uri: redirectUri,
          response_type: "code",
          code_challenge: pkce.challenge,
          code_challenge_method: "S256",
          ...overrides,
        },
      },
      sessionToken,
    );

  const issueCode = async (resource: string, scope?: string) => {
    const response = await complete({ resource, scope });
    const { redirectTo } = (await response.json()) as { redirectTo: string };
    return new URL(redirectTo).searchParams.get("code")!;
  };

  /** A null override leaves the parameter out. */
  const token = (body: Record<string, string | null>) =>
    post("/oauth/token", { client_id: clientId, ...body });

  const exchangeCode = (
    code: string,
    overrides: Record<string, string | null> = {},
  ) =>
    token({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      code_verifier: pkce.verifier,
      ...overrides,
    });

  const mintTokens = async (resource: string, scope?: string) => {
    const response = await exchangeCode(await issueCode(resource, scope));
    return (await response.json()) as {
      access_token: string;
      refresh_token: string;
    };
  };

  return {
    clientId,
    pkce,
    post,
    authorize,
    complete,
    issueCode,
    token,
    exchangeCode,
    mintTokens,
  };
}
