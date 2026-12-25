import { beforeAll, describe, expect, it, onTestFinished } from "vitest";
import { createTestBackend, type TestBackend } from "../../core/tests/api";
import {
  clearMcpOAuthEnvForEachTest,
  SELF_HOSTED_ORIGIN as ORIGIN,
  callMcpInitialize,
} from "./test-oauth-linking-harness";
import {
  createOAuthTestClient,
  sha256Base64Url,
} from "./test-oauth-linking-helpers";

const MCP_RESOURCE = `${ORIGIN}/api/mcp`;
const ONE_HOUR = 60 * 60 * 1000;
const THIRTY_DAYS = 30 * 24 * ONE_HOUR;
const CODES = "mcp_oauth_authorization_codes";
const ACCESS_TOKENS = "mcp_oauth_access_tokens";
const REFRESH_TOKENS = "mcp_oauth_refresh_tokens";
// The local demo account of @app/common/features/demo-mode/types.
const DEMO_USER_ID = "11111111-1111-4111-8111-111111111111";

let backend: TestBackend;

beforeAll(async () => {
  backend = await createTestBackend();
  return () => backend.close();
});

const createClient = () => createOAuthTestClient({ backend });

type TokenBody = {
  access_token: string;
  refresh_token: string;
};

/** Runs a request and returns a check of a lifetime that started in it. */
async function timed<Result>(run: () => Promise<Result>) {
  const from = Date.now();
  const result = await run();
  const to = Date.now();
  const expectLifetime = (row: { expires_at: Date }, lifetime: number) => {
    const start = row.expires_at.getTime() - lifetime;
    expect(start).toBeGreaterThanOrEqual(from);
    expect(start).toBeLessThanOrEqual(to);
  };
  return { result, expectLifetime };
}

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
    const { clientId, exchangeCode, issueCode, rows, userId } =
      await createClient();
    const code = await issueCode(MCP_RESOURCE, "api:read");
    const { result: response, expectLifetime } = await timed(() =>
      exchangeCode(code),
    );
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

    const accessTokens = await rows.ofClient(ACCESS_TOKENS, clientId);
    const refreshTokens = await rows.ofClient(REFRESH_TOKENS, clientId);
    const grant = {
      user_id: userId,
      resource: MCP_RESOURCE,
      scope: "api:read",
      family_id: accessTokens[0].family_id,
    };
    expect(grant.family_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(accessTokens).toMatchObject([
      { ...grant, token_hash: sha256Base64Url(body.access_token) },
    ]);
    expect(refreshTokens).toMatchObject([
      { ...grant, token_hash: sha256Base64Url(body.refresh_token) },
    ]);
    expectLifetime(accessTokens[0], ONE_HOUR);
    expectLifetime(refreshTokens[0], THIRTY_DAYS);
  });

  it("checks the target, the client and the grant type before the grant", async () => {
    const { clientId, rows, token } = await createClient();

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
    await rows.disableClient(clientId);
    expect(
      await refusal(await token({ grant_type: "password" })),
    ).toMatchObject({ status: 401, error: "invalid_client" });
  });

  it("checks code expiry, client, redirect URI, PKCE and resource in that order and keeps the code usable", async () => {
    const { clientId, exchangeCode, issueCode, register, rows } =
      await createClient();
    const code = await issueCode(MCP_RESOURCE);
    const change = (values: Record<string, unknown>) =>
      rows.change(CODES, code, values);
    const { expires_at: expiresAt } = await rows.find(CODES, code);
    const faults: Record<string, string> = {
      redirect_uri: "https://connector.example/other",
      code_verifier: "wrong-verifier-value-that-is-long-enough-123456",
      // The code is for the MCP resource, so the wider root is refused.
      resource: ORIGIN,
    };
    const attempt = async () => refusal(await exchangeCode(code, faults));

    await change({
      expires_at: new Date(Date.now() - 60_000),
      client_id: await register(),
    });
    expect(await attempt()).toEqual(
      invalidGrant("The authorization code has expired."),
    );
    await change({ expires_at: expiresAt });
    expect(await attempt()).toEqual(
      invalidGrant("Authorization code was issued to a different client."),
    );
    await change({ client_id: clientId });
    expect(await attempt()).toEqual(invalidGrant("Redirect URI mismatch."));
    delete faults.redirect_uri;
    expect(await attempt()).toEqual(invalidGrant("PKCE verification failed."));
    delete faults.code_verifier;
    expect(await attempt()).toEqual({
      status: 400,
      error: "invalid_target",
      error_description: "Resource parameter mismatch.",
    });
    await change({ code_challenge_method: "plain" });
    delete faults.resource;
    expect(await attempt()).toEqual(invalidGrant("PKCE verification failed."));
    await change({ code_challenge_method: "S256" });

    expect(await rows.ofClient(ACCESS_TOKENS, clientId)).toEqual([]);
    expect((await exchangeCode(code)).status).toBe(200);
    expect(await attempt()).toEqual(
      invalidGrant(
        "The authorization code is invalid or has already been used.",
      ),
    );
    expect(await rows.ofClient(ACCESS_TOKENS, clientId)).toHaveLength(1);
  });

  it("lets only one of two concurrent exchanges use a code", async () => {
    const { clientId, exchangeCode, issueCode, rows } = await createClient();
    const code = await issueCode(MCP_RESOURCE);

    const responses = await Promise.all([
      exchangeCode(code),
      exchangeCode(code),
    ]);
    const refused = responses.find((response) => response.status !== 200)!;
    expect(responses.filter((response) => response.ok)).toHaveLength(1);
    expect(await refusal(refused)).toMatchObject({
      status: 400,
      error: "invalid_grant",
    });
    expect(await rows.ofClient(ACCESS_TOKENS, clientId)).toHaveLength(1);
  });

  it("does not issue or rotate tokens for the read-only demo account", async () => {
    const { exchangeCode, issueCode, mintTokens, rows, token } =
      await createClient();
    const { rowCount } = await backend.db.query(
      `insert into memex_auth."user" (id, name, email, "emailVerified")
       values ($1, 'Demo', 'mcp-oauth-demo@example.com', true)
       on conflict (id) do nothing`,
      [DEMO_USER_ID],
    );
    if (rowCount) {
      onTestFinished(async () => {
        await backend.db.query('delete from memex_auth."user" where id = $1', [
          DEMO_USER_ID,
        ]);
      });
    }
    await backend.db.query(
      `insert into public.user_profiles (id, email)
       values ($1, 'mcp-oauth-demo@example.com') on conflict (id) do nothing`,
      [DEMO_USER_ID],
    );
    const { refresh_token } = await mintTokens(MCP_RESOURCE);
    const code = await issueCode(MCP_RESOURCE);
    await rows.change(CODES, code, { user_id: DEMO_USER_ID });
    await rows.change(REFRESH_TOKENS, refresh_token, {
      user_id: DEMO_USER_ID,
    });

    const readOnly = { errorCode: "READ_ONLY_DEMO_ACCOUNT" };
    await expect(exchangeCode(code)).rejects.toMatchObject(readOnly);
    await expect(
      token({ grant_type: "refresh_token", refresh_token }),
    ).rejects.toMatchObject(readOnly);
    expect((await rows.find(CODES, code)).consumed_at).toBeNull();
    expect(
      (await rows.find(REFRESH_TOKENS, refresh_token)).rotated_at,
    ).toBeNull();
  });

  it("rotates a refresh token inside its family and keeps its scope", async () => {
    const { mintTokens, rows, token } = await createClient();
    const { refresh_token } = await mintTokens(ORIGIN, "api:read");

    // The root grant also covers this instance's MCP resource.
    const { result: response, expectLifetime } = await timed(() =>
      token({
        grant_type: "refresh_token",
        refresh_token,
        resource: MCP_RESOURCE,
      }),
    );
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
    const oldRow = await rows.find(REFRESH_TOKENS, refresh_token);
    const accessToken = await rows.find(ACCESS_TOKENS, body.access_token);
    const refreshToken = await rows.find(REFRESH_TOKENS, body.refresh_token);
    const grant = {
      family_id: oldRow.family_id,
      scope: "api:read",
      resource: MCP_RESOURCE,
      revoked_at: null,
    };
    expect(accessToken).toMatchObject(grant);
    expect(refreshToken).toMatchObject(grant);
    expectLifetime(accessToken, ONE_HOUR);
    expectLifetime(refreshToken, THIRTY_DAYS);
    expect(oldRow.rotated_at).not.toBeNull();
  });

  it("refuses an unknown, foreign, narrower or expired refresh token without using it up", async () => {
    const { clientId, mintTokens, register, rows, token } =
      await createClient();
    const { refresh_token } = await mintTokens(MCP_RESOURCE);
    const change = (values: Record<string, unknown>) =>
      rows.change(REFRESH_TOKENS, refresh_token, values);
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
    await change({ client_id: await register() });
    expect(await refresh({ resource: ORIGIN })).toEqual(
      invalidGrant("Refresh token was issued to a different client."),
    );
    await change({ client_id: clientId });
    expect(await refresh({ resource: ORIGIN })).toEqual({
      status: 400,
      error: "invalid_target",
      error_description: "Resource parameter mismatch.",
    });
    await change({ expires_at: new Date(Date.now() - 60_000) });
    expect(await refresh()).toEqual(
      invalidGrant("Refresh token is no longer valid."),
    );
    expect(
      (await rows.find(REFRESH_TOKENS, refresh_token)).rotated_at,
    ).toBeNull();
    expect(await rows.ofClient(ACCESS_TOKENS, clientId)).toHaveLength(1);
  });

  it("revokes only the named token, with or without a correct type hint", async () => {
    const { clientId, mintTokens, post, rows, send } = await createClient();
    const revoke = (body: Record<string, string>) =>
      post("/oauth/revoke", body);
    const isRevoked = async (tokens: TokenBody) => {
      const access = await rows.find(ACCESS_TOKENS, tokens.access_token);
      const refresh = await rows.find(REFRESH_TOKENS, tokens.refresh_token);
      return [access.revoked_at !== null, refresh.revoked_at !== null];
    };

    const first = await mintTokens(MCP_RESOURCE);
    const response = await revoke({
      token: ` ${first.access_token} `,
      token_type_hint: "refresh_token",
      client_id: clientId,
    });
    expect(response.status).toBe(200);
    expectUncached(response);
    expect(await response.text()).toBe("");
    expect(await isRevoked(first)).toEqual([true, false]);
    expect(
      (await callMcpInitialize(send, ORIGIN, first.access_token)).status,
    ).toBe(401);

    // A public client can leave out client_id.
    const second = await mintTokens(MCP_RESOURCE);
    await revoke({
      token: second.refresh_token,
      token_type_hint: "access_token",
    });
    expect(await isRevoked(second)).toEqual([false, true]);

    expect(await refusal(await revoke({ client_id: "unknown" }))).toEqual({
      status: 400,
      error: "invalid_request",
      error_description: "Missing token parameter.",
    });
  });

  it("does not revoke a refresh token of another client", async () => {
    const { mintTokens, post, register, rows } = await createClient();
    const { refresh_token } = await mintTokens(MCP_RESOURCE);

    const response = await post("/oauth/revoke", {
      token: refresh_token,
      token_type_hint: "refresh_token",
      client_id: await register(),
    });
    expect(response.status).toBe(200);
    expect(
      (await rows.find(REFRESH_TOKENS, refresh_token)).revoked_at,
    ).toBeNull();
  });
});
