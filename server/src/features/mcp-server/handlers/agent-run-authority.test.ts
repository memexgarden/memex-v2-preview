import { randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, expect, it, onTestFinished, vi } from "vitest";
import type { TestStack } from "../../core/tests/index";
import { startTestFunctionRuntime } from "../../core/tests/test-function-runtime";
import { openCoreDatabase } from "../../self-hosting/runtime/test-core-database";
import { sha256Base64Url } from "./test-oauth-linking-helpers";

// The real MCP handler and the real actions, on a real database.
vi.setConfig({ testTimeout: 60_000 });

let database: Awaited<ReturnType<typeof openCoreDatabase>>;
let runtime: Awaited<ReturnType<typeof startTestFunctionRuntime>>;

beforeAll(async () => {
  database = await openCoreDatabase();
  runtime = await startTestFunctionRuntime(
    {
      apiUrl: database.restOrigin,
      baseUrl: "http://127.0.0.1:9",
      publishableKey: randomUUID(),
      serviceRoleKey: database.secretKey,
      qdrantUrl: "http://127.0.0.1:9",
      qdrantApiKey: randomUUID(),
    } as TestStack,
    {},
  );
}, 180_000);
afterAll(async () => {
  await runtime?.close();
  await database?.close();
});

async function createUser() {
  const id = randomUUID();
  await database.query(
    'insert into memex_auth."user" (id, name, email, "emailVerified") values ($1, $2, $2, true)',
    [id, `${id}@example.com`],
  );
  await database.query(
    "insert into public.user_profiles (id, email) values ($1, $2) on conflict (id) do nothing",
    [id, `${id}@example.com`],
  );
  return id;
}

/** The Memex tools as a Claude run in progress calls them. */
async function startAgentRun(
  userId: string,
  scopes = ["api:read", "api:write"],
) {
  const insert = async (sql: string, ...values: unknown[]) => {
    const [row] = await database.query<{ id: string }>(sql, [
      userId,
      ...values,
    ]);
    return row.id;
  };
  const connectionId = await insert(
    `insert into public.ai_runtime_connections
       (user_id, provider, auth_mode, credential_ciphertext, credential_iv, status)
     values ($1, 'claude', 'subscription', 'ciphertext', 'iv', 'connected')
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
  await database.query(
    `update public.ai_runtime_sessions
        set lease_execution_id = $2, lease_token = gen_random_uuid(),
            lease_expires_at = now() + interval '10 minutes'
      where id = $1`,
    [sessionId, executionId],
  );
  const token = `memex_run_${randomUUID()}`;
  await database.query(
    `insert into public.ai_runtime_mcp_tokens
       (token_hash, execution_id, user_id, scopes, expires_at)
     values ($1, $2, $3, $4, now() + interval '10 minutes')`,
    [sha256Base64Url(token), executionId, userId, scopes],
  );

  const client = new Client({ name: "memex-test", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(
      new URL(`${runtime.functionsUrl}/mcp-server`),
      { requestInit: { headers: { authorization: `Bearer ${token}` } } },
    ),
  );
  onTestFinished(() => client.close());
  return async (name: "read" | "write", path: string, input: object) => {
    const result = await client.callTool({ name, arguments: { path, input } });
    const [{ text }] = result.content as { text: string }[];
    return { isError: result.isError === true, text };
  };
}

/** Every row that a tag action or a new note can change. */
const readLibrary = () =>
  Promise.all(
    [
      "user_tags",
      "user_content_entities",
      "user_content_entity_tags",
      "content_entities",
      "content_entities_relationships",
      "content_processing_requests",
      "qdrant_search_sync_queue",
    ].map((table) =>
      database.query(
        `select to_jsonb(row) as row from public.${table} row
          order by to_jsonb(row)::text`,
        [],
      ),
    ),
  );

async function saveTag(userId: string) {
  const [{ id }] = await database.query<{ id: string }>(
    "insert into public.user_tags (user_id, name) values ($1, 'Reading') returning id",
    [userId],
  );
  return id;
}

async function savePage(userId: string, type = "web") {
  const id = randomUUID();
  await database.query(
    `insert into public.content_entities (id, type, user_id, external_id, metadata)
     values ($1, $2, $3, $4, '{"title": "A page"}')`,
    // No account owns a public page.
    [id, type, type === "web" ? null : userId, `https://example.com/${id}`],
  );
  await database.query(
    "insert into public.user_content_entities (user_id, content_id, content_type) values ($1, $2, $3)",
    [userId, id, type],
  );
  return id;
}

it("refuses a write that needs the user's approval, and runs one that does not", async () => {
  const userId = await createUser();
  const tagId = await saveTag(userId);
  const call = await startAgentRun(userId);
  const before = await readLibrary();

  expect(await call("write", "tags.delete", { tagId })).toEqual({
    isError: true,
    text: expect.stringContaining("tags.delete needs the user's approval"),
  });
  expect(await readLibrary()).toEqual(before);

  const renamed = await call("write", "tags.update", { tagId, name: "Later" });
  expect(renamed.isError, renamed.text).toBe(false);
  expect(
    await database.query("select name from public.user_tags where id = $1", [
      tagId,
    ]),
  ).toEqual([{ name: "Later" }]);
});

it("refuses a write of a run that only has the read scope", async () => {
  const userId = await createUser();
  const tagId = await saveTag(userId);
  const call = await startAgentRun(userId, ["api:read"]);
  const before = await readLibrary();

  for (const tool of ["read", "write"] as const) {
    const result = await call(tool, "tags.update", { tagId, name: "Later" });
    expect(result).toEqual({
      isError: true,
      text: expect.stringMatching(
        tool === "read" ? /missing required scope: api:write/ : /write/,
      ),
    });
  }
  expect(await readLibrary()).toEqual(before);
});

it("cannot change the tag, tag the page or write on the PDF of another user", async () => {
  const userId = await createUser();
  const ownerId = await createUser();
  const tagId = await saveTag(ownerId);
  const pageId = await savePage(ownerId);
  const pdfId = await savePage(ownerId, "pdf");
  // Accounts share text segments. The user has this one, but not its PDF.
  const segmentId = randomUUID();
  await database.query(
    `insert into public.content_entities (id, type, external_id, metadata)
     values ($1, 'selector', $2, '{"selector_type": "text_chunk", "quote": "A passage"}')`,
    [segmentId, `example.com/${segmentId}`],
  );
  await database.query(
    `insert into public.content_entities_relationships
       (source_id, target_id, relationship_type) values ($1, $2, 'chunks')`,
    [segmentId, pdfId],
  );
  await database.query(
    "insert into public.user_content_entities (user_id, content_id, content_type) values ($1, $2, 'selector')",
    [userId, segmentId],
  );
  const call = await startAgentRun(userId);
  const before = await readLibrary();

  const tagged = await call("write", "tags.ensure_on_contents", {
    contentIds: [pageId],
    tagName: "Taken",
  });
  expect(tagged).toEqual({
    isError: true,
    text: expect.stringContaining(`Content entities not found: ${pageId}`),
  });
  expect(await call("write", "tags.update", { tagId, name: "Taken" })).toEqual({
    isError: true,
    text: expect.stringContaining("Tag not found"),
  });
  // The answer does not tell that the PDF exists.
  for (const contentId of [pdfId, segmentId, randomUUID()]) {
    const created = await call("write", "notes.create", {
      contentId,
      textRange: { quote: "A passage" },
      text: "A thought",
    });
    expect(created).toEqual({
      isError: true,
      text: expect.stringContaining(
        "This item cannot be saved to your account.",
      ),
    });
  }
  expect(await readLibrary()).toEqual(before);
});
