import { describe, expect, it, vi } from "vitest";
import {
  clearMcpOAuthEnvForEachTest,
  SELF_HOSTED_ORIGIN as ORIGIN,
  TEST_USER_ID,
  callMcpInitialize,
  createTestHarness,
} from "./test-oauth-linking-harness";
import { createOAuthTestClient } from "./oauth-linking-test-helpers";
import { sha256Base64Url } from "./test-oauth-linking-storage";

const REDIRECT_URI = "https://connector.example/callback";
const MCP_RESOURCE = `${ORIGIN}/api/mcp`;
const NOW = new Date("2026-03-04T05:06:07.000Z");
const IN_ONE_HOUR = "2026-03-04T06:06:07.000Z";
const IN_THIRTY_DAYS = "2026-04-03T05:06:07.000Z";
// The local demo account of @app/common/features/demo-mode/types.
const DEMO_USER_ID = "11111111-1111-4111-8111-111111111111";

async function createClient() {
  const harness = createTestHarness();
  const client = await createOAuthTestClient({
    harness,
    origin: ORIGIN,
    redirectUri: REDIRECT_URI,
  });
  return { harness, storage: harness.storage, ...client };
}

type TokenBody = {
  access_token: string;
  refresh_token: string;
};

function expectUncached(response: Response) {
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("pragma")).toBe("no-cache");
}

async function refusal(response: Response) {
  expectUncached(response);
  return { status: response.status, ...(await response.json()) };
}

function invalidGrant(description: string) {
  return {
    status: 400,
    error: "invalid_grant",
    error_description: description,
  };
}

