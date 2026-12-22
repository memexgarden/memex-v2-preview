import { describe, expect, it } from "vitest";
import { extractResourceMetadataUrl } from "./oauth-linking-test-helpers";
import {
  clearMcpOAuthEnvForEachTest,
  HOSTED_ORIGIN,
  SELF_HOSTED_ORIGIN,
  VALID_SESSION_TOKEN,
  callMcpInitialize,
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

  describe("Workflow 4: Token Exchange, Refresh Rotation, Revocation, MCP Auth & Full E2E Lifecycle", () => {
    it.each([
      {
        label: "hosted (https://memex.garden)",
        mode: "hosted" as const,
        origin: HOSTED_ORIGIN,
      },
      {
        label: "self-hosted (https://memex.example.com)",
        mode: "self-hosted" as const,
        origin: SELF_HOSTED_ORIGIN,
      },
    ])(
      "completes full E2E OAuth lifecycle on $label: discover -> register -> authorize -> lookup -> complete -> token -> MCP initialize -> refresh -> revoke",
      async ({ mode, origin }) => {
        const harness = createTestHarness();
        const dispatch =
          mode === "hosted"
            ? async (req: Request) =>
                (await harness.dispatchHostedGateway(req)).response
            : (req: Request) => harness.dispatchSelfHostedGateway(req, origin);

        // 1. Unauthenticated MCP call yields 401 + resource_metadata URL
        const challenge = await callMcpInitialize(dispatch, origin);
        expect(challenge.status).toBe(401);
        const resourceMetadataUrl = extractResourceMetadataUrl(
          challenge.headers.get("www-authenticate"),
        );

        // 2. Discover Protected Resource Metadata + Authorization Server Metadata
        const prmRes = await dispatch(
          new Request(resourceMetadataUrl, { method: "GET" }),
        );
        expect(prmRes.status).toBe(200);
        const prm = (await prmRes.json()) as {
          resource: string;
          authorization_servers: string[];
        };
        expect(prm.resource).toBe(`${origin}/api/mcp`);
        expect(prm.authorization_servers).toEqual([`${origin}/api`]);

        const asMetadataRes = await dispatch(
          new Request(`${origin}/.well-known/oauth-authorization-server/api`, {
            method: "GET",
          }),
        );
        expect(asMetadataRes.status).toBe(200);
        const asMetadata = (await asMetadataRes.json()) as {
          registration_endpoint: string;
          authorization_endpoint: string;
          token_endpoint: string;
          revocation_endpoint: string;
        };
        expect(asMetadata.revocation_endpoint).toBe(
          `${origin}/api/oauth/revoke`,
        );

        // 3. Dynamic Client Registration
        const redirectUri = "https://claude.ai/api/mcp/auth_callback";
        const regRes = await dispatch(
          new Request(asMetadata.registration_endpoint, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              client_name: "Claude E2E Connector",
              redirect_uris: [redirectUri],
            }),
          }),
        );
        expect(regRes.status).toBe(201);
        const registered = (await regRes.json()) as {
          client_id: string;
        };

        // 4. Start Authorization (GET /api/oauth/authorize)
        const pkce = createPkcePair();
        const state = "e2e-opaque-state";
        const authStartUrl = new URL(asMetadata.authorization_endpoint);
        authStartUrl.searchParams.set("client_id", registered.client_id);
        authStartUrl.searchParams.set("redirect_uri", redirectUri);
        authStartUrl.searchParams.set("response_type", "code");
        authStartUrl.searchParams.set("scope", "api:read api:write");
        authStartUrl.searchParams.set("code_challenge", pkce.challenge);
        authStartUrl.searchParams.set("code_challenge_method", "S256");
        authStartUrl.searchParams.set("state", state);
        authStartUrl.searchParams.set("resource", prm.resource);

        const authStartRes = await dispatch(
          new Request(authStartUrl.toString(), { method: "GET" }),
        );
        expect(authStartRes.status).toBe(302);
        const consentPageUrl = new URL(
          authStartRes.headers.get("location") ?? "",
        );
        expect(consentPageUrl.origin).toBe(origin);
        expect(consentPageUrl.pathname).toBe("/auth");
        expect(consentPageUrl.searchParams.get("mode")).toBe("oauth-authorize");

        // 5. Consent page verifies client identity from server
        const lookupUrl = new URL(`${origin}/api/oauth/authorize/client`);
        lookupUrl.searchParams.set("client_id", registered.client_id);
        lookupUrl.searchParams.set("redirect_uri", redirectUri);
        const lookupRes = await dispatch(
          new Request(lookupUrl.toString(), { method: "GET" }),
        );
        expect(lookupRes.status).toBe(200);
        expect(await lookupRes.json()).toEqual({
          client_name: "Claude E2E Connector",
        });

        // 6. Consent page submits approval with session Bearer token
        const completeRes = await dispatch(
          new Request(`${origin}/api/oauth/authorize/complete`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              authorization: `Bearer ${VALID_SESSION_TOKEN}`,
            },
            body: JSON.stringify({
              authorizationRequest: {
                client_id: registered.client_id,
                redirect_uri: redirectUri,
                response_type: "code",
                state,
                scope: "api:read api:write",
                code_challenge: pkce.challenge,
                code_challenge_method: "S256",
                resource: prm.resource,
              },
            }),
          }),
        );
        expect(completeRes.status).toBe(200);
        const { redirectTo } = (await completeRes.json()) as {
          redirectTo: string;
        };
        const callbackUrl = new URL(redirectTo);
        const authCode = callbackUrl.searchParams.get("code");
        expect(authCode).toBeTruthy();
        expect(callbackUrl.searchParams.get("state")).toBe(state);

        // 7. Exchange code for tokens
        const tokenRes = await dispatch(
          new Request(asMetadata.token_endpoint, {
            method: "POST",
            headers: {
              "content-type": "application/x-www-form-urlencoded",
            },
            body: new URLSearchParams({
              grant_type: "authorization_code",
              code: authCode!,
              redirect_uri: redirectUri,
              client_id: registered.client_id,
              code_verifier: pkce.verifier,
              resource: prm.resource,
            }).toString(),
          }),
        );
        expect(tokenRes.status).toBe(200);
        const tokens = (await tokenRes.json()) as {
          access_token: string;
          refresh_token: string;
          token_type: string;
          resource: string;
        };
        expect(tokens.token_type).toBe("Bearer");
        expect(tokens.resource).toBe(prm.resource);

        // 8. Authenticated MCP initialize call succeeds
        const mcpRes = await callMcpInitialize(
          dispatch,
          origin,
          tokens.access_token,
        );
        expect(mcpRes.status).toBe(200);
        const mcpBody = (await mcpRes.json()) as {
          jsonrpc: string;
          id: number;
          result?: { serverInfo?: { name?: string } };
        };
        expect(mcpBody.jsonrpc).toBe("2.0");
        expect(mcpBody.result?.serverInfo?.name).toBeTruthy();

        // 9. Refresh token rotation: old refresh fails, new access token works
        const refreshRes = await dispatch(
          new Request(asMetadata.token_endpoint, {
            method: "POST",
            headers: {
              "content-type": "application/x-www-form-urlencoded",
            },
            body: new URLSearchParams({
              grant_type: "refresh_token",
              refresh_token: tokens.refresh_token,
              client_id: registered.client_id,
              resource: prm.resource,
            }).toString(),
          }),
        );
        expect(refreshRes.status).toBe(200);
        const refreshed = (await refreshRes.json()) as {
          access_token: string;
          refresh_token: string;
        };
        expect(refreshed.access_token).not.toBe(tokens.access_token);
        expect(refreshed.refresh_token).not.toBe(tokens.refresh_token);

        const mcpWithRefreshedToken = await callMcpInitialize(
          dispatch,
          origin,
          refreshed.access_token,
        );
        expect(mcpWithRefreshedToken.status).toBe(200);

        // 10. Revoke access & refresh tokens -> subsequent MCP call & refresh fail
        const revokeAccess = await dispatch(
          new Request(asMetadata.revocation_endpoint, {
            method: "POST",
            headers: {
              "content-type": "application/x-www-form-urlencoded",
            },
            body: new URLSearchParams({
              token: refreshed.access_token,
              token_type_hint: "access_token",
              client_id: registered.client_id,
            }).toString(),
          }),
        );
        expect(revokeAccess.status).toBe(200);

        const mcpAfterRevoke = await callMcpInitialize(
          dispatch,
          origin,
          refreshed.access_token,
        );
        expect(mcpAfterRevoke.status).toBe(401);
        expect(mcpAfterRevoke.headers.get("www-authenticate")).toContain(
          'error="invalid_token"',
        );

        const revokeRefresh = await dispatch(
          new Request(asMetadata.revocation_endpoint, {
            method: "POST",
            headers: {
              "content-type": "application/x-www-form-urlencoded",
            },
            body: new URLSearchParams({
              token: refreshed.refresh_token,
              token_type_hint: "refresh_token",
              client_id: registered.client_id,
            }).toString(),
          }),
        );
        expect(revokeRefresh.status).toBe(200);

        const refreshAfterRevoke = await dispatch(
          new Request(asMetadata.token_endpoint, {
            method: "POST",
            headers: {
              "content-type": "application/x-www-form-urlencoded",
            },
            body: new URLSearchParams({
              grant_type: "refresh_token",
              refresh_token: refreshed.refresh_token,
              client_id: registered.client_id,
              resource: prm.resource,
            }).toString(),
          }),
        );
        expect(refreshAfterRevoke.status).toBe(400);
        expect(await refreshAfterRevoke.json()).toMatchObject({
          error: "invalid_grant",
        });

        // Replay revokes the first access token too, even after the
        // connector explicitly revoked its replacement.
        const replayOldRefresh = await dispatch(
          new Request(asMetadata.token_endpoint, {
            method: "POST",
            headers: {
              "content-type": "application/x-www-form-urlencoded",
            },
            body: new URLSearchParams({
              grant_type: "refresh_token",
              refresh_token: tokens.refresh_token,
              client_id: registered.client_id,
              resource: prm.resource,
            }).toString(),
          }),
        );
        expect(replayOldRefresh.status).toBe(400);
        expect(await replayOldRefresh.json()).toMatchObject({
          error: "invalid_grant",
        });

        const original = await callMcpInitialize(
          dispatch,
          origin,
          tokens.access_token,
        );
        expect(original.status).toBe(401);
      },
    );

    it("supports JSON bodies, Authorization: Basic client_id, and root-origin-to-MCP grant upgrade", async () => {
      const { dispatchSelfHostedGateway } = createTestHarness();

      const registered = await registerClient(
        dispatchSelfHostedGateway,
        SELF_HOSTED_ORIGIN,
        {
          client_name: "ChatGPT Connector",
          redirect_uris: [
            "https://chatgpt.com/connector_platform_oauth_redirect",
          ],
        },
      );
      const clientId = String(registered.payload.client_id);
      const redirectUri =
        "https://chatgpt.com/connector_platform_oauth_redirect";
      const pkce = createPkcePair();

      // Issue code with root origin resource (simulating ChatGPT omitting `resource` on /authorize)
      const completeRes = await dispatchSelfHostedGateway(
        new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/authorize/complete`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${VALID_SESSION_TOKEN}`,
          },
          body: JSON.stringify({
            authorizationRequest: {
              client_id: clientId,
              redirect_uri: redirectUri,
              response_type: "code",
              code_challenge: pkce.challenge,
              code_challenge_method: "S256",
              resource: SELF_HOSTED_ORIGIN,
            },
          }),
        }),
      );
      expect(completeRes.status).toBe(200);
      const { redirectTo } = (await completeRes.json()) as {
        redirectTo: string;
      };
      const code = new URL(redirectTo).searchParams.get("code")!;

      // Exchange using JSON body + Authorization: Basic for client_id + upgraded resource=/api/mcp
      const basicHeader = `Basic ${Buffer.from(`${clientId}:`).toString("base64")}`;
      const tokenRes = await dispatchSelfHostedGateway(
        new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/token`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: basicHeader,
          },
          body: JSON.stringify({
            grant_type: "authorization_code",
            code,
            redirect_uri: redirectUri,
            code_verifier: pkce.verifier,
            resource: `${SELF_HOSTED_ORIGIN}/api/mcp`,
          }),
        }),
      );
      expect(tokenRes.status).toBe(200);
      const tokens = (await tokenRes.json()) as {
        access_token: string;
        refresh_token: string;
        resource: string;
      };
      expect(tokens.resource).toBe(`${SELF_HOSTED_ORIGIN}/api/mcp`);

      const mcpRes = await callMcpInitialize(
        dispatchSelfHostedGateway,
        SELF_HOSTED_ORIGIN,
        tokens.access_token,
      );
      expect(mcpRes.status).toBe(200);
    });

    it("enforces single-use atomic refresh rotation under concurrent Promise.all requests", async () => {
      const { dispatchSelfHostedGateway } = createTestHarness();

      const registered = await registerClient(
        dispatchSelfHostedGateway,
        SELF_HOSTED_ORIGIN,
        {
          client_name: "Concurrent Refresh Client",
          redirect_uris: ["https://claude.ai/api/mcp/auth_callback"],
        },
      );
      const clientId = String(registered.payload.client_id);
      const redirectUri = "https://claude.ai/api/mcp/auth_callback";
      const pkce = createPkcePair();

      const completeRes = await dispatchSelfHostedGateway(
        new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/authorize/complete`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${VALID_SESSION_TOKEN}`,
          },
          body: JSON.stringify({
            authorizationRequest: {
              client_id: clientId,
              redirect_uri: redirectUri,
              response_type: "code",
              code_challenge: pkce.challenge,
              code_challenge_method: "S256",
              resource: `${SELF_HOSTED_ORIGIN}/api/mcp`,
            },
          }),
        }),
      );
      const code = new URL(
        ((await completeRes.json()) as { redirectTo: string }).redirectTo,
      ).searchParams.get("code")!;

      const tokenRes = await dispatchSelfHostedGateway(
        new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/token`, {
          method: "POST",
          headers: {
            "content-type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams({
            grant_type: "authorization_code",
            code,
            redirect_uri: redirectUri,
            client_id: clientId,
            code_verifier: pkce.verifier,
            resource: `${SELF_HOSTED_ORIGIN}/api/mcp`,
          }).toString(),
        }),
      );
      const { refresh_token: refreshToken } = (await tokenRes.json()) as {
        refresh_token: string;
      };

      const makeRefreshRequest = () =>
        dispatchSelfHostedGateway(
          new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/token`, {
            method: "POST",
            headers: {
              "content-type": "application/x-www-form-urlencoded",
            },
            body: new URLSearchParams({
              grant_type: "refresh_token",
              refresh_token: refreshToken,
              client_id: clientId,
              resource: `${SELF_HOSTED_ORIGIN}/api/mcp`,
            }).toString(),
          }),
        );

      const [first, second] = await Promise.all([
        makeRefreshRequest(),
        makeRefreshRequest(),
      ]);

      const statuses = [first.status, second.status].sort((a, b) => a - b);
      expect(statuses).toEqual([200, 400]);

      const winner = first.status === 200 ? first : second;
      const pair = (await winner.json()) as { access_token: string };
      const mcp = await callMcpInitialize(
        dispatchSelfHostedGateway,
        SELF_HOSTED_ORIGIN,
        pair.access_token,
      );
      expect(mcp.status).toBe(401);

      const failedResponse = first.status === 400 ? first : second;
      expect(await failedResponse.json()).toMatchObject({
        error: "invalid_grant",
      });
    });

    it("rejects code replay, wrong PKCE verifier, wrong redirect_uri, wrong client_id, expired code, cross-origin resource, and malformed JSON", async () => {
      const { storage, dispatchSelfHostedGateway } = createTestHarness();

      const clientA = await registerClient(
        dispatchSelfHostedGateway,
        SELF_HOSTED_ORIGIN,
        {
          client_name: "Client A",
          redirect_uris: ["https://claude.ai/api/mcp/auth_callback"],
        },
      );
      const clientB = await registerClient(
        dispatchSelfHostedGateway,
        SELF_HOSTED_ORIGIN,
        {
          client_name: "Client B",
          redirect_uris: ["https://claude.ai/api/mcp/auth_callback"],
        },
      );
      const clientAId = String(clientA.payload.client_id);
      const clientBId = String(clientB.payload.client_id);
      const redirectUri = "https://claude.ai/api/mcp/auth_callback";

      const issueCode = async (pkce = createPkcePair()) => {
        const res = await dispatchSelfHostedGateway(
          new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/authorize/complete`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              authorization: `Bearer ${VALID_SESSION_TOKEN}`,
            },
            body: JSON.stringify({
              authorizationRequest: {
                client_id: clientAId,
                redirect_uri: redirectUri,
                response_type: "code",
                code_challenge: pkce.challenge,
                code_challenge_method: "S256",
                resource: `${SELF_HOSTED_ORIGIN}/api/mcp`,
              },
            }),
          }),
        );
        const { redirectTo } = (await res.json()) as {
          redirectTo: string;
        };
        return {
          code: new URL(redirectTo).searchParams.get("code")!,
          pkce,
        };
      };

      // Malformed JSON -> 400 invalid_request
      const badJson = await dispatchSelfHostedGateway(
        new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/token`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: '{"grant_type":',
        }),
      );
      expect(badJson.status).toBe(400);
      expect(await badJson.json()).toMatchObject({
        error: "invalid_request",
      });

      // Wrong PKCE verifier -> 400 invalid_grant
      const c1 = await issueCode();
      const wrongVerifier = await dispatchSelfHostedGateway(
        new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/token`, {
          method: "POST",
          headers: {
            "content-type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams({
            grant_type: "authorization_code",
            code: c1.code,
            redirect_uri: redirectUri,
            client_id: clientAId,
            code_verifier: "wrong-verifier-value-that-is-long-enough-123456",
          }).toString(),
        }),
      );
      expect(wrongVerifier.status).toBe(400);
      expect(await wrongVerifier.json()).toMatchObject({
        error: "invalid_grant",
      });

      // Wrong redirect_uri -> 400 invalid_grant
      const c2 = await issueCode();
      const wrongRedirect = await dispatchSelfHostedGateway(
        new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/token`, {
          method: "POST",
          headers: {
            "content-type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams({
            grant_type: "authorization_code",
            code: c2.code,
            redirect_uri: "https://claude.ai/other",
            client_id: clientAId,
            code_verifier: c2.pkce.verifier,
          }).toString(),
        }),
      );
      expect(wrongRedirect.status).toBe(400);
      expect(await wrongRedirect.json()).toMatchObject({
        error: "invalid_grant",
      });

      // Wrong client_id -> 400 invalid_grant
      const c3 = await issueCode();
      const wrongClient = await dispatchSelfHostedGateway(
        new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/token`, {
          method: "POST",
          headers: {
            "content-type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams({
            grant_type: "authorization_code",
            code: c3.code,
            redirect_uri: redirectUri,
            client_id: clientBId,
            code_verifier: c3.pkce.verifier,
          }).toString(),
        }),
      );
      expect(wrongClient.status).toBe(400);
      expect(await wrongClient.json()).toMatchObject({
        error: "invalid_grant",
      });

      // Expired code -> 400 invalid_grant
      const c4 = await issueCode();
      storage.expireAuthorizationCode(c4.code);
      const expiredCode = await dispatchSelfHostedGateway(
        new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/token`, {
          method: "POST",
          headers: {
            "content-type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams({
            grant_type: "authorization_code",
            code: c4.code,
            redirect_uri: redirectUri,
            client_id: clientAId,
            code_verifier: c4.pkce.verifier,
          }).toString(),
        }),
      );
      expect(expiredCode.status).toBe(400);
      expect(await expiredCode.json()).toMatchObject({
        error: "invalid_grant",
      });

      // Cross-origin resource -> 400 invalid_target
      const c5 = await issueCode();
      const crossOriginResource = await dispatchSelfHostedGateway(
        new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/token`, {
          method: "POST",
          headers: {
            "content-type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams({
            grant_type: "authorization_code",
            code: c5.code,
            redirect_uri: redirectUri,
            client_id: clientAId,
            code_verifier: c5.pkce.verifier,
            resource: "https://evil.example/api/mcp",
          }).toString(),
        }),
      );
      expect(crossOriginResource.status).toBe(400);
      expect(await crossOriginResource.json()).toMatchObject({
        error: "invalid_target",
      });

      // Code replay -> first succeeds, second fails with 400 invalid_grant
      const c6 = await issueCode();
      const firstExchange = await dispatchSelfHostedGateway(
        new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/token`, {
          method: "POST",
          headers: {
            "content-type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams({
            grant_type: "authorization_code",
            code: c6.code,
            redirect_uri: redirectUri,
            client_id: clientAId,
            code_verifier: c6.pkce.verifier,
            resource: `${SELF_HOSTED_ORIGIN}/api/mcp`,
          }).toString(),
        }),
      );
      expect(firstExchange.status).toBe(200);

      const replayExchange = await dispatchSelfHostedGateway(
        new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/token`, {
          method: "POST",
          headers: {
            "content-type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams({
            grant_type: "authorization_code",
            code: c6.code,
            redirect_uri: redirectUri,
            client_id: clientAId,
            code_verifier: c6.pkce.verifier,
            resource: `${SELF_HOSTED_ORIGIN}/api/mcp`,
          }).toString(),
        }),
      );
      expect(replayExchange.status).toBe(400);
      expect(await replayExchange.json()).toMatchObject({
        error: "invalid_grant",
      });
    });

    it("enforces RFC 7009 token revocation semantics and rejects expired tokens and disabled clients on /api/mcp", async () => {
      const { storage, dispatchSelfHostedGateway } = createTestHarness();

      const clientA = await registerClient(
        dispatchSelfHostedGateway,
        SELF_HOSTED_ORIGIN,
        {
          client_name: "Client A",
          redirect_uris: ["https://claude.ai/api/mcp/auth_callback"],
        },
      );
      const clientB = await registerClient(
        dispatchSelfHostedGateway,
        SELF_HOSTED_ORIGIN,
        {
          client_name: "Client B",
          redirect_uris: ["https://claude.ai/api/mcp/auth_callback"],
        },
      );
      const clientAId = String(clientA.payload.client_id);
      const clientBId = String(clientB.payload.client_id);
      const redirectUri = "https://claude.ai/api/mcp/auth_callback";

      const mintTokenPair = async (clientId: string) => {
        const pkce = createPkcePair();
        const completeRes = await dispatchSelfHostedGateway(
          new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/authorize/complete`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              authorization: `Bearer ${VALID_SESSION_TOKEN}`,
            },
            body: JSON.stringify({
              authorizationRequest: {
                client_id: clientId,
                redirect_uri: redirectUri,
                response_type: "code",
                code_challenge: pkce.challenge,
                code_challenge_method: "S256",
                resource: `${SELF_HOSTED_ORIGIN}/api/mcp`,
              },
            }),
          }),
        );
        const code = new URL(
          ((await completeRes.json()) as { redirectTo: string }).redirectTo,
        ).searchParams.get("code")!;
        const tokenRes = await dispatchSelfHostedGateway(
          new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/token`, {
            method: "POST",
            headers: {
              "content-type": "application/x-www-form-urlencoded",
            },
            body: new URLSearchParams({
              grant_type: "authorization_code",
              code,
              redirect_uri: redirectUri,
              client_id: clientId,
              code_verifier: pkce.verifier,
              resource: `${SELF_HOSTED_ORIGIN}/api/mcp`,
            }).toString(),
          }),
        );
        return (await tokenRes.json()) as {
          access_token: string;
          refresh_token: string;
        };
      };

      const tokensA = await mintTokenPair(clientAId);
      const tokensB = await mintTokenPair(clientBId);

      // Cross-client revocation returns 200 without revoking Client A's token
      const crossClientRevoke = await dispatchSelfHostedGateway(
        new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/revoke`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            token: tokensA.access_token,
            client_id: clientBId,
          }),
        }),
      );
      expect(crossClientRevoke.status).toBe(200);
      expect(
        (
          await callMcpInitialize(
            dispatchSelfHostedGateway,
            SELF_HOSTED_ORIGIN,
            tokensA.access_token,
          )
        ).status,
      ).toBe(200);

      // Unknown token returns idempotent 200
      const unknownTokenRevoke = await dispatchSelfHostedGateway(
        new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/revoke`, {
          method: "POST",
          headers: {
            "content-type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams({
            token: "nonexistent-token",
            client_id: clientAId,
          }).toString(),
        }),
      );
      expect(unknownTokenRevoke.status).toBe(200);

      // Unknown client_id returns 401 invalid_client
      const unknownClientRevoke = await dispatchSelfHostedGateway(
        new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/revoke`, {
          method: "POST",
          headers: {
            "content-type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams({
            token: tokensA.access_token,
            client_id: "unknown-client-id",
          }).toString(),
        }),
      );
      expect(unknownClientRevoke.status).toBe(401);
      expect(await unknownClientRevoke.json()).toMatchObject({
        error: "invalid_client",
      });

      // Malformed JSON returns 400 invalid_request
      const badRevokeJson = await dispatchSelfHostedGateway(
        new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/revoke`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{not-json",
        }),
      );
      expect(badRevokeJson.status).toBe(400);
      expect(await badRevokeJson.json()).toMatchObject({
        error: "invalid_request",
      });

      // Revoke via Authorization: Basic without token_type_hint works for refresh tokens too
      const basicA = `Basic ${Buffer.from(`${clientAId}:`).toString("base64")}`;
      const revokeARefresh = await dispatchSelfHostedGateway(
        new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/revoke`, {
          method: "POST",
          headers: {
            "content-type": "application/x-www-form-urlencoded",
            authorization: basicA,
          },
          body: new URLSearchParams({
            token: tokensA.refresh_token,
          }).toString(),
        }),
      );
      expect(revokeARefresh.status).toBe(200);
      // Idempotent repeat revocation returns 200
      const repeatRevoke = await dispatchSelfHostedGateway(
        new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/revoke`, {
          method: "POST",
          headers: {
            "content-type": "application/x-www-form-urlencoded",
            authorization: basicA,
          },
          body: new URLSearchParams({
            token: tokensA.refresh_token,
          }).toString(),
        }),
      );
      expect(repeatRevoke.status).toBe(200);

      // Expired access token is rejected on /api/mcp with 401 invalid_token
      storage.expireAccessToken(tokensA.access_token);
      const expiredMcpRes = await callMcpInitialize(
        dispatchSelfHostedGateway,
        SELF_HOSTED_ORIGIN,
        tokensA.access_token,
      );
      expect(expiredMcpRes.status).toBe(401);
      expect(expiredMcpRes.headers.get("www-authenticate")).toContain(
        'error="invalid_token"',
      );

      // Disabling Client B immediately rejects Client B's otherwise active access token on /api/mcp
      expect(
        (
          await callMcpInitialize(
            dispatchSelfHostedGateway,
            SELF_HOSTED_ORIGIN,
            tokensB.access_token,
          )
        ).status,
      ).toBe(200);
      storage.disableClient(clientBId);
      const disabledClientMcpRes = await callMcpInitialize(
        dispatchSelfHostedGateway,
        SELF_HOSTED_ORIGIN,
        tokensB.access_token,
      );
      expect(disabledClientMcpRes.status).toBe(401);
      expect(disabledClientMcpRes.headers.get("www-authenticate")).toContain(
        'error="invalid_token"',
      );
    });
  });
});
