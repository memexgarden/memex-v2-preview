import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { InstanceAuthError } from "../../auth/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import {
  InMemoryMcpOAuthStorage,
  sha256Base64Url,
} from "../handlers/test-oauth-linking-storage";
import {
  buildApiAuthContext,
  buildMcpAuthContext,
  buildOAuthUnauthorizedResponse,
  deriveRequiredScopeFromMethod,
  resolveAuthenticatedRequestUser,
} from "./oauth";

const ORIGIN = "https://memex.example.com";
const USER_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_USER_ID = "33333333-3333-4333-8333-333333333333";
const SESSION_JWT = "header.payload.signature";
const API_KEY = "44444444-4444-4444-8444-444444444444";
const RUNTIME_TOKEN = "memex_run_token";
const PAST = new Date(Date.now() - 60_000).toISOString();
const FUTURE = new Date(Date.now() + 60_000).toISOString();

type AuthParams = Parameters<typeof resolveAuthenticatedRequestUser>[0];

function createAuth() {
  const storage = new InMemoryMcpOAuthStorage();
  const logError = vi.fn();
  const user = {
    findUserIdByApiKey: async (apiKey: string) =>
      apiKey === API_KEY ? USER_ID : null,
    getUserSettingsForSettingsRoute: async (userId: string) =>
      userId === USER_ID
        ? { mcpServer: { config: { apiKey: API_KEY } } }
        : null,
  };
  const deps = {
    storage: { mcpServer: storage, user },
    services: {
      logger: { error: logError },
      authAdmin: {
        getUserForAccessToken: async (token: string) =>
          token === SESSION_JWT
            ? {
                user: { id: USER_ID, email: "user@example.com" },
                error: null,
              }
            : {
                user: null,
                error: new InstanceAuthError("Session expired", 401),
              },
        verifyAccessTokenClaims: async (token: string) =>
          token === SESSION_JWT
            ? {
                userId: USER_ID,
                claims: { sub: USER_ID, session_id: "session" },
                error: null,
              }
            : {
                userId: null,
                claims: null,
                error: new Error("Invalid token"),
              },
      },
    },
  } as unknown as FunctionHandlerDeps;

  const resolve = (
    headers: Record<string, string>,
    options: Partial<AuthParams> & { query?: string } = {},
  ) => {
    const { query = "", ...params } = options;
    const request = new Request(`${ORIGIN}/api/notes${query}`, { headers });
    return resolveAuthenticatedRequestUser({
      request,
      deps,
      oauth: {
        exposure: "auto",
        context: buildApiAuthContext(request),
        requiredScope: null,
      },
      ...params,
    });
  };
  const { authAdmin } = deps.services;
  return { authAdmin, logError, resolve, storage, user };
}

const mcpContext = () => buildMcpAuthContext(new Request(`${ORIGIN}/api/mcp`));

const oauth = (
  requiredScope: string | null,
  context = buildApiAuthContext(new Request(`${ORIGIN}/api/notes`)),
) => ({ exposure: "auto" as const, context, requiredScope });