describe("MCP OAuth token contract", () => {
  clearMcpOAuthEnvForEachTest();

  it("exchanges a code for hashed tokens of one family with the documented lifetimes", async () => {
    const { clientId, exchangeCode, issueCode, storage } = await createClient();
    const code = await issueCode(MCP_RESOURCE, "api:read");
    // The code was issued with the real clock, so only its expiry moves.
    storage.codes.get(sha256Base64Url(code))!.expires_at = IN_ONE_HOUR;
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    const response = await exchangeCode(code);
    vi.useRealTimers();
    const body = (await response.json()) as TokenBody;

    expect(response.status).toBe(200);
    expectUncached(response);
    expect(body.access_token).toMatch(/^[\w-]{43}$/);
    expect(body.refresh_token).toMatch(/^[\w-]{43}$/);
    expect(body).toEqual({
      access_token: body.access_token,
      token_type: "Bearer",
      expires_in: 3600,
      refresh_token: body.refresh_token,
      scope: "api:read",
      resource: MCP_RESOURCE,
    });

    const [accessToken] = [...storage.accessTokens.values()];
    const [refreshToken] = [...storage.refreshTokens.values()];
    const grant = {
      client_id: clientId,
      user_id: TEST_USER_ID,
      resource: MCP_RESOURCE,
      scope: "api:read",
      family_id: accessToken.family_id,
    };
    expect(accessToken.family_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(accessToken).toMatchObject({
      ...grant,
      token_hash: sha256Base64Url(body.access_token),
      expires_at: IN_ONE_HOUR,
    });
    expect(refreshToken).toMatchObject({
      ...grant,
      token_hash: sha256Base64Url(body.refresh_token),
      expires_at: IN_THIRTY_DAYS,
    });
  });

  it("checks the target, the client and the grant type before the grant", async () => {
    const { clientId, storage, token } = await createClient();

    expect(
      await refusal(
        await token({
          resource: "https://attacker.example/api/mcp",
          client_id: null,
        }),
      ),
    ).toEqual({
      status: 400,
      error: "invalid_target",
      error_description: "Unsupported resource requested.",
    });
    expect(await refusal(await token({ client_id: null }))).toEqual({
      status: 401,
      error: "invalid_client",
      error_description: "Missing client_id.",
    });
    expect(await refusal(await token({ client_id: "unknown" }))).toEqual({
      status: 401,
      error: "invalid_client",
      error_description: "Unknown connector client.",
    });
    expect(await refusal(await token({ grant_type: "password" }))).toEqual({
      status: 400,
      error: "unsupported_grant_type",
      error_description:
        "Supported grant types are authorization_code and refresh_token.",
    });
    expect(
      await refusal(await token({ grant_type: "authorization_code" })),
    ).toEqual({
      status: 400,
      error: "invalid_request",
      error_description: "Missing code, redirect_uri, or code_verifier.",
    });
    expect(await refusal(await token({ grant_type: "refresh_token" }))).toEqual(
      {
        status: 400,
        error: "invalid_request",
        error_description: "Missing refresh_token.",
      },
    );
    storage.disableClient(clientId);
    expect(
      await refusal(await token({ grant_type: "password" })),
    ).toMatchObject({ status: 401, error: "invalid_client" });
  });

  it("checks code expiry, client, redirect URI, PKCE and resource in that order and keeps the code usable", async () => {
    const { clientId, exchangeCode, issueCode, storage } = await createClient();
    const code = await issueCode(MCP_RESOURCE);
    const row = storage.codes.get(sha256Base64Url(code))!;
    const faults: Record<string, string> = {
      redirect_uri: "https://connector.example/other",
      code_verifier: "wrong-verifier-value-that-is-long-enough-123456",
      // The code is for the MCP resource, so the wider root is refused.
      resource: ORIGIN,
    };
    const attempt = async () => refusal(await exchangeCode(code, faults));

    const { expires_at: expiresAt } = row;
    row.expires_at = new Date(Date.now() - 60_000).toISOString();
    row.client_id = "other-client";
    expect(await attempt()).toEqual(
      invalidGrant("The authorization code has expired."),
    );
    row.expires_at = expiresAt;
    expect(await attempt()).toEqual(
      invalidGrant("Authorization code was issued to a different client."),
    );
    row.client_id = clientId;
    expect(await attempt()).toEqual(invalidGrant("Redirect URI mismatch."));
    delete faults.redirect_uri;
    expect(await attempt()).toEqual(invalidGrant("PKCE verification failed."));
    delete faults.code_verifier;
    expect(await attempt()).toEqual({
      status: 400,
      error: "invalid_target",
      error_description: "Resource parameter mismatch.",
    });
    row.code_challenge_method = "plain";
    delete faults.resource;
    expect(await attempt()).toEqual(invalidGrant("PKCE verification failed."));
    row.code_challenge_method = "S256";

    expect(storage.accessTokens.size).toBe(0);
    expect((await exchangeCode(code)).status).toBe(200);
    expect(await attempt()).toEqual(
      invalidGrant(
        "The authorization code is invalid or has already been used.",
      ),
    );
  });

  it("lets only one of two concurrent exchanges use a code", async () => {
    const { exchangeCode, issueCode, storage } = await createClient();
    const code = await issueCode(MCP_RESOURCE);

    const responses = await Promise.all([
      exchangeCode(code),
      exchangeCode(code),
    ]);
    const refused = responses.find((response) => response.status !== 200)!;
    expect(responses.filter((response) => response.ok)).toHaveLength(1);
    expect(await refusal(refused)).toEqual(
      invalidGrant(
        "The authorization code has expired or has already been used.",
      ),
    );
    expect(storage.accessTokens.size).toBe(1);
  });

  it("does not issue or rotate tokens for the read-only demo account", async () => {
    const { exchangeCode, issueCode, mintTokens, storage, token } =
      await createClient();
    const tokens = await mintTokens(MCP_RESOURCE);
    const code = await issueCode(MCP_RESOURCE);
    const codeRow = storage.codes.get(sha256Base64Url(code))!;
    const refreshRow = storage.refreshTokens.get(
      sha256Base64Url(tokens.refresh_token),
    )!;
    codeRow.user_id = DEMO_USER_ID;
    refreshRow.user_id = DEMO_USER_ID;

    const readOnly = { errorCode: "READ_ONLY_DEMO_ACCOUNT" };
    await expect(exchangeCode(code)).rejects.toMatchObject(readOnly);
    await expect(
      token({
        grant_type: "refresh_token",
        refresh_token: tokens.refresh_token,
      }),
    ).rejects.toMatchObject(readOnly);
    expect(codeRow.consumed_at).toBeNull();
    expect(refreshRow.rotated_at).toBeNull();
  });

  it("rotates a refresh token inside its family and keeps its scope", async () => {
    const { mintTokens, storage, token } = await createClient();
    const tokens = await mintTokens(ORIGIN, "api:read");
    const oldRow = storage.refreshTokens.get(
      sha256Base64Url(tokens.refresh_token),
    )!;

    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    // The root grant also covers this instance's MCP resource.
    const response = await token({
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
      resource: MCP_RESOURCE,
    });
    vi.useRealTimers();
    const body = (await response.json()) as TokenBody;

    expect(response.status).toBe(200);
    expectUncached(response);
    expect(body).toEqual({
      access_token: body.access_token,
      token_type: "Bearer",
      expires_in: 3600,
      refresh_token: body.refresh_token,
      scope: "api:read",
      resource: MCP_RESOURCE,
    });
    expect(
      storage.accessTokens.get(sha256Base64Url(body.access_token)),
    ).toMatchObject({
      family_id: oldRow.family_id,
      resource: MCP_RESOURCE,
      expires_at: IN_ONE_HOUR,
    });
    expect(
      storage.refreshTokens.get(sha256Base64Url(body.refresh_token)),
    ).toMatchObject({
      family_id: oldRow.family_id,
      resource: MCP_RESOURCE,
      expires_at: IN_THIRTY_DAYS,
    });
    expect(oldRow.rotated_at).not.toBeNull();
  });

  it("refuses an unknown, foreign, narrower or expired refresh token without using it up", async () => {
    const { clientId, mintTokens, storage, token } = await createClient();
    const { refresh_token } = await mintTokens(MCP_RESOURCE);
    const row = storage.refreshTokens.get(sha256Base64Url(refresh_token))!;
    const refresh = async (overrides: Record<string, string> = {}) =>
      refusal(
        await token({
          grant_type: "refresh_token",
          refresh_token,
          ...overrides,
        }),
      );

    expect(await refresh({ refresh_token: "unknown" })).toEqual(
      invalidGrant("Unknown refresh token."),
    );
    row.client_id = "other-client";
    expect(await refresh({ resource: ORIGIN })).toEqual(
      invalidGrant("Refresh token was issued to a different client."),
    );
    row.client_id = clientId;
    expect(await refresh({ resource: ORIGIN })).toEqual({
      status: 400,
      error: "invalid_target",
      error_description: "Resource parameter mismatch.",
    });
    expect(row.rotated_at).toBeNull();
    row.expires_at = new Date(Date.now() - 60_000).toISOString();
    expect(await refresh()).toEqual(
      invalidGrant("Refresh token is no longer valid."),
    );
    expect(storage.accessTokens.size).toBe(1);
  });

  it("revokes only the named token, with or without a correct type hint", async () => {
    const { clientId, harness, mintTokens, post, storage } =
      await createClient();
    const revoke = (body: Record<string, string>) =>
      post("/oauth/revoke", body);
    const isRevoked = (tokens: TokenBody) => [
      storage.accessTokens.get(sha256Base64Url(tokens.access_token))!
        .revoked_at != null,
      storage.refreshTokens.get(sha256Base64Url(tokens.refresh_token))!
        .revoked_at != null,
    ];

    const first = await mintTokens(MCP_RESOURCE);
    const response = await revoke({
      token: ` ${first.access_token} `,
      token_type_hint: "refresh_token",
      client_id: clientId,
    });
    expect(response.status).toBe(200);
    expectUncached(response);
    expect(await response.text()).toBe("");
    expect(isRevoked(first)).toEqual([true, false]);
    expect(
      (
        await callMcpInitialize(
          harness.dispatchMcpServer,
          ORIGIN,
          first.access_token,
        )
      ).status,
    ).toBe(401);

    // A public client can leave out client_id.
    const second = await mintTokens(MCP_RESOURCE);
    await revoke({
      token: second.refresh_token,
      token_type_hint: "access_token",
    });
    expect(isRevoked(second)).toEqual([false, true]);

    expect(await refusal(await revoke({ client_id: "unknown" }))).toEqual({
      status: 400,
      error: "invalid_request",
      error_description: "Missing token parameter.",
    });
  });

  it("does not revoke a refresh token of another client", async () => {
    const { mintTokens, post, storage } = await createClient();
    const { refresh_token } = await mintTokens(MCP_RESOURCE);
    const other = await post("/oauth/register", {
      redirect_uris: [REDIRECT_URI],
    });
    const { client_id } = (await other.json()) as { client_id: string };

    const response = await post("/oauth/revoke", {
      token: refresh_token,
      token_type_hint: "refresh_token",
      client_id,
    });
    expect(response.status).toBe(200);
    expect(
      storage.refreshTokens.get(sha256Base64Url(refresh_token))!.revoked_at,
    ).toBeNull();
  });
});
