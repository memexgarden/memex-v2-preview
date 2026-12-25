import { createHash } from "node:crypto";
import type { TestBackend } from "~/features/core/tests/api";
import {
  SELF_HOSTED_ORIGIN,
  VALID_SESSION_TOKEN,
  createPkcePair,
  createTestHarness,
  registerClient,
} from "./test-oauth-linking-harness";

export function extractResourceMetadataUrl(
  wwwAuthenticate: string | null,
): string {
  const match = wwwAuthenticate?.match(/resource_metadata="([^"]+)"/);
  if (!match?.[1]) {
    throw new Error(
      `Missing resource_metadata in WWW-Authenticate: ${String(wwwAuthenticate)}`,
    );
  }
  return match[1];
}

export function sha256Base64Url(value: string): string {
  return createHash("sha256").update(value).digest("base64url");
}

type GrantTable =
  | "mcp_oauth_consents"
  | "mcp_oauth_authorization_codes"
  | "mcp_oauth_access_tokens"
  | "mcp_oauth_refresh_tokens";

type StoredGrant = Record<string, unknown> & {
  expires_at: Date;
  family_id: string;
  consumed_at: Date | null;
  revoked_at: Date | null;
  rotated_at: Date | null;
};

/** Reads and writes the OAuth rows without the Storage code. */
function openOAuthRows(db: TestBackend["db"]) {
  const keyOf = (table: GrantTable) =>
    table === "mcp_oauth_authorization_codes" ? "code_hash" : "token_hash";
  return {
    ofClient: async (table: GrantTable, clientId: string) => {
      const { rows } = await db.query<StoredGrant>(
        `select * from public.${table} where client_id = $1`,
        [clientId],
      );
      return rows;
    },
    /** The row of a code or token that a client holds. */
    find: async (table: GrantTable, secret: string) => {
      const { rows } = await db.query<StoredGrant>(
        `select * from public.${table} where ${keyOf(table)} = $1`,
        [sha256Base64Url(secret)],
      );
      if (!rows[0]) throw new Error(`No row in ${table}`);
      return rows[0];
    },
    change: async (
      table: GrantTable,
      secret: string,
      values: Record<string, unknown>,
    ) => {
      const columns = Object.keys(values).map(
        (column, index) => `${column} = $${index + 2}`,
      );
      const { rowCount } = await db.query(
        `update public.${table} set ${columns.join(", ")}
         where ${keyOf(table)} = $1`,
        [sha256Base64Url(secret), ...Object.values(values)],
      );
      if (rowCount !== 1) throw new Error(`No row in ${table}`);
    },
    disableClient: async (clientId: string) => {
      const { rowCount } = await db.query(
        `update public.mcp_oauth_clients set disabled_at = now()
         where client_id = $1`,
        [clientId],
      );
      if (rowCount !== 1) throw new Error("No such client");
    },
  };
}

/**
 * A new user and a new registered client on the real database. Requests go to
 * the MCP server function, or with `viaGateway` through the self-hosted
 * gateway.
 */
export async function createOAuthTestClient(params: {
  backend: TestBackend;
  origin?: string;
  redirectUri?: string;
  /** The user of the session. A new user by default. */
  userId?: string;
  viaGateway?: boolean;
}) {
  const {
    backend,
    origin = SELF_HOSTED_ORIGIN,
    redirectUri = "https://connector.example/callback",
  } = params;
  const userId = params.userId ?? (await backend.createUser()).id;
  const harness = createTestHarness({
    db: backend.serviceClient,
    sessions: new Map([[VALID_SESSION_TOKEN, userId]]),
  });
  const send = params.viaGateway
    ? (request: Request) => harness.dispatchSelfHostedGateway(request, origin)
    : harness.dispatchMcpServer;
  const register = async (redirectUris = [redirectUri]) => {
    const { payload } = await registerClient(send, origin, {
      client_name: "Contract Client",
      redirect_uris: redirectUris,
    });
    return String(payload.client_id);
  };
  const clientId = await register();
  const pkce = createPkcePair();

  const post = (path: string, body: Record<string, unknown>, token?: string) =>
    send(
      new Request(`${origin}/api${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
      }),
    );

  /** Sends the parameters as a form, as OAuth clients do. */
  const postForm = (
    path: string,
    body: Record<string, string>,
    headers: Record<string, string> = {},
  ) =>
    send(
      new Request(`${origin}/api${path}`, {
        method: "POST",
        headers,
        body: new URLSearchParams(body),
      }),
    );

  const authorize = (query: Record<string, string>, path = "") =>
    send(
      new Request(
        `${origin}/api/oauth/authorize${path}?${new URLSearchParams(query)}`,
      ),
    );

  const complete = (overrides: Record<string, unknown> = {}) =>
    post(
      "/oauth/authorize/complete",
      {
        authorizationRequest: {
          client_id: clientId,
          redirect_uri: redirectUri,
          response_type: "code",
          code_challenge: pkce.challenge,
          code_challenge_method: "S256",
          ...overrides,
        },
      },
      VALID_SESSION_TOKEN,
    );

  const issueCode = async (resource: string, scope?: string) => {
    const response = await complete({ resource, scope });
    const { redirectTo } = (await response.json()) as { redirectTo: string };
    return new URL(redirectTo).searchParams.get("code")!;
  };

  /** A null override leaves the parameter out. */
  const token = (body: Record<string, string | null>) =>
    post("/oauth/token", { client_id: clientId, ...body });

  const exchangeCode = (
    code: string,
    overrides: Record<string, string | null> = {},
  ) =>
    token({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      code_verifier: pkce.verifier,
      ...overrides,
    });

  const mintTokens = async (resource: string, scope?: string) => {
    const response = await exchangeCode(await issueCode(resource, scope));
    return (await response.json()) as {
      access_token: string;
      refresh_token: string;
    };
  };

  return {
    clientId,
    userId,
    pkce,
    harness,
    rows: openOAuthRows(backend.db),
    send,
    register,
    post,
    postForm,
    authorize,
    complete,
    issueCode,
    token,
    exchangeCode,
    mintTokens,
  };
}
