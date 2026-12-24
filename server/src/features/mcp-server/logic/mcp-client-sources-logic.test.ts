import { expect, it, onTestFinished } from "vitest";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { createTestBackend } from "../../core/tests/api";
import { createCaller } from "../../core/tests/leaving-caller";
import { RequestCancelledError } from "../../core/utils/boundary-effect";
import { McpServerStorage } from "../storage/mcp-server-storage";
import { McpClientSourcesLogic } from "./mcp-client-sources-logic";

it("reads no client after the caller leaves, and lists the active clients of a caller that stays", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const user = await backend.createUser();
  const addClient = async (name: string, isRevoked: boolean) => {
    const clientId: string = crypto.randomUUID();
    await backend.db.query(
      `insert into public.mcp_oauth_clients (client_id, client_name, redirect_uris)
       values ($1, $2, array['http://localhost/callback'])`,
      [clientId, name],
    );
    await backend.db.query(
      `insert into public.mcp_oauth_refresh_tokens
         (client_id, user_id, token_hash, family_id, resource, scope, expires_at, revoked_at)
       values ($1, $2, $3, gen_random_uuid(), 'http://localhost/mcp', 'memex',
               now() + interval '1 day', case when $4::boolean then now() end)`,
      [clientId, user.id, crypto.randomUUID(), isRevoked],
    );
  };
  await addClient("Memex Codex", false);
  await addClient("Memex Claude", true);
  const open = () =>
    createCaller({
      backend,
      userId: user.id,
      buildDeps: (db) => ({
        sources: new McpClientSourcesLogic({
          storage: { mcpServer: new McpServerStorage({ db }) },
        } as never),
      }),
    });
  const list = ({ call }: ReturnType<typeof open>) =>
    call(
      (_input: object, deps: FunctionHandlerDeps) =>
        (
          deps as unknown as { sources: McpClientSourcesLogic }
        ).sources.listActiveClientSourcesForUser(user.id),
      {},
      { requiresAuth: true, demoAccess: "read" },
    );

  const leaving = open();
  const left = await leaving.leaveDuringFirstAnswer(() => list(leaving));
  expect(await left.outcome).toBeInstanceOf(RequestCancelledError);
  expect(left.querySignal.aborted).toBe(true);
  left.release();

  const staying = open();
  expect(await list(staying)).toEqual(["memex_codex_plugin"]);
  expect(staying.queries).toHaveLength(2);
  expect(leaving.queries).toHaveLength(1);
});
