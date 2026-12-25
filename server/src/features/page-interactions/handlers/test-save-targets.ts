import { randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { expect } from "vitest";
import type { TestStack } from "../../core/tests/index";
import type { BackendServicesModules } from "../../core/types";
import { withExpectedConsoleCalls } from "@app/common/features/core/utils/expected-console";
import { createTestWorkOwnership } from "../../core/tests/test-work-ownership";
import { startTestFunctionRuntime } from "../../core/tests/test-function-runtime";
import { openCoreDatabase } from "../../self-hosting/runtime/test-core-database";

export const REFUSAL = {
  status: 403,
  body: {
    error: "This item cannot be saved to your account.",
    message: "This item cannot be saved to your account.",
    errorCode: "SAVE_CONTENT_NOT_ALLOWED",
  },
};

let database: Awaited<ReturnType<typeof openCoreDatabase>>;
let runtime: Awaited<ReturnType<typeof startTestFunctionRuntime>>;

/** The text of each item in the search index, which is another process. */
export const indexedText = new Map<string, string>();
const searchIndex = http.createServer(async (request, response) => {
  if (!request.url?.endsWith("/points/query/groups")) {
    response.writeHead(503).end();
    return;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const { query, filter } = JSON.parse(Buffer.concat(chunks).toString());
  const id = filter.must[0].match.value as string;
  const isMatch = indexedText.get(id)?.toLowerCase().includes(query.text);
  const hit = { id, score: 1, payload: { content_id: id, revision: 1 } };
  response.setHeader("content-type", "application/json");
  response.end(
    JSON.stringify({
      status: "ok",
      result: { groups: isMatch ? [{ id, hits: [hit] }] : [] },
    }),
  );
});

/**
 * Two accounts can use the real handlers and the real database. `services`
 * replaces the Services that call an outside provider.
 */
export async function startBackend(
  services: Partial<BackendServicesModules> = {},
) {
  await new Promise<void>((resolve) =>
    searchIndex.listen(0, "127.0.0.1", resolve),
  );
  const { port } = searchIndex.address() as AddressInfo;
  database = await openCoreDatabase();
  runtime = await startTestFunctionRuntime(
    {
      apiUrl: database.restOrigin,
      baseUrl: "http://127.0.0.1:9",
      publishableKey: randomUUID(),
      serviceRoleKey: database.secretKey,
      qdrantUrl: `http://127.0.0.1:${port}`,
      qdrantApiKey: randomUUID(),
    } as TestStack,
    { workOwnership: createTestWorkOwnership(), ...services },
  );
}

export async function stopBackend() {
  await runtime?.close();
  await database?.close();
  searchIndex.closeAllConnections();
  await new Promise((resolve) => searchIndex.close(resolve));
}

export const query = <Row>(sql: string, values: unknown[]) =>
  database.query<Row>(sql, values);

type Row = Record<string, unknown>;

export async function createAccount() {
  const id = randomUUID();
  const apiKey = randomUUID();
  await database.query(
    'insert into memex_auth."user" (id, name, email, "emailVerified") values ($1, $2, $2, true)',
    [id, `${id}@example.com`],
  );
  await database.query(
    `insert into public.user_profiles (id, email, settings) values ($1, $2, $3)
     on conflict (id) do update set settings = excluded.settings`,
    [
      id,
      `${id}@example.com`,
      JSON.stringify({ mcpServer: { apiKey, config: { apiKey } } }),
    ],
  );
  const call = async (name: string, body: object) => {
    const response = await fetch(`${runtime.functionsUrl}/${name}`, {
      method: "POST",
      headers: { "x-api-key": apiKey, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json()) as Row };
  };
  return {
    id,
    call,
    act: (actionId: string, input: object) =>
      call("execute-action", { actionId, input }),
  };
}
export type Account = Awaited<ReturnType<typeof createAccount>>;

/** An item in the library of the account. No account owns it without one. */
export async function addItem(
  owner: Account | null,
  type: string,
  metadata: object,
) {
  const id = randomUUID();
  await database.query(
    `insert into public.content_entities (id, type, user_id, external_id, metadata)
     values ($1, $2, $3, $4, $5)`,
    [
      id,
      type,
      owner?.id ?? null,
      type === "annotation" ? null : `https://example.com/${id}`,
      JSON.stringify(metadata),
    ],
  );
  if (owner) {
    await database.query(
      `insert into public.user_content_entities (user_id, content_id, content_type)
       values ($1, $2, $3)`,
      [owner.id, id, type],
    );
  }
  return id;
}

export async function addTag(owner: Account) {
  const [{ id }] = await database.query<{ id: string }>(
    "insert into public.user_tags (user_id, name) values ($1, 'Reading') returning id",
    [owner.id],
  );
  return id;
}

export const link = (sourceId: string, targetId: string, type: string) =>
  database.query(
    `insert into public.content_entities_relationships
       (source_id, target_id, relationship_type) values ($1, $2, $3)`,
    [sourceId, targetId, type],
  );

/** Runs accepted saves. Their background work has no model and no index here. */
export const acceptSaves = (run: () => Promise<void>) =>
  withExpectedConsoleCalls({
    expectations: [
      { method: "error" as const, messageIncludes: "Failed to summarize text" },
      {
        method: "error" as const,
        messageIncludes: "Failed to generate default summary",
      },
      {
        method: "error" as const,
        messageIncludes: "Internal function invocation failed",
      },
      { method: "error" as const, messageIncludes: "chunk_text" },
      { method: "warn" as const, messageIncludes: "Auto-tagging failed" },
      {
        method: "warn" as const,
        messageIncludes: "enrich-content invocation failed",
      },
    ].map((expectation) => ({ ...expectation, minCalls: 0 })),
    run: async () => {
      await run();
      await runtime.waitForBackgroundTasks();
    },
  });

export const linksOf = async (sourceId: unknown) =>
  (
    await database.query<{ target_id: string }>(
      `select target_id from public.content_entities_relationships
        where source_id = $1`,
      [sourceId],
    )
  ).map((row) => row.target_id);

/** Every row that a save, its background work or the search index can add. */
export const readAll = () =>
  Promise.all(
    [
      "content_entities",
      "content_entities_relationships",
      "user_content_entities",
      "user_content_entity_tags",
      "user_tags",
      "content_processing_requests",
      "qdrant_search_sync_queue",
      "user_failed_url_inbox",
    ].map((table) =>
      database.query(
        `select to_jsonb(row) as row from public.${table} row
          order by to_jsonb(row)::text`,
        [],
      ),
    ),
  );

const reference = (contentId: string) => ({
  type: "memex-reference",
  attrs: { contentId },
});
export const note = (targetId: string, fields: object = {}) => ({
  data: {
    id: randomUUID(),
    type: "annotation",
    content: {
      type: "doc",
      content: [
        reference(targetId),
        { type: "paragraph", content: [{ type: "text", text: "A thought" }] },
      ],
    },
    tag_ids: [],
  },
  skipEnrichmentScheduling: true,
  ...fields,
});
export const highlight = (targetId: string, fields: object = {}) => ({
  id: randomUUID(),
  type: "selector",
  selector_type: "drawing",
  // Accounts share a text highlight with the same address and quote.
  external_id: `https://example.com/${randomUUID()}`,
  quote: "A passage",
  target_id: targetId,
  ...fields,
});

export async function sharePage(owner: Account, contentId: string) {
  const shared = await owner.call("ensure-shared-library-entry-link", {
    contentId,
    accessMode: "public_link_contribute",
  });
  expect(shared.status, JSON.stringify(shared.body)).toBe(200);
  return shared.body.sharedResourceId as string;
}

export const grant = (
  sharedResourceId: string,
  account: Account,
  role: string,
) =>
  database.query(
    `insert into public.shared_resource_grants
       (shared_resource_id, grantee_user_id, role) values ($1, $2, $3)`,
    [sharedResourceId, account.id, role],
  );
