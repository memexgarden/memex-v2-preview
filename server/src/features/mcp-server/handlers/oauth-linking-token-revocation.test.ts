import { beforeAll, describe, expect, it } from "vitest";
import { createTestBackend, type TestBackend } from "../../core/tests/api";
import {
  callMcpInitialize,
  clearMcpOAuthEnvForEachTest,
  SELF_HOSTED_ORIGIN as ORIGIN,
} from "./test-oauth-linking-harness";
import { createOAuthTestClient } from "./test-oauth-linking-helpers";

const MCP_RESOURCE = `${ORIGIN}/api/mcp`;

let backend: TestBackend;

beforeAll(async () => {
  backend = await createTestBackend();
  return () => backend.close();
});

const createClient = () => createOAuthTestClient({ backend, viaGateway: true });

describe("MCP OAuth revocation behind the self-hosted gateway", () => {
  clearMcpOAuthEnvForEachTest();

  it("follows RFC 7009 for foreign, unknown and repeated tokens", async () => {
    const { clientId, mintTokens, post, postForm, register, rows, send } =
      await createClient();
    const tokens = await mintTokens(MCP_RESOURCE);

    const foreign = await post("/oauth/revoke", {
      token: tokens.access_token,
      client_id: await register(),
    });
    expect(foreign.status).toBe(200);
    expect(
      (await callMcpInitialize(send, ORIGIN, tokens.access_token)).status,
    ).toBe(200);

    const unknownToken = await postForm("/oauth/revoke", {
      token: "nonexistent-token",
      client_id: clientId,
    });
    expect(unknownToken.status).toBe(200);

    const unknownClient = await postForm("/oauth/revoke", {
      token: tokens.access_token,
      client_id: "unknown-client-id",
    });
    expect(unknownClient.status).toBe(401);
    expect(await unknownClient.json()).toMatchObject({
      error: "invalid_client",
    });

    const malformed = await send(
      new Request(`${ORIGIN}/api/oauth/revoke`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{not-json",
      }),
    );
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toMatchObject({ error: "invalid_request" });

    // The client ID can come from Basic authorization, without a type hint.
    const revokeRefresh = () =>
      postForm(
        "/oauth/revoke",
        { token: tokens.refresh_token },
        {
          authorization: `Basic ${Buffer.from(`${clientId}:`).toString("base64")}`,
        },
      );
    const readRevokedAt = async () =>
      (await rows.find("mcp_oauth_refresh_tokens", tokens.refresh_token))
        .revoked_at;
    expect((await revokeRefresh()).status).toBe(200);
    const revokedAt = await readRevokedAt();
    expect(revokedAt).not.toBeNull();
    expect((await revokeRefresh()).status).toBe(200);
    expect(await readRevokedAt()).toEqual(revokedAt);
  });

  it("refuses an expired access token and the token of a disabled client on /api/mcp", async () => {
    const { clientId, mintTokens, rows, send } = await createClient();
    const expired = await mintTokens(MCP_RESOURCE);
    const active = await mintTokens(MCP_RESOURCE);
    const call = async (accessToken: string) => {
      const response = await callMcpInitialize(send, ORIGIN, accessToken);
      return {
        status: response.status,
        isInvalidToken: response.headers
          .get("www-authenticate")
          ?.includes('error="invalid_token"'),
      };
    };
    const refused = { status: 401, isInvalidToken: true };

    await rows.change("mcp_oauth_access_tokens", expired.access_token, {
      expires_at: new Date(Date.now() - 60_000),
    });
    expect(await call(expired.access_token)).toEqual(refused);

    expect(await call(active.access_token)).toMatchObject({ status: 200 });
    await rows.disableClient(clientId);
    expect(await call(active.access_token)).toEqual(refused);
  });
});
