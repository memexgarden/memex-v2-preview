import { describe, expect, it } from "vitest";
import {
  clearMcpOAuthEnvForEachTest,
  SELF_HOSTED_ORIGIN,
  VALID_SESSION_TOKEN,
  createPkcePair,
  createTestHarness,
  registerClient,
} from "./test-oauth-linking-harness";

describe("MCP OAuth 2.1 linking flows (black-box)", () => {
  clearMcpOAuthEnvForEachTest();

  describe("Workflow 3: Authorization, Loopback Port Rotation, Verification, Complete & Deny", () => {
    it("supports RFC 8252 loopback ephemeral port rotation across authorize, client lookup, complete, token, and deny while rejecting mismatched paths and non-loopback port changes", async () => {
      const { dispatchSelfHostedGateway } = createTestHarness();

      const loopbackClient = await registerClient(
        dispatchSelfHostedGateway,
        SELF_HOSTED_ORIGIN,
        {
          client_name: "Local Loopback CLI",
          redirect_uris: ["http://127.0.0.1:41000/callback"],
        },
      );
      const clientId = String(loopbackClient.payload.client_id);
      const rotatedRedirectUri = "http://127.0.0.1:52000/callback";
      const wrongPathRedirectUri = "http://127.0.0.1:52000/other";
      const pkce = createPkcePair();

      // 1. /authorize succeeds with rotated port
      const authorizeUrl = new URL(`${SELF_HOSTED_ORIGIN}/api/oauth/authorize`);
      authorizeUrl.searchParams.set("client_id", clientId);
      authorizeUrl.searchParams.set("redirect_uri", rotatedRedirectUri);
      authorizeUrl.searchParams.set("response_type", "code");
      authorizeUrl.searchParams.set("code_challenge", pkce.challenge);
      authorizeUrl.searchParams.set("code_challenge_method", "S256");
      authorizeUrl.searchParams.set("state", "loopback-state");
      const authorizeResponse = await dispatchSelfHostedGateway(
        new Request(authorizeUrl.toString(), { method: "GET" }),
      );
      expect(authorizeResponse.status).toBe(302);
      expect(
        new URL(
          authorizeResponse.headers.get("location") ?? "",
        ).searchParams.get("oauthRedirectUri"),
      ).toBe(rotatedRedirectUri);

      // 2. /authorize/client succeeds with rotated port and rejects wrong path
      const lookupOkUrl = new URL(
        `${SELF_HOSTED_ORIGIN}/api/oauth/authorize/client`,
      );
      lookupOkUrl.searchParams.set("client_id", clientId);
      lookupOkUrl.searchParams.set("redirect_uri", rotatedRedirectUri);
      const lookupOk = await dispatchSelfHostedGateway(
        new Request(lookupOkUrl.toString(), { method: "GET" }),
      );
      expect(lookupOk.status).toBe(200);
      expect(await lookupOk.json()).toEqual({
        client_name: "Local Loopback CLI",
      });

      const lookupBadPathUrl = new URL(
        `${SELF_HOSTED_ORIGIN}/api/oauth/authorize/client`,
      );
      lookupBadPathUrl.searchParams.set("client_id", clientId);
      lookupBadPathUrl.searchParams.set("redirect_uri", wrongPathRedirectUri);
      const lookupBadPath = await dispatchSelfHostedGateway(
        new Request(lookupBadPathUrl.toString(), { method: "GET" }),
      );
      expect(lookupBadPath.status).toBe(404);

      // 3. /authorize/deny succeeds with rotated port
      const denyUrl = new URL(`${SELF_HOSTED_ORIGIN}/api/oauth/authorize/deny`);
      denyUrl.searchParams.set("client_id", clientId);
      denyUrl.searchParams.set("redirect_uri", rotatedRedirectUri);
      denyUrl.searchParams.set("state", "deny-state-123");
      const denyResponse = await dispatchSelfHostedGateway(
        new Request(denyUrl.toString(), { method: "GET" }),
      );
      expect(denyResponse.status).toBe(302);
      const deniedTarget = new URL(denyResponse.headers.get("location") ?? "");
      expect(`${deniedTarget.origin}${deniedTarget.pathname}`).toBe(
        rotatedRedirectUri,
      );
      expect(deniedTarget.searchParams.get("error")).toBe("access_denied");
      expect(deniedTarget.searchParams.get("state")).toBe("deny-state-123");

      // 4. /authorize/complete + /oauth/token succeed with rotated port
      const completeResponse = await dispatchSelfHostedGateway(
        new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/authorize/complete`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${VALID_SESSION_TOKEN}`,
          },
          body: JSON.stringify({
            authorizationRequest: {
              client_id: clientId,
              redirect_uri: rotatedRedirectUri,
              response_type: "code",
              state: "loopback-state",
              scope: "api:read api:write",
              code_challenge: pkce.challenge,
              code_challenge_method: "S256",
              resource: `${SELF_HOSTED_ORIGIN}/api/mcp`,
            },
          }),
        }),
      );
      expect(completeResponse.status).toBe(200);
      const { redirectTo } = (await completeResponse.json()) as {
        redirectTo: string;
      };
      const callbackUrl = new URL(redirectTo);
      const code = callbackUrl.searchParams.get("code");
      expect(code).toBeTruthy();
      expect(callbackUrl.searchParams.get("state")).toBe("loopback-state");

      const tokenResponse = await dispatchSelfHostedGateway(
        new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/token`, {
          method: "POST",
          headers: {
            "content-type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams({
            grant_type: "authorization_code",
            code: code!,
            redirect_uri: rotatedRedirectUri,
            client_id: clientId,
            code_verifier: pkce.verifier,
            resource: `${SELF_HOSTED_ORIGIN}/api/mcp`,
          }).toString(),
        }),
      );
      expect(tokenResponse.status).toBe(200);

      // 5. Non-loopback HTTPS client does NOT allow port changes
      const httpsClient = await registerClient(
        dispatchSelfHostedGateway,
        SELF_HOSTED_ORIGIN,
        {
          client_name: "HTTPS Client",
          redirect_uris: ["https://claude.ai/api/mcp/auth_callback"],
        },
      );
      const httpsPortChangedUrl = new URL(
        `${SELF_HOSTED_ORIGIN}/api/oauth/authorize/client`,
      );
      httpsPortChangedUrl.searchParams.set(
        "client_id",
        String(httpsClient.payload.client_id),
      );
      httpsPortChangedUrl.searchParams.set(
        "redirect_uri",
        "https://claude.ai:8443/api/mcp/auth_callback",
      );
      const httpsPortChanged = await dispatchSelfHostedGateway(
        new Request(httpsPortChangedUrl.toString(), { method: "GET" }),
      );
      expect(httpsPortChanged.status).toBe(404);
    });

    it("follows RFC 6749 §4.1.2.1 error redirects for verified clients and refuses redirects for unknown clients or unregistered redirect URIs", async () => {
      const { dispatchSelfHostedGateway } = createTestHarness();

      const registered = await registerClient(
        dispatchSelfHostedGateway,
        SELF_HOSTED_ORIGIN,
        {
          client_name: "Verified Client",
          redirect_uris: ["https://claude.ai/api/mcp/auth_callback"],
        },
      );
      const clientId = String(registered.payload.client_id);
      const validRedirect = "https://claude.ai/api/mcp/auth_callback";
      const pkce = createPkcePair();

      // Verified client + unsupported scope -> 302 redirect with error=invalid_scope
      const badScopeUrl = new URL(`${SELF_HOSTED_ORIGIN}/api/oauth/authorize`);
      badScopeUrl.searchParams.set("client_id", clientId);
      badScopeUrl.searchParams.set("redirect_uri", validRedirect);
      badScopeUrl.searchParams.set("response_type", "code");
      badScopeUrl.searchParams.set("code_challenge", pkce.challenge);
      badScopeUrl.searchParams.set("code_challenge_method", "S256");
      badScopeUrl.searchParams.set("scope", "admin:everything");
      badScopeUrl.searchParams.set("state", "scope-err-state");
      const badScopeRes = await dispatchSelfHostedGateway(
        new Request(badScopeUrl.toString(), { method: "GET" }),
      );
      expect(badScopeRes.status).toBe(302);
      const badScopeLoc = new URL(badScopeRes.headers.get("location") ?? "");
      expect(badScopeLoc.searchParams.get("error")).toBe("invalid_scope");
      expect(badScopeLoc.searchParams.get("state")).toBe("scope-err-state");

      // Verified client + response_type=token -> 302 redirect with error=unsupported_response_type
      const badRespTypeUrl = new URL(
        `${SELF_HOSTED_ORIGIN}/api/oauth/authorize`,
      );
      badRespTypeUrl.searchParams.set("client_id", clientId);
      badRespTypeUrl.searchParams.set("redirect_uri", validRedirect);
      badRespTypeUrl.searchParams.set("response_type", "token");
      badRespTypeUrl.searchParams.set("state", "rt-err-state");
      const badRespTypeRes = await dispatchSelfHostedGateway(
        new Request(badRespTypeUrl.toString(), { method: "GET" }),
      );
      expect(badRespTypeRes.status).toBe(302);
      const badRespTypeLoc = new URL(
        badRespTypeRes.headers.get("location") ?? "",
      );
      expect(badRespTypeLoc.searchParams.get("error")).toBe(
        "unsupported_response_type",
      );
      expect(badRespTypeLoc.searchParams.get("state")).toBe("rt-err-state");

      // Verified client + missing PKCE -> 302 redirect with error=invalid_request
      const missingPkceUrl = new URL(
        `${SELF_HOSTED_ORIGIN}/api/oauth/authorize`,
      );
      missingPkceUrl.searchParams.set("client_id", clientId);
      missingPkceUrl.searchParams.set("redirect_uri", validRedirect);
      missingPkceUrl.searchParams.set("response_type", "code");
      missingPkceUrl.searchParams.set("state", "pkce-err-state");
      const missingPkceRes = await dispatchSelfHostedGateway(
        new Request(missingPkceUrl.toString(), { method: "GET" }),
      );
      expect(missingPkceRes.status).toBe(302);
      expect(
        new URL(missingPkceRes.headers.get("location") ?? "").searchParams.get(
          "error",
        ),
      ).toBe("invalid_request");

      // Verified client + cross-origin resource -> 302 redirect with error=invalid_target
      const badResourceUrl = new URL(
        `${SELF_HOSTED_ORIGIN}/api/oauth/authorize`,
      );
      badResourceUrl.searchParams.set("client_id", clientId);
      badResourceUrl.searchParams.set("redirect_uri", validRedirect);
      badResourceUrl.searchParams.set("response_type", "code");
      badResourceUrl.searchParams.set("code_challenge", pkce.challenge);
      badResourceUrl.searchParams.set("code_challenge_method", "S256");
      badResourceUrl.searchParams.set(
        "resource",
        "https://attacker.example/api/mcp",
      );
      const badResourceRes = await dispatchSelfHostedGateway(
        new Request(badResourceUrl.toString(), { method: "GET" }),
      );
      expect(badResourceRes.status).toBe(302);
      expect(
        new URL(badResourceRes.headers.get("location") ?? "").searchParams.get(
          "error",
        ),
      ).toBe("invalid_target");

      // Unknown client -> 400 HTML (NEVER redirects)
      const unknownClientUrl = new URL(
        `${SELF_HOSTED_ORIGIN}/api/oauth/authorize`,
      );
      unknownClientUrl.searchParams.set("client_id", "unknown-client");
      unknownClientUrl.searchParams.set("redirect_uri", validRedirect);
      unknownClientUrl.searchParams.set("response_type", "code");
      unknownClientUrl.searchParams.set("code_challenge", pkce.challenge);
      unknownClientUrl.searchParams.set("code_challenge_method", "S256");
      const unknownClientRes = await dispatchSelfHostedGateway(
        new Request(unknownClientUrl.toString(), { method: "GET" }),
      );
      expect(unknownClientRes.status).toBe(400);
      expect(unknownClientRes.headers.get("location")).toBeNull();

      // Unregistered redirect_uri on /authorize and /authorize/deny -> 400 HTML (NEVER redirects)
      const forgedRedirectUrl = new URL(
        `${SELF_HOSTED_ORIGIN}/api/oauth/authorize/deny`,
      );
      forgedRedirectUrl.searchParams.set("client_id", clientId);
      forgedRedirectUrl.searchParams.set(
        "redirect_uri",
        "https://attacker.example/steal",
      );
      forgedRedirectUrl.searchParams.set("state", "forged");
      const forgedDenyRes = await dispatchSelfHostedGateway(
        new Request(forgedRedirectUrl.toString(), { method: "GET" }),
      );
      expect(forgedDenyRes.status).toBe(400);
      expect(forgedDenyRes.headers.get("location")).toBeNull();
    });

    it("returns clean 401/400 JSON errors (never 500) on /oauth/authorize/complete", async () => {
      const { dispatchSelfHostedGateway } = createTestHarness();

      const registered = await registerClient(
        dispatchSelfHostedGateway,
        SELF_HOSTED_ORIGIN,
        {
          client_name: "Complete Error Client",
          redirect_uris: ["https://claude.ai/api/mcp/auth_callback"],
        },
      );
      const clientId = String(registered.payload.client_id);
      const pkce = createPkcePair();

      const unauthenticated = await dispatchSelfHostedGateway(
        new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/authorize/complete`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({}),
        }),
      );
      expect(unauthenticated.status).toBe(401);
      expect(await unauthenticated.json()).toMatchObject({
        error: "access_denied",
      });

      const malformedJson = await dispatchSelfHostedGateway(
        new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/authorize/complete`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${VALID_SESSION_TOKEN}`,
          },
          body: "{bad-json",
        }),
      );
      expect(malformedJson.status).toBe(400);
      expect(await malformedJson.json()).toMatchObject({
        error: "invalid_request",
      });

      const badScope = await dispatchSelfHostedGateway(
        new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/authorize/complete`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${VALID_SESSION_TOKEN}`,
          },
          body: JSON.stringify({
            authorizationRequest: {
              client_id: clientId,
              redirect_uri: "https://claude.ai/api/mcp/auth_callback",
              response_type: "code",
              scope: "bogus:scope",
              code_challenge: pkce.challenge,
              code_challenge_method: "S256",
              resource: `${SELF_HOSTED_ORIGIN}/api/mcp`,
            },
          }),
        }),
      );
      expect(badScope.status).toBe(400);
      expect(await badScope.json()).toMatchObject({
        error: "invalid_scope",
      });
    });
  });
});
