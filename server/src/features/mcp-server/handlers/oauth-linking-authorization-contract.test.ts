import { beforeAll, describe, expect, it } from "vitest";
import { createTestBackend, type TestBackend } from "../../core/tests/api";
import {
  clearMcpOAuthEnvForEachTest,
  SELF_HOSTED_ORIGIN as ORIGIN,
} from "./test-oauth-linking-harness";
import {
  createOAuthTestClient,
  sha256Base64Url,
} from "./test-oauth-linking-helpers";

const REDIRECT_URI = "https://connector.example/callback";
const CODES = "mcp_oauth_authorization_codes";
const TEN_MINUTES = 10 * 60 * 1000;
// The local demo account of @app/common/features/demo-mode/types.
const DEMO_USER_ID = "11111111-1111-4111-8111-111111111111";

let backend: TestBackend;

beforeAll(async () => {
  backend = await createTestBackend();
  return () => backend.close();
});

const createClient = (redirectUri = REDIRECT_URI, origin = ORIGIN) =>
  createOAuthTestClient({ backend, origin, redirectUri });

function locationOf(response: Response) {
  return new URL(response.headers.get("location") ?? "");
}

describe("MCP OAuth authorization contract", () => {
  clearMcpOAuthEnvForEachTest();

  it("stores and returns the registered client metadata", async () => {
    const { post } = await createClient();
    const metadata = {
      client_name: "  Codex  ",
      client_uri: "https://connector.example",
      software_id: "",
      memex_client_source: "memex_codex_plugin",
      redirect_uris: [REDIRECT_URI, "http://localhost:4000/callback"],
      grant_types: ["authorization_code"],
    };
    const from = Math.floor(Date.now() / 1000);
    const response = await post("/oauth/register", metadata);
    const to = Math.floor(Date.now() / 1000);
    const body = (await response.json()) as {
      client_id: string;
      client_id_issued_at: number;
    };

    expect(response.status).toBe(201);
    expect(body.client_id).toMatch(/^memex_[\w-]{24}$/);
    const registered = {
      client_id: body.client_id,
      client_name: "Codex",
      redirect_uris: metadata.redirect_uris,
      grant_types: ["authorization_code"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      scope: "api:read api:write",
    };
    expect(body).toEqual({
      ...registered,
      client_id_issued_at: body.client_id_issued_at,
    });
    expect(body.client_id_issued_at).toBeGreaterThanOrEqual(from);
    expect(body.client_id_issued_at).toBeLessThanOrEqual(to);
    const { rows } = await backend.db.query(
      "select * from public.mcp_oauth_clients where client_id = $1",
      [body.client_id],
    );
    expect(rows).toMatchObject([
      {
        ...registered,
        metadata: {
          client_name: "Codex",
          client_uri: "https://connector.example",
          memex_client_source: "memex_codex_plugin",
        },
      },
    ]);
  });

  it("returns an uncached RFC 7591 error body", async () => {
    const { post } = await createClient();
    const response = await post("/oauth/register", {
      redirect_uris: ["javascript:alert(1)"],
    });

    expect(response.status).toBe(400);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("pragma")).toBe("no-cache");
    expect(await response.json()).toEqual({
      error: "invalid_redirect_uri",
      error_description: "Unsupported redirect URI",
    });
  });

  it("sends the complete authorization request to the consent page", async () => {
    const { authorize, clientId, pkce } = await createClient();
    const request = {
      client_id: clientId,
      redirect_uri: REDIRECT_URI,
      response_type: "code",
      code_challenge: pkce.challenge,
      code_challenge_method: "S256",
    };
    const consentRequest = {
      mode: "oauth-authorize",
      oauthClientName: "Contract Client",
      oauthClientId: clientId,
      oauthRedirectUri: REDIRECT_URI,
      oauthResponseType: "code",
      oauthCodeChallenge: pkce.challenge,
      oauthCodeChallengeMethod: "S256",
    };

    const full = await authorize({
      ...request,
      scope: " api:write  api:write ",
      state: "opaque state",
      resource: `${ORIGIN}/api/mcp/`,
    });
    expect(full.status).toBe(302);
    expect(full.headers.get("cache-control")).toBe("no-store");
    expect(locationOf(full).origin + locationOf(full).pathname).toBe(
      `${ORIGIN}/auth`,
    );
    expect(Object.fromEntries(locationOf(full).searchParams)).toEqual({
      ...consentRequest,
      oauthScope: "api:write",
      oauthState: "opaque state",
      // The authorize path is an API path, so its MCP resource is /api/mcp.
      oauthResource: `${ORIGIN}/api/mcp`,
    });

    const minimal = await authorize(request);
    expect(Object.fromEntries(locationOf(minimal).searchParams)).toEqual({
      ...consentRequest,
      oauthScope: "api:read api:write",
      oauthResource: ORIGIN,
    });
  });

  it("selects the MCP resource for loopback and /mcp/ callbacks that name none", async () => {
    for (const redirectUri of [
      "http://127.0.0.1:4000/callback",
      "https://claude.ai/api/mcp/auth_callback",
    ]) {
      const { authorize, clientId, pkce } = await createClient(redirectUri);
      const response = await authorize({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: "code",
        code_challenge: pkce.challenge,
        code_challenge_method: "S256",
      });
      expect(locationOf(response).searchParams.get("oauthResource")).toBe(
        `${ORIGIN}/api/mcp`,
      );
    }
  });

  it("uses the configured origins for the consent page", async () => {
    const { authorize, clientId, pkce } = await createClient();
    const consentPage = async () => {
      const location = locationOf(
        await authorize({
          client_id: clientId,
          redirect_uri: REDIRECT_URI,
          response_type: "code",
          code_challenge: pkce.challenge,
          code_challenge_method: "S256",
        }),
      );
      return location.origin + location.pathname;
    };

    process.env.MEMEX_MCP_AUTH_URL = "https://relay.example/sign-in//";
    expect(await consentPage()).toBe("https://relay.example/sign-in");
    process.env.MEMEX_PUBLIC_ORIGIN = "https://public.example/ignored";
    expect(await consentPage()).toBe("https://public.example/auth");
  });

  it("checks the client, redirect URI, denial, resource, response type, request and scope in that order", async () => {
    const { authorize, clientId, pkce, rows } = await createClient();
    const query: Record<string, string> = {
      client_id: "unknown",
      redirect_uri: "https://attacker.example/steal",
      resource: "https://attacker.example/api/mcp",
      response_type: "token",
      code_challenge: "short",
      code_challenge_method: "S256",
      scope: "admin:everything",
      state: "s",
    };
    const refusedPage = async (path?: string) => {
      const response = await authorize(query, path);
      expect(response.status).toBe(400);
      expect(response.headers.get("content-type")).toBe(
        "text/html; charset=utf-8",
      );
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("location")).toBeNull();
      return response.text();
    };
    const errorRedirect = async (path?: string) => {
      const response = await authorize(query, path);
      expect(response.status).toBe(302);
      expect(response.headers.get("cache-control")).toBe("no-store");
      const location = locationOf(response);
      expect(location.origin + location.pathname).toBe(REDIRECT_URI);
      const { state, ...error } = Object.fromEntries(location.searchParams);
      expect(state).toBe("s");
      return error;
    };

    expect(await refusedPage()).toBe("<h1>Unknown connector client</h1>");
    query.client_id = clientId;
    expect(await refusedPage("/deny")).toBe("<h1>Invalid redirect URI</h1>");
    query.redirect_uri = REDIRECT_URI;
    expect(await errorRedirect("/deny")).toEqual({
      error: "access_denied",
      error_description:
        "The Memex account owner denied this connector request.",
    });
    expect(await errorRedirect()).toEqual({
      error: "invalid_target",
      error_description: "Unsupported resource requested.",
    });
    query.resource = `${ORIGIN}/api/mcp`;
    expect(await errorRedirect()).toEqual({
      error: "unsupported_response_type",
      error_description: "Only response_type=code is supported.",
    });
    query.response_type = "code";
    expect(await errorRedirect()).toMatchObject({ error: "invalid_request" });
    query.code_challenge = pkce.challenge;
    query.code_challenge_method = "plain";
    expect(await errorRedirect()).toMatchObject({ error: "invalid_request" });
    query.code_challenge_method = "S256";
    expect(await errorRedirect()).toEqual({
      error: "invalid_scope",
      error_description: "Unsupported scope requested.",
    });

    await rows.disableClient(clientId);
    expect(await refusedPage()).toBe("<h1>Unknown connector client</h1>");
    expect((await authorize(query, "/client")).status).toBe(404);
  });

  it("stores the approved grant with a hashed code that lives for ten minutes", async () => {
    const { complete, clientId, pkce, rows, userId } = await createClient();
    const from = Date.now();
    const response = await complete({
      state: "opaque",
      scope: "api:read",
      resource: `${ORIGIN}/api/mcp`,
    });
    const to = Date.now();
    const { redirectTo } = (await response.json()) as { redirectTo: string };
    const code = new URL(redirectTo).searchParams.get("code") ?? "";

    expect(code).toMatch(/^[\w-]{43}$/);
    expect(redirectTo).toBe(`${REDIRECT_URI}?code=${code}&state=opaque`);
    const grant = {
      client_id: clientId,
      user_id: userId,
      resource: `${ORIGIN}/api/mcp`,
      scope: "api:read",
    };
    expect(await rows.ofClient("mcp_oauth_consents", clientId)).toMatchObject([
      grant,
    ]);
    const codes = await rows.ofClient(CODES, clientId);
    expect(codes).toMatchObject([
      {
        ...grant,
        code_hash: sha256Base64Url(code),
        redirect_uri: REDIRECT_URI,
        code_challenge: pkce.challenge,
        code_challenge_method: "S256",
        consumed_at: null,
      },
    ]);
    const start = codes[0].expires_at.getTime() - TEN_MINUTES;
    expect(start).toBeGreaterThanOrEqual(from);
    expect(start).toBeLessThanOrEqual(to);
  });

  it("refuses an approval with a wrong client, redirect URI, resource or PKCE method and stores nothing", async () => {
    const { clientId, complete, rows } = await createClient();
    const refusal = async (overrides: Record<string, unknown>) => {
      const response = await complete(overrides);
      expect(response.status).toBe(400);
      return response.json();
    };

    expect(
      await refusal({
        resource: "https://attacker.example/api/mcp",
        client_id: "unknown",
      }),
    ).toEqual({
      error: "invalid_target",
      error_description: "Unsupported resource requested.",
    });
    expect(
      await refusal({
        client_id: "unknown",
        redirect_uri: "https://attacker.example/steal",
      }),
    ).toEqual({
      error: "invalid_client",
      error_description: "Unknown connector client.",
    });
    expect(
      await refusal({
        redirect_uri: "https://attacker.example/steal",
        scope: "admin:everything",
      }),
    ).toEqual({
      error: "invalid_request",
      error_description: "Redirect URI does not match the registered client.",
    });
    expect(await refusal({ code_challenge_method: "plain" })).toMatchObject({
      error: "invalid_request",
    });
    expect(await rows.ofClient("mcp_oauth_consents", clientId)).toEqual([]);
    expect(await rows.ofClient(CODES, clientId)).toEqual([]);
  });

  it("does not let the read-only demo account approve a connector", async () => {
    const { clientId, complete, rows } = await createOAuthTestClient({
      backend,
      userId: DEMO_USER_ID,
    });

    await expect(complete()).rejects.toMatchObject({
      errorCode: "READ_ONLY_DEMO_ACCOUNT",
    });
    expect(await rows.ofClient("mcp_oauth_consents", clientId)).toEqual([]);
    expect(await rows.ofClient(CODES, clientId)).toEqual([]);
  });

  it("treats loopback hosts as one resource and stores the resource of the request", async () => {
    const origin = "http://localhost:3000";
    const { clientId, complete, rows } = await createClient(
      REDIRECT_URI,
      origin,
    );

    const response = await complete({
      resource: "http://127.0.0.1:9999/api/mcp",
    });
    expect(response.status).toBe(200);
    expect(await rows.ofClient(CODES, clientId)).toMatchObject([
      { resource: `${origin}/api/mcp` },
    ]);
  });
});
