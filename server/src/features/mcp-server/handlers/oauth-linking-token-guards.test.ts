import { describe, expect, it } from "vitest";
import {
  clearMcpOAuthEnvForEachTest,
  SELF_HOSTED_ORIGIN,
  VALID_SESSION_TOKEN,
  callMcpInitialize,
  createPkcePair,
  createTestHarness,
  registerClient,
} from "./test-oauth-linking-harness";

describe("MCP OAuth 2.1 linking flows (black-box)", () => {
  clearMcpOAuthEnvForEachTest();

  describe("Workflow 4: Token Exchange, Refresh Rotation, Revocation, MCP Auth & Full E2E Lifecycle", () => {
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
  });
});
