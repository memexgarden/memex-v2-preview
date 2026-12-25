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

describe("MCP OAuth token guards behind the self-hosted gateway", () => {
  clearMcpOAuthEnvForEachTest();

  it("lets one of two concurrent refreshes win and revokes the whole family", async () => {
    const { clientId, mintTokens, postForm, rows, send } =
      await createOAuthTestClient({ backend, viaGateway: true });
    const { refresh_token } = await mintTokens(MCP_RESOURCE);
    const refresh = () =>
      postForm("/oauth/token", {
        grant_type: "refresh_token",
        refresh_token,
        client_id: clientId,
        resource: MCP_RESOURCE,
      });

    const responses = await Promise.all([refresh(), refresh()]);
    const winner = responses.find((response) => response.status === 200)!;
    const loser = responses.find((response) => response !== winner)!;
    expect(loser.status).toBe(400);
    expect(await loser.json()).toMatchObject({ error: "invalid_grant" });

    const pair = (await winner.json()) as { access_token: string };
    const mcp = await callMcpInitialize(send, ORIGIN, pair.access_token);
    expect(mcp.status).toBe(401);
    const stored = [
      ...(await rows.ofClient("mcp_oauth_access_tokens", clientId)),
      ...(await rows.ofClient("mcp_oauth_refresh_tokens", clientId)),
    ];
    expect(stored).toHaveLength(4);
    expect(new Set(stored.map((row) => row.family_id)).size).toBe(1);
    expect(stored.filter((row) => row.revoked_at === null)).toEqual([]);
  });

  it("refuses a malformed token request and a code of another client", async () => {
    const { exchangeCode, issueCode, register, rows, send } =
      await createOAuthTestClient({ backend, viaGateway: true });
    const malformed = await send(
      new Request(`${ORIGIN}/api/oauth/token`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: '{"grant_type":',
      }),
    );
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toMatchObject({ error: "invalid_request" });

    const code = await issueCode(MCP_RESOURCE);
    const otherClientId = await register();
    const stolen = await exchangeCode(code, { client_id: otherClientId });
    expect(stolen.status).toBe(400);
    expect(await stolen.json()).toMatchObject({ error: "invalid_grant" });
    const row = await rows.find("mcp_oauth_authorization_codes", code);
    expect(row.consumed_at).toBeNull();
  });
});
