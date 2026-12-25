import { beforeAll, describe, expect, it } from "vitest";
import { createTestBackend, type TestBackend } from "../../core/tests/api";
import {
  clearMcpOAuthEnvForEachTest,
  SELF_HOSTED_ORIGIN as ORIGIN,
  VALID_SESSION_TOKEN,
} from "./test-oauth-linking-harness";
import { createOAuthTestClient } from "./test-oauth-linking-helpers";

const CLAUDE_CALLBACK = "https://claude.ai/api/mcp/auth_callback";

let backend: TestBackend;

beforeAll(async () => {
  backend = await createTestBackend();
  return () => backend.close();
});

function locationOf(response: Response) {
  return new URL(response.headers.get("location") ?? "");
}

describe("MCP OAuth authorization behind the self-hosted gateway", () => {
  clearMcpOAuthEnvForEachTest();

  it("accepts another port of a loopback callback (RFC 8252), but no other path and no other HTTPS port", async () => {
    const { authorize, clientId, complete, exchangeCode, pkce, register } =
      await createOAuthTestClient({
        backend,
        viaGateway: true,
        redirectUri: "http://127.0.0.1:41000/callback",
      });
    const redirectUri = "http://127.0.0.1:52000/callback";

    const started = await authorize({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      code_challenge: pkce.challenge,
      code_challenge_method: "S256",
    });
    expect(started.status).toBe(302);
    expect(locationOf(started).searchParams.get("oauthRedirectUri")).toBe(
      redirectUri,
    );

    const lookUp = (id: string, uri: string) =>
      authorize({ client_id: id, redirect_uri: uri }, "/client");
    const found = await lookUp(clientId, redirectUri);
    expect(found.status).toBe(200);
    expect(await found.json()).toEqual({ client_name: "Contract Client" });
    const otherPath = "http://127.0.0.1:52000/other";
    expect((await lookUp(clientId, otherPath)).status).toBe(404);
    const httpsClientId = await register([CLAUDE_CALLBACK]);
    const otherPort = "https://claude.ai:8443/api/mcp/auth_callback";
    expect((await lookUp(httpsClientId, otherPort)).status).toBe(404);

    const denied = await authorize(
      { client_id: clientId, redirect_uri: redirectUri, state: "deny-state" },
      "/deny",
    );
    expect(denied.status).toBe(302);
    const target = locationOf(denied);
    expect(target.origin + target.pathname).toBe(redirectUri);
    expect(target.searchParams.get("error")).toBe("access_denied");
    expect(target.searchParams.get("state")).toBe("deny-state");

    const resource = `${ORIGIN}/api/mcp`;
    const approved = await complete({
      redirect_uri: redirectUri,
      state: "loopback-state",
      resource,
    });
    expect(approved.status).toBe(200);
    const { redirectTo } = (await approved.json()) as { redirectTo: string };
    const callback = new URL(redirectTo).searchParams;
    expect(callback.get("state")).toBe("loopback-state");
    const exchanged = await exchangeCode(callback.get("code")!, {
      redirect_uri: redirectUri,
      resource,
    });
    expect(exchanged.status).toBe(200);
  });

  it("answers an approval without a session, with malformed JSON or with a wrong scope as JSON", async () => {
    const { complete, post, send } = await createOAuthTestClient({
      backend,
      viaGateway: true,
    });

    const anonymous = await post("/oauth/authorize/complete", {});
    expect(anonymous.status).toBe(401);
    expect(await anonymous.json()).toMatchObject({ error: "access_denied" });

    const malformed = await send(
      new Request(`${ORIGIN}/api/oauth/authorize/complete`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${VALID_SESSION_TOKEN}`,
        },
        body: "{bad-json",
      }),
    );
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toMatchObject({ error: "invalid_request" });

    const wrongScope = await complete({ scope: "bogus:scope" });
    expect(wrongScope.status).toBe(400);
    expect(await wrongScope.json()).toMatchObject({ error: "invalid_scope" });
  });

  it("sends the user to the public origin when the request comes through a reverse proxy", async () => {
    const { clientId, harness, pkce } = await createOAuthTestClient({
      backend,
      redirectUri: CLAUDE_CALLBACK,
    });
    const query = new URLSearchParams({
      client_id: clientId,
      redirect_uri: CLAUDE_CALLBACK,
      response_type: "code",
      code_challenge: pkce.challenge,
      code_challenge_method: "S256",
    });
    const response = await harness.dispatchMcpServer(
      new Request(
        `http://127.0.0.1:8787/api/v1/functions/mcp-server/oauth/authorize?${query}`,
        {
          headers: {
            "x-forwarded-host": "memex.example.com, 127.0.0.1:8787",
            "x-forwarded-proto": "https, http",
            "x-forwarded-path": "/api/oauth/authorize",
          },
        },
      ),
    );
    expect(response.status).toBe(302);
    const location = locationOf(response);
    expect(location.origin + location.pathname).toBe(`${ORIGIN}/auth`);
    expect(location.searchParams.get("mode")).toBe("oauth-authorize");
  });
});
