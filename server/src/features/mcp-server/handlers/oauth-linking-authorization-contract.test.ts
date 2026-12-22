import { describe, expect, it, vi } from "vitest";
import {
  clearMcpOAuthEnvForEachTest,
  SELF_HOSTED_ORIGIN as ORIGIN,
  TEST_USER_ID,
  createTestHarness,
} from "./test-oauth-linking-harness";
import {
  createOAuthTestClient,
  extractResourceMetadataUrl,
} from "./oauth-linking-test-helpers";
import {
  InMemoryMcpOAuthStorage,
  sha256Base64Url,
} from "./test-oauth-linking-storage";

const REDIRECT_URI = "https://connector.example/callback";
const NOW = new Date("2026-03-04T05:06:07.000Z");
// The local demo account of @app/common/features/demo-mode/types.
const DEMO_USER_ID = "11111111-1111-4111-8111-111111111111";

const createClient = (redirectUri = REDIRECT_URI, origin = ORIGIN) => {
  const harness = createTestHarness();
  return createOAuthTestClient({ harness, origin, redirectUri }).then(
    (client) => ({ harness, storage: harness.storage, ...client }),
  );
};

function locationOf(response: Response) {
  return new URL(response.headers.get("location") ?? "");
}

describe("MCP OAuth authorization contract", () => {
  clearMcpOAuthEnvForEachTest();

  it("publishes the exact RFC 8414 and RFC 9728 documents", async () => {
    const { dispatchMcpServer } = createTestHarness();
    const read = async (path: string) => {
      const response = await dispatchMcpServer(new Request(ORIGIN + path));
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      return response.json();
    };

    expect(await read("/api/.well-known/oauth-authorization-server")).toEqual({
      issuer: `${ORIGIN}/api`,
      authorization_endpoint: `${ORIGIN}/api/oauth/authorize`,
      token_endpoint: `${ORIGIN}/api/oauth/token`,
      revocation_endpoint: `${ORIGIN}/api/oauth/revoke`,
      revocation_endpoint_auth_methods_supported: ["none"],
      registration_endpoint: `${ORIGIN}/api/oauth/register`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      scopes_supported: ["api:read", "api:write"],
      service_documentation: "https://docs.memex.garden",
    });
    expect(await read("/api/.well-known/oauth-protected-resource/mcp")).toEqual(
      {
        resource: `${ORIGIN}/api/mcp`,
        authorization_servers: [`${ORIGIN}/api`],
        scopes_supported: ["api:read", "api:write"],
        bearer_methods_supported: ["header"],
        resource_documentation_uri: "https://docs.memex.garden",
      },
    );
    expect(await read("/.well-known/oauth-protected-resource")).toMatchObject({
      resource: ORIGIN,
      authorization_servers: [ORIGIN],
    });
  });

  it("answers wrong methods with 405 and unknown paths with 404", async () => {
    const { dispatchMcpServer } = createTestHarness();
    const status = async (method: string, path: string) =>
      (await dispatchMcpServer(new Request(ORIGIN + path, { method }))).status;

    for (const path of ["register", "token", "revoke", "authorize/complete"]) {
      expect(await status("GET", `/api/oauth/${path}`)).toBe(405);
    }
    for (const path of ["authorize", "authorize/deny", "authorize/client"]) {
      expect(await status("POST", `/api/oauth/${path}`)).toBe(405);
    }
    expect(await status("GET", "/api/oauth/unknown")).toBe(404);
  });

  it("points each MCP path at its own protected resource document", async () => {
    const { dispatchMcpServer } = createTestHarness();
    const metadataUrl = async (path: string) =>
      extractResourceMetadataUrl(
        (await dispatchMcpServer(new Request(ORIGIN + path))).headers.get(
          "www-authenticate",
        ),
      );
    const prefix = "/.well-known/oauth-protected-resource";

    expect(await metadataUrl("/mcp")).toBe(`${ORIGIN}${prefix}/mcp`);
    expect(await metadataUrl("/mcp-server")).toBe(
      `${ORIGIN}${prefix}/mcp-server`,
    );
    expect(await metadataUrl("/api/v1/functions/mcp-server")).toBe(
      `${ORIGIN}/api${prefix}/api/v1/functions/mcp-server`,
    );
  });

  it("stores and returns the registered client metadata", async () => {
    const { post, storage } = await createClient();
    const metadata = {
      client_name: "  Codex  ",
      client_uri: "https://connector.example",
      software_id: "",
      memex_client_source: "memex_codex_plugin",
      redirect_uris: [REDIRECT_URI, "http://localhost:4000/callback"],
      grant_types: ["authorization_code"],
    };
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    const response = await post("/oauth/register", metadata);
    const body = (await response.json()) as { client_id: string };
    vi.useRealTimers();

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
      client_id_issued_at: NOW.getTime() / 1000,
    });
    expect(storage.clients.get(body.client_id)).toMatchObject({
      ...registered,
      metadata: {
        client_name: "Codex",
        client_uri: "https://connector.example",
        memex_client_source: "memex_codex_plugin",
      },
    });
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
    const { authorize, clientId, pkce, storage } = await createClient();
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

    storage.disableClient(clientId);
    expect(await refusedPage()).toBe("<h1>Unknown connector client</h1>");
    expect((await authorize(query, "/client")).status).toBe(404);
  });

  it("stores the approved grant with a hashed code that lives for ten minutes", async () => {
    const { complete, clientId, pkce, storage } = await createClient();
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    const response = await complete({
      state: "opaque",
      scope: "api:read",
      resource: `${ORIGIN}/api/mcp`,
    });
    vi.useRealTimers();
    const { redirectTo } = (await response.json()) as { redirectTo: string };
    const code = new URL(redirectTo).searchParams.get("code") ?? "";

    expect(code).toMatch(/^[\w-]{43}$/);
    expect(redirectTo).toBe(`${REDIRECT_URI}?code=${code}&state=opaque`);
    const grant = {
      client_id: clientId,
      user_id: TEST_USER_ID,
      resource: `${ORIGIN}/api/mcp`,
      scope: "api:read",
    };
    expect([...storage.consents.values()]).toMatchObject([grant]);
    expect([...storage.codes.values()]).toMatchObject([
      {
        ...grant,
        code_hash: sha256Base64Url(code),
        redirect_uri: REDIRECT_URI,
        code_challenge: pkce.challenge,
        code_challenge_method: "S256",
        expires_at: "2026-03-04T05:16:07.000Z",
        consumed_at: null,
      },
    ]);
  });

  it("refuses an approval with a wrong client, redirect URI, resource or PKCE method and stores nothing", async () => {
    const { complete, storage } = await createClient();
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
    expect(storage.consents.size).toBe(0);
    expect(storage.codes.size).toBe(0);
  });

  it("does not let the read-only demo account approve a connector", async () => {
    const storage = new InMemoryMcpOAuthStorage();
    const { complete } = await createOAuthTestClient({
      harness: createTestHarness(
        storage,
        new Map([["demo-session", DEMO_USER_ID]]),
      ),
      origin: ORIGIN,
      redirectUri: REDIRECT_URI,
    });

    await expect(complete({}, "demo-session")).rejects.toMatchObject({
      errorCode: "READ_ONLY_DEMO_ACCOUNT",
    });
    expect(storage.consents.size).toBe(0);
    expect(storage.codes.size).toBe(0);
  });

  it("treats loopback hosts as one resource and stores the resource of the request", async () => {
    const origin = "http://localhost:3000";
    const { complete, storage } = await createClient(REDIRECT_URI, origin);

    const response = await complete({
      resource: "http://127.0.0.1:9999/api/mcp",
    });
    expect(response.status).toBe(200);
    expect([...storage.codes.values()]).toMatchObject([
      { resource: `${origin}/api/mcp` },
    ]);
  });
});
