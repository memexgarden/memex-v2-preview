import { beforeAll, describe, expect, it } from "vitest";
import { createTestBackend, type TestBackend } from "../../core/tests/api";
import { extractResourceMetadataUrl } from "./test-oauth-linking-helpers";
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

let backend: TestBackend;

beforeAll(async () => {
  backend = await createTestBackend();
  return () => backend.close();
});

/** The gateways on the real database, with a session of a new user. */
async function createHarness() {
  const user = await backend.createUser();
  return createTestHarness({
    db: backend.serviceClient,
    sessions: new Map([[VALID_SESSION_TOKEN, user.id]]),
  });
}

describe("MCP OAuth 2.1 linking flows (black-box)", () => {
  clearMcpOAuthEnvForEachTest();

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
        const harness = await createHarness();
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
      const { dispatchSelfHostedGateway } = await createHarness();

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
  });
});
