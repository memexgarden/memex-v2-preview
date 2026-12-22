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
