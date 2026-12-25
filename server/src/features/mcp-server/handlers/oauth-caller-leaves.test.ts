import { createHash, randomUUID } from "node:crypto";
import { beforeAll, expect, it } from "vitest";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { createTestBackend, type TestBackend } from "../../core/tests/api";
import { createCaller } from "../../core/tests/leaving-caller";
import { RequestCancelledError } from "../../core/utils/boundary-effect";
import { McpServerStorage } from "../storage/mcp-server-storage";
import { McpServerLogic } from "../utils/mcp-server";
import { mcpServer, mcpServerOptions } from "./index";

const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const REDIRECT_URI = "http://localhost/callback";

const digest = (value: string) =>
  createHash("sha256").update(value).digest("base64url");

let backend: TestBackend;

beforeAll(async () => {
  backend = await createTestBackend();
  return () => backend.close();
});

/** An approved connector whose code waits for the exchange. */
async function approvedConnector() {
  const user = await backend.createUser();
  const resource = `${backend.stack.baseUrl}/api/mcp`;
  const clientId = randomUUID();
  const code = randomUUID();
  await backend.db.query(
    `insert into public.mcp_oauth_clients (client_id, client_name, redirect_uris)
     values ($1, 'Connector', array[$2])`,
    [clientId, REDIRECT_URI],
  );
  await backend.db.query(
    `insert into public.mcp_oauth_authorization_codes
       (code_hash, client_id, user_id, redirect_uri, resource, scope,
        code_challenge, code_challenge_method, expires_at)
     values ($1, $2, $3, $4, $5, 'api:read', $6, 'S256', now() + interval '5 minutes')`,
    [digest(code), clientId, user.id, REDIRECT_URI, resource, digest(VERIFIER)],
  );
  const caller = createCaller({
    backend,
    userId: null,
    buildDeps: (db) => ({
      storage: { mcpServer: new McpServerStorage({ db }) },
      services: {},
      mcpServerWorkflow: {
        createLogic: (deps: FunctionHandlerDeps) => new McpServerLogic(deps),
      },
    }),
  });
  const exchange = () =>
    caller.call(
      (_input: object, deps: FunctionHandlerDeps) =>
        mcpServer(undefined, {
          ...deps,
          request: new Request(`${backend.stack.baseUrl}/api/oauth/token`, {
            method: "POST",
            signal: deps.request!.signal,
            body: new URLSearchParams({
              grant_type: "authorization_code",
              client_id: clientId,
              code,
              redirect_uri: REDIRECT_URI,
              code_verifier: VERIFIER,
              resource,
            }),
          }),
        }),
      {},
      mcpServerOptions,
    );
  const stored = async () => {
    const { rows } = await backend.db.query(
      `select
         (select count(*)::int from public.mcp_oauth_authorization_codes
           where client_id = $1 and consumed_at is not null) as used_codes,
         (select count(*)::int from public.mcp_oauth_access_tokens
           where client_id = $1) as access_tokens,
         (select count(*)::int from public.mcp_oauth_refresh_tokens
           where client_id = $1) as refresh_tokens`,
      [clientId],
    );
    return rows[0];
  };
  return { caller, exchange, stored };
}

it("stores both tokens when the caller leaves during the exchange of its code", async () => {
  const { caller, exchange, stored } = await approvedConnector();
  const left = await caller.leaveDuringFirstAnswer(exchange);

  expect(left.querySignal.aborted).toBe(false);
  left.release();
  expect(await left.outcome).toBeInstanceOf(RequestCancelledError);
  expect(await stored()).toEqual({
    used_codes: 1,
    access_tokens: 1,
    refresh_tokens: 1,
  });
});