async function addAccessToken(
  storage: InMemoryMcpOAuthStorage,
  overrides: { scope?: string; resource?: string; expires_at?: string } = {},
) {
  await storage.createClient({
    client_id: "client",
    client_name: "Connector",
    redirect_uris: ["https://connector.example/callback"],
    grant_types: ["authorization_code"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
    scope: "api:read api:write",
    metadata: {},
  });
  await storage.createAccessToken({
    token_hash: sha256Base64Url("access-token"),
    family_id: null,
    client_id: "client",
    user_id: USER_ID,
    resource: ORIGIN,
    scope: "api:read api:write",
    expires_at: FUTURE,
    ...overrides,
  });
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

const refused = {
  ok: false,
  invalidToken: true,
  insufficientScope: false,
  requiredScope: null,
};

describe("request authentication", () => {
  beforeEach(() => {
    vi.stubEnv("MEMEX_PUBLIC_ORIGIN", "");
    vi.stubEnv("MEMEX_MCP_AUTH_URL", "");
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });
  });

  it("accepts a Memex session and returns the verified claims", async () => {
    const { resolve } = createAuth();
    const session = {
      ok: true,
      userId: USER_ID,
      authType: "session",
      grantedScopes: null,
    };

    expect(await resolve(bearer(SESSION_JWT))).toEqual({
      ...session,
      authClaims: { sub: USER_ID, session_id: "session" },
    });
    expect(
      await resolve(bearer(SESSION_JWT), { requireServerVerifiedAuth: true }),
    ).toEqual({
      ...session,
      authClaims: {
        sub: USER_ID,
        role: "authenticated",
        email: "user@example.com",
      },
    });
    expect(await resolve(bearer("other.payload.signature"))).toEqual(refused);
  });

  it("accepts only a live session or an explicit personal key for account operations", async () => {
    const { resolve, storage } = createAuth();
    await addAccessToken(storage);
    const account = { requireServerVerifiedAuth: true };

    expect(await resolve(bearer("access-token"), account)).toEqual(refused);
    expect(await resolve({ "x-api-key": API_KEY }, account)).toEqual(refused);
    expect(await resolve({}, account)).toEqual({
      ...refused,
      invalidToken: false,
    });
    const withKeys = { ...account, allowApiKey: true };
    expect(await resolve({ "x-api-key": API_KEY }, withKeys)).toMatchObject({
      ok: true,
      authType: "apiKey",
    });
    // A bearer credential that fails does not fall back to the key.
    expect(
      await resolve(
        { ...bearer("access-token"), "x-api-key": API_KEY },
        withKeys,
      ),
    ).toEqual(refused);
  });

  it("accepts an OAuth token for its resource, and a root token also for MCP", async () => {
    const { resolve, storage } = createAuth();
    await addAccessToken(storage);
    const granted = {
      ok: true,
      userId: USER_ID,
      authType: "oauth",
      grantedScopes: ["api:read", "api:write"],
      clientId: "client",
      resource: ORIGIN,
      clientName: "Connector",
    };

    expect(await resolve(bearer("access-token"))).toEqual(granted);
    expect(
      await resolve(bearer("access-token"), {
        oauth: oauth(null, mcpContext()),
      }),
    ).toEqual(granted);

    await addAccessToken(storage, { resource: `${ORIGIN}/api/mcp` });
    expect(await resolve(bearer("access-token"))).toEqual(refused);
    expect(
      await resolve(bearer("access-token"), {
        oauth: oauth(null, mcpContext()),
      }),
    ).toMatchObject({ ok: true, resource: `${ORIGIN}/api/mcp` });
  });

  it("refuses an OAuth token that is revoked, expired, of a disabled client or not exposed", async () => {
    const { resolve, storage } = createAuth();
    await addAccessToken(storage);
    expect(await resolve(bearer("access-token"), { oauth: undefined })).toEqual(
      refused,
    );

    await storage.revokeAccessToken(sha256Base64Url("access-token"));
    expect(await resolve(bearer("access-token"))).toEqual(refused);
    await addAccessToken(storage, { expires_at: PAST });
    expect(await resolve(bearer("access-token"))).toEqual(refused);
    await addAccessToken(storage);
    storage.disableClient("client");
    expect(await resolve(bearer("access-token"))).toEqual(refused);
  });

  it("asks for the missing scope of a valid OAuth token", async () => {
    const { resolve, storage } = createAuth();
    await addAccessToken(storage, { scope: "api:read" });
    const scopeFor = deriveRequiredScopeFromMethod;

    expect(
      await resolve(bearer("access-token"), { oauth: oauth(scopeFor("get")) }),
    ).toMatchObject({ ok: true, grantedScopes: ["api:read"] });
    expect(
      await resolve(bearer("access-token"), {
        oauth: oauth(scopeFor("DELETE")),
      }),
    ).toEqual({
      ok: false,
      invalidToken: false,
      insufficientScope: true,
      requiredScope: "api:write",
    });
  });

  it("accepts a live runtime token with its execution and scopes", async () => {
    const { resolve, storage } = createAuth();
    const row = {
      execution_id: "execution",
      user_id: USER_ID,
      scopes: ["api:read"],
      expires_at: FUTURE,
      revoked_at: null as string | null,
    };
    storage.runtimeTokens.set(sha256Base64Url(RUNTIME_TOKEN), row);

    expect(await resolve(bearer(RUNTIME_TOKEN))).toEqual({
      ok: true,
      userId: USER_ID,
      authType: "runtime",
      grantedScopes: ["api:read"],
      clientName: "Memex provider runtime",
      runtimeExecutionId: "execution",
    });
    expect(
      await resolve(bearer(RUNTIME_TOKEN), { oauth: oauth("api:write") }),
    ).toEqual({
      ok: false,
      invalidToken: false,
      insufficientScope: true,
      requiredScope: "api:write",
    });
    row.expires_at = PAST;
    expect(await resolve(bearer(RUNTIME_TOKEN))).toEqual(refused);
    row.expires_at = FUTURE;
    row.revoked_at = PAST;
    expect(await resolve(bearer(RUNTIME_TOKEN))).toEqual(refused);
  });

  it("resolves an API key to its owner and refuses another user id", async () => {
    const { resolve } = createAuth();
    const owner = {
      ok: true,
      userId: USER_ID,
      authType: "apiKey",
      grantedScopes: null,
    };

    expect(await resolve({ "x-api-key": ` ${API_KEY} ` })).toEqual(owner);
    expect(await resolve({}, { query: `?apiKey=${API_KEY}` })).toEqual(owner);
    expect(
      await resolve({ "x-api-key": API_KEY, "x-user-id": USER_ID }),
    ).toEqual(owner);
    expect(
      await resolve({ "x-api-key": API_KEY, "x-user-id": OTHER_USER_ID }),
    ).toEqual(refused);
    expect(
      await resolve({ "x-api-key": `${API_KEY}0`, "x-user-id": USER_ID }),
    ).toEqual(refused);
    expect(
      await resolve({ "x-api-key": API_KEY }, { allowApiKey: false }),
    ).toEqual({ ...refused, invalidToken: false });
    // A bearer token wins over the key, also when it is not valid.
    expect(
      await resolve({ ...bearer("unknown"), "x-api-key": API_KEY }),
    ).toEqual(refused);
  });

  it("logs a failed lookup and reports an outage, not a refusal", async () => {
    const { logError, resolve, storage, user } = createAuth();
    const error = new Error("Database unavailable");
    const outage = { httpStatus: 503, cause: error };
    await addAccessToken(storage);
    vi.spyOn(storage, "getClientByClientId").mockRejectedValueOnce(error);
    await expect(resolve(bearer("access-token"))).rejects.toMatchObject(outage);
    vi.spyOn(storage, "getAccessTokenByHash").mockRejectedValue(error);
    await expect(resolve(bearer("access-token"))).rejects.toMatchObject(outage);
    vi.spyOn(storage, "getRuntimeMcpTokenByHash").mockRejectedValue(error);
    await expect(resolve(bearer(RUNTIME_TOKEN))).rejects.toMatchObject(outage);
    vi.spyOn(user, "findUserIdByApiKey").mockRejectedValue(error);
    await expect(resolve({ "x-api-key": API_KEY })).rejects.toMatchObject(
      outage,
    );

    expect(logError.mock.calls).toEqual([
      ["OAuth client lookup failed", { error }],
      ["OAuth token lookup failed", { error }],
      ["Runtime MCP token lookup failed", { error }],
      ["API key authentication failed", { error }],
    ]);
  });

  it("reports an outage when the session check does not finish", async () => {
    const { authAdmin, logError, resolve } = createAuth();
    const error = new Error("Connection reset");
    const account = { requireServerVerifiedAuth: true };
    vi.spyOn(authAdmin, "verifyAccessTokenClaims").mockRejectedValue(error);
    await expect(resolve(bearer(SESSION_JWT))).rejects.toMatchObject({
      httpStatus: 503,
      cause: error,
    });

    const answers = vi.spyOn(authAdmin, "getUserForAccessToken");
    for (const status of [undefined, 408, 429, 500, 503]) {
      const failure = new InstanceAuthError("No answer", status);
      answers.mockResolvedValueOnce({ user: null, error: failure });
      await expect(resolve(bearer(SESSION_JWT), account)).rejects.toMatchObject(
        { httpStatus: 503, cause: failure },
      );
    }
    expect(logError).toHaveBeenCalledTimes(6);

    answers.mockResolvedValueOnce({
      user: null,
      error: new InstanceAuthError("Session expired", 401),
    });
    expect(await resolve(bearer(SESSION_JWT), account)).toEqual(refused);
  });

  it("refuses a user ID that the database cannot read", async () => {
    const { logError, resolve, user } = createAuth();
    vi.spyOn(user, "getUserSettingsForSettingsRoute").mockRejectedValue(
      new Error('invalid input syntax for type uuid: "someone"'),
    );
    expect(
      await resolve({ "x-api-key": API_KEY, "x-user-id": "someone" }),
    ).toEqual(refused);
    expect(logError).not.toHaveBeenCalled();
  });

  it("refuses an API key that the database cannot read", async () => {
    const { logError, resolve, user } = createAuth();
    vi.spyOn(user, "findUserIdByApiKey").mockRejectedValue(
      new Error("unsupported Unicode escape sequence"),
    );
    for (const key of ["key%00", "k".repeat(2_000)]) {
      expect(await resolve({}, { query: `?apiKey=${key}` })).toEqual(refused);
    }
    expect(logError).not.toHaveBeenCalled();
  });

  it("answers a refusal with the matching status and RFC 6750 challenge", async () => {
    const context = mcpContext();
    const metadata = `Bearer realm="memex", resource_metadata="${ORIGIN}/api/.well-known/oauth-protected-resource/mcp"`;
    const answer = async (refusal: {
      invalidToken: boolean;
      requiredScope?: string;
    }) => {
      const response = buildOAuthUnauthorizedResponse(context, {
        ok: false,
        invalidToken: refusal.invalidToken,
        insufficientScope: refusal.requiredScope != null,
        requiredScope: refusal.requiredScope ?? null,
      });
      expect(response.headers.get("cache-control")).toBe("no-store");
      return {
        status: response.status,
        challenge: response.headers.get("www-authenticate"),
        ...((await response.json()) as { error: string }),
      };
    };

    expect(await answer({ invalidToken: false })).toEqual({
      status: 401,
      challenge: metadata,
      error: "Authentication required",
    });
    expect(await answer({ invalidToken: true })).toEqual({
      status: 401,
      challenge: `${metadata}, error="invalid_token"`,
      error: "Unauthorized",
    });
    expect(
      await answer({ invalidToken: false, requiredScope: "api:write" }),
    ).toEqual({
      status: 403,
      challenge: `${metadata}, error="insufficient_scope", scope="api:write"`,
      error: "Insufficient scope",
    });
  });
});
