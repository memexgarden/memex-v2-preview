import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import {
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import { withMemexApiRequests } from "@app/common/features/core/utils/instance/api-client-fetch";
import { InstanceAuthError } from "../../auth/types";
import type { BackendDatabase } from "../../core/database/database";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { createTestBackend, type TestBackend } from "../../core/tests/api";
import { failRequests } from "../../core/tests/failing-request";
import { generateTestApiKey } from "../../core/tests/test-app-paths";
import { createMcpStorage } from "../handlers/test-oauth-linking-harness";
import { sha256Base64Url } from "../handlers/test-oauth-linking-helpers";
import {
  buildApiAuthContext,
  buildMcpAuthContext,
  buildOAuthUnauthorizedResponse,
  deriveRequiredScopeFromMethod,
  resolveAuthenticatedRequestUser,
} from "./oauth";

const ORIGIN = "https://memex.example.com";
const SESSION_JWT = "header.payload.signature";
const PAST = new Date(Date.now() - 60_000);
const FUTURE = new Date(Date.now() + 10 * 60_000);

type AuthParams = Parameters<typeof resolveAuthenticatedRequestUser>[0];

let backend: TestBackend;

beforeAll(async () => {
  backend = await createTestBackend();
  return () => backend.close();
});

/** A new user on the real database. Only the auth service is a double. */
async function createAuth(db = backend.serviceClient) {
  const user = await backend.createUser();
  const logError = vi.fn();
  const deps = {
    storage: createMcpStorage(db),
    services: {
      logger: { error: logError },
      authAdmin: {
        getUserForAccessToken: async (token: string) =>
          token === SESSION_JWT
            ? { user: { id: user.id, email: user.email }, error: null }
            : {
                user: null,
                error: new InstanceAuthError("Session expired", 401),
              },
        verifyAccessTokenClaims: async (token: string) =>
          token === SESSION_JWT
            ? {
                userId: user.id,
                claims: { sub: user.id, session_id: "session" },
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
  return { authAdmin, logError, resolve, user };
}

const mcpContext = () => buildMcpAuthContext(new Request(`${ORIGIN}/api/mcp`));

const oauth = (
  requiredScope: string | null,
  context = buildApiAuthContext(new Request(`${ORIGIN}/api/notes`)),
) => ({ exposure: "auto" as const, context, requiredScope });

/** An access token of a new client. */
async function addAccessToken(
  userId: string,
  overrides: { scope?: string; resource?: string; expiresAt?: Date } = {},
) {
  const {
    scope = "api:read api:write",
    resource = ORIGIN,
    expiresAt = FUTURE,
  } = overrides;
  const clientId = randomUUID();
  const token = randomUUID();
  await backend.db.query(
    `insert into public.mcp_oauth_clients (client_id, client_name, redirect_uris)
     values ($1, 'Connector', array['https://connector.example/callback'])`,
    [clientId],
  );
  onTestFinished(async () => {
    await backend.db.query(
      "delete from public.mcp_oauth_clients where client_id = $1",
      [clientId],
    );
  });
  await backend.db.query(
    `insert into public.mcp_oauth_access_tokens
       (token_hash, client_id, user_id, resource, scope, expires_at)
     values ($1, $2, $3, $4, $5, $6)`,
    [sha256Base64Url(token), clientId, userId, resource, scope, expiresAt],
  );
  return { clientId, token };
}

/** The token of a provider run that is in progress. */
async function addRuntimeToken(userId: string) {
  const { db } = backend;
  const insert = async (sql: string, ...values: unknown[]) => {
    const { rows } = await db.query<{ id: string }>(sql, [userId, ...values]);
    return rows[0].id;
  };
  const connectionId = await insert(
    `insert into public.ai_runtime_connections
       (user_id, provider, auth_mode, credential_ciphertext, credential_iv, status)
     values ($1, 'codex', 'subscription', 'ciphertext', 'iv', 'connected')
     returning id`,
  );
  const sessionId = await insert(
    `insert into public.ai_runtime_sessions
       (user_id, connection_id, task_kind, status, state_mode, runtime_version, adapter_version)
     values ($1, $2, 'chat', 'running', 'stateless', '1', '1') returning id`,
    connectionId,
  );
  const executionId = await insert(
    `insert into public.ai_runtime_executions
       (user_id, connection_id, session_id, task_kind, status, runtime_version, adapter_version)
     values ($1, $2, $3, 'chat', 'running', '1', '1') returning id`,
    connectionId,
    sessionId,
  );
  // The rows of a run keep their connection, so they go before the account.
  onTestFinished(async () => {
    for (const table of ["executions", "sessions", "connections"]) {
      await db.query(
        `delete from public.ai_runtime_${table} where user_id = $1`,
        [userId],
      );
    }
  });
  await db.query(
    `update public.ai_runtime_sessions
        set lease_execution_id = $2, lease_token = gen_random_uuid(),
            lease_expires_at = now() + interval '10 minutes'
      where id = $1`,
    [sessionId, executionId],
  );
  const token = `memex_run_${randomUUID()}`;
  await db.query(
    `insert into public.ai_runtime_mcp_tokens
       (token_hash, execution_id, user_id, scopes, expires_at)
     values ($1, $2, $3, array['api:read'], $4)`,
    [sha256Base64Url(token), executionId, userId, FUTURE],
  );
  return { executionId, token };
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
    const { resolve, user } = await createAuth();
    const session = {
      ok: true,
      userId: user.id,
      authType: "session",
      grantedScopes: null,
    };

    expect(await resolve(bearer(SESSION_JWT))).toEqual({
      ...session,
      authClaims: { sub: user.id, session_id: "session" },
    });
    expect(
      await resolve(bearer(SESSION_JWT), { requireServerVerifiedAuth: true }),
    ).toEqual({
      ...session,
      authClaims: {
        sub: user.id,
        role: "authenticated",
        email: user.email,
      },
    });
    expect(await resolve(bearer("other.payload.signature"))).toEqual(refused);
  });

  it("accepts only a live session or an explicit personal key for account operations", async () => {
    const { resolve, user } = await createAuth();
    const { token } = await addAccessToken(user.id);
    const apiKey = await generateTestApiKey(user);
    const account = { requireServerVerifiedAuth: true };

    expect(await resolve(bearer(token), account)).toEqual(refused);
    expect(await resolve({ "x-api-key": apiKey }, account)).toEqual(refused);
    expect(await resolve({}, account)).toEqual({
      ...refused,
      invalidToken: false,
    });
    const withKeys = { ...account, allowApiKey: true };
    expect(await resolve({ "x-api-key": apiKey }, withKeys)).toMatchObject({
      ok: true,
      authType: "apiKey",
    });
    // A bearer credential that fails does not fall back to the key.
    expect(
      await resolve({ ...bearer(token), "x-api-key": apiKey }, withKeys),
    ).toEqual(refused);
  });

  it("accepts an OAuth token for its resource, and a root token also for MCP", async () => {
    const { resolve, user } = await createAuth();
    const { clientId, token } = await addAccessToken(user.id);
    const granted = {
      ok: true,
      userId: user.id,
      authType: "oauth",
      grantedScopes: ["api:read", "api:write"],
      clientId,
      resource: ORIGIN,
      clientName: "Connector",
    };

    expect(await resolve(bearer(token))).toEqual(granted);
    expect(
      await resolve(bearer(token), {
        oauth: oauth(null, mcpContext()),
      }),
    ).toEqual(granted);

    const narrow = await addAccessToken(user.id, {
      resource: `${ORIGIN}/api/mcp`,
    });
    expect(await resolve(bearer(narrow.token))).toEqual(refused);
    expect(
      await resolve(bearer(narrow.token), {
        oauth: oauth(null, mcpContext()),
      }),
    ).toMatchObject({ ok: true, resource: `${ORIGIN}/api/mcp` });
  });

  it("refuses an OAuth token that is revoked, expired, of a disabled client or not exposed", async () => {
    const { resolve, user } = await createAuth();
    const active = await addAccessToken(user.id);
    expect(await resolve(bearer(active.token), { oauth: undefined })).toEqual(
      refused,
    );
    expect(await resolve(bearer(active.token))).toMatchObject({ ok: true });

    const revoked = await addAccessToken(user.id);
    await backend.db.query(
      "update public.mcp_oauth_access_tokens set revoked_at = now() where token_hash = $1",
      [sha256Base64Url(revoked.token)],
    );
    expect(await resolve(bearer(revoked.token))).toEqual(refused);
    const expired = await addAccessToken(user.id, { expiresAt: PAST });
    expect(await resolve(bearer(expired.token))).toEqual(refused);
    await backend.db.query(
      "update public.mcp_oauth_clients set disabled_at = now() where client_id = $1",
      [active.clientId],
    );
    expect(await resolve(bearer(active.token))).toEqual(refused);
  });

  it("asks for the missing scope of a valid OAuth token", async () => {
    const { resolve, user } = await createAuth();
    const { token } = await addAccessToken(user.id, { scope: "api:read" });
    const scopeFor = deriveRequiredScopeFromMethod;

    expect(
      await resolve(bearer(token), { oauth: oauth(scopeFor("get")) }),
    ).toMatchObject({ ok: true, grantedScopes: ["api:read"] });
    expect(
      await resolve(bearer(token), {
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
    const { resolve, user } = await createAuth();
    const { executionId, token } = await addRuntimeToken(user.id);
    const change = (expiresAt: Date, revokedAt: Date | null) =>
      backend.db.query(
        `update public.ai_runtime_mcp_tokens
            set expires_at = $2, revoked_at = $3 where token_hash = $1`,
        [sha256Base64Url(token), expiresAt, revokedAt],
      );

    expect(await resolve(bearer(token))).toEqual({
      ok: true,
      userId: user.id,
      authType: "runtime",
      grantedScopes: ["api:read"],
      clientName: "Memex provider runtime",
      runtimeExecutionId: executionId,
    });
    expect(await resolve(bearer(token), { oauth: oauth("api:write") })).toEqual(
      {
        ok: false,
        invalidToken: false,
        insufficientScope: true,
        requiredScope: "api:write",
      },
    );
    await change(PAST, null);
    expect(await resolve(bearer(token))).toEqual(refused);
    await change(FUTURE, PAST);
    expect(await resolve(bearer(token))).toEqual(refused);
  });

  it("resolves an API key to its owner and refuses another user id", async () => {
    const { resolve, user } = await createAuth();
    const other = await backend.createUser();
    const apiKey = await generateTestApiKey(user);
    const owner = {
      ok: true,
      userId: user.id,
      authType: "apiKey",
      grantedScopes: null,
    };

    expect(await resolve({ "x-api-key": ` ${apiKey} ` })).toEqual(owner);
    expect(await resolve({}, { query: `?apiKey=${apiKey}` })).toEqual(owner);
    expect(
      await resolve({ "x-api-key": apiKey, "x-user-id": user.id }),
    ).toEqual(owner);
    expect(
      await resolve({ "x-api-key": apiKey, "x-user-id": other.id }),
    ).toEqual(refused);
    expect(
      await resolve({ "x-api-key": `${apiKey}0`, "x-user-id": user.id }),
    ).toEqual(refused);
    expect(
      await resolve({ "x-api-key": apiKey }, { allowApiKey: false }),
    ).toEqual({ ...refused, invalidToken: false });
    // A bearer token wins over the key, also when it is not valid.
    expect(
      await resolve({ ...bearer("unknown"), "x-api-key": apiKey }),
    ).toEqual(refused);
  });

  it("logs a failed lookup and reports an outage, not a refusal", async () => {
    let failing = "";
    const { baseUrl, serviceRoleKey } = backend.stack;
    const db = createClient<BackendDatabase>(baseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: withMemexApiRequests(
          failRequests(({ url }) => failing !== "" && url.includes(failing)),
          [baseUrl],
        ),
      },
    });
    const { logError, resolve, user } = await createAuth(db);
    const { token } = await addAccessToken(user.id);
    const apiKey = await generateTestApiKey(user);
    const key = { "x-api-key": apiKey };
    expect(await resolve(bearer(token))).toMatchObject({ ok: true });
    expect(await resolve(key)).toMatchObject({ ok: true });

    const outages: [string, Record<string, string>, string][] = [
      ["/mcp_oauth_clients", bearer(token), "OAuth client lookup failed"],
      ["/mcp_oauth_access_tokens", bearer(token), "OAuth token lookup failed"],
      [
        "/rpc/get_active_runtime_mcp_token",
        bearer("memex_run_token"),
        "Runtime MCP token lookup failed",
      ],
      [
        "/user_profiles",
        { ...key, "x-user-id": user.id },
        "API key authentication failed",
      ],
    ];
    for (const [path, headers, message] of outages) {
      failing = path;
      logError.mockClear();
      await expect(resolve(headers)).rejects.toMatchObject({ httpStatus: 503 });
      expect(logError.mock.calls).toEqual([
        [
          message,
          {
            error: expect.objectContaining({ message: "The database is down" }),
          },
        ],
      ]);
    }
  });

  it("reports an outage when the session check does not finish", async () => {
    const { authAdmin, logError, resolve } = await createAuth();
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
    const { logError, resolve, user } = await createAuth();
    const apiKey = await generateTestApiKey(user);
    expect(
      await resolve({ "x-api-key": apiKey, "x-user-id": "someone" }),
    ).toEqual(refused);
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
