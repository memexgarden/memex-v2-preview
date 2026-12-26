/**
 * Pages, notes and chats on the isolated backend, and the real delete of them.
 * Only the stop after a database write is a test double.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, expect } from "vitest";
import { AIChatStorage } from "@app/common/features/ai-chat/storage/ai-chat-storage";
import { composePageInteractionsStorage } from "@app/common/features/core/live/compose-page-interactions-storage";
import { withMemexApiRequests } from "@app/common/features/core/utils/instance/api-client-fetch";
import type { DeleteContentEntityInput } from "@app/common/features/page-interactions/handlers/types";
import { PageInteractionsStorage } from "@app/common/features/page-interactions/storage/page-interactions-storage";
import type { BackendDatabase } from "../../core/database/database";
import { createBackendStorage } from "../../core/live/backend-storage";
import { openObjectStorage } from "../../core/live/object-storage";
import type { TestBackend, TestUser } from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import { createTestBackendWorkflows } from "../../core/tests/test-workflows";
import { QdrantSearchStorage } from "../../search/storage/qdrant-search-storage";
import { XSyncStorage } from "../../x-sync/storage/x-sync-storage";

// The page and the quotes come from a real paper. The recording names its source file.
const { expected } = JSON.parse(
  readFileSync(
    new URL(
      "../testing/pdf-fixtures/2406.00693v2/recording.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
const paper: { title: string; abstract: string } =
  expected.contentEntities[0].metadata;
export const [quote, noteText] = paper.abstract.split(/(?<=\.) /);

const STOP_MESSAGE = "The process stopped";

export let backend: TestBackend;
export let owner: TestUser;
export let reader: TestUser;

/**
 * Starts the backend and its users for the tests of one file. The file passes
 * `createTestBackend` itself, because CI looks for this name in a test file to
 * decide whether the file gets a backend.
 */
export function useDeleteBackend(createBackend: () => Promise<TestBackend>) {
  beforeAll(async () => {
    backend = await createBackend();
    [owner, reader] = await Promise.all([
      backend.createUser(),
      backend.createUser(),
    ]);
  });
  afterAll(() => backend.close());
}

type DbOptions = {
  /** The app of this user sends the requests, instead of a cloud function. */
  user?: TestUser;
  /** No request leaves after this number of writes. */
  stopAfter?: number;
  /** Runs before a delete, or only before rows of this content type are deleted. */
  beforeDelete?: { type?: string; run: () => Promise<unknown> };
};

/** The database client of a cloud function, or of the app of a user. */
export function createDb({
  user,
  stopAfter = Infinity,
  beforeDelete,
}: DbOptions = {}) {
  const { stack } = backend;
  let writes = 0;
  const stoppingFetch: typeof fetch = async (input, init) => {
    if (writes >= stopAfter) throw new Error(STOP_MESSAGE);
    const { searchParams } = new URL(
      input instanceof Request ? input.url : input,
    );
    if (
      beforeDelete &&
      init?.method === "DELETE" &&
      (!beforeDelete.type ||
        searchParams.get("type") === `eq.${beforeDelete.type}`)
    ) {
      await beforeDelete.run();
    }
    const response = await fetch(input, init);
    if (init?.method !== "GET") writes += 1;
    return response;
  };
  return createClient<BackendDatabase>(
    stack.baseUrl,
    user ? stack.publishableKey : stack.serviceRoleKey,
    {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: withMemexApiRequests(stoppingFetch, [stack.baseUrl]),
        ...(user && {
          headers: { Authorization: `Bearer ${user.accessToken}` },
        }),
      },
    },
  );
}

export const createPages = (options?: DbOptions) =>
  composePageInteractionsStorage(
    new PageInteractionsStorage({ storage: createDb(options) }),
  );

/** Runs the workflow of the cloud function `delete-content-entity`. */
export function deleteContent(
  input: DeleteContentEntityInput,
  { userId = owner.id, ...dbOptions }: { userId?: string } & DbOptions = {},
) {
  const { stack } = backend;
  const db = createDb(dbOptions);
  const storage = createBackendStorage({
    db,
    initDb: () => undefined,
    getServerTimestamp: Date.now,
    ...openObjectStorage({
      publicOrigin: stack.baseUrl,
      serviceKey: stack.serviceRoleKey,
      fetch,
    }),
    xSync: new XSyncStorage({ db, encryptionKey: "" }),
    searchQdrant: new QdrantSearchStorage({
      endpoint: stack.qdrantUrl,
      apiKey: stack.qdrantApiKey,
      collection: stack.qdrantCollection,
    }),
  });
  const { pageInteractionsRuntimeWorkflow } = createTestBackendWorkflows({
    db,
    storage,
    services: createTestBackendServices({ db }),
    getServerTimestamp: Date.now,
  });
  return pageInteractionsRuntimeWorkflow.deleteContentEntity({
    input,
    userId,
  });
}

export type Pages = ReturnType<typeof createPages>;

/** Any failure other than the stop is a fault of the operation, and fails the test. */
export async function isStopped(operation: Promise<unknown>): Promise<boolean> {
  try {
    await operation;
    return false;
  } catch (error) {
    expect(error).toMatchObject({
      message: expect.stringContaining(STOP_MESSAGE),
    });
    return true;
  }
}

export async function addPage(): Promise<string> {
  const { rows } = await backend.db.query<{ id: string }>(
    `insert into public.content_entities (type, user_id, metadata)
     values ('web', $1, $2::jsonb) returning id`,
    [
      owner.id,
      JSON.stringify({
        title: paper.title,
        public_web_scope: "user-scoped-web",
      }),
    ],
  );
  const { id } = rows[0]!;
  await backend.db.query(
    "insert into public.user_content_entities (user_id, content_id) values ($1, $2)",
    [owner.id, id],
  );
  return id;
}

export async function addNote({
  user,
  highlights = [],
  pageId,
  references,
}: {
  user: TestUser;
  highlights?: { id: string; metadata: Record<string, string | number> }[];
  pageId?: string;
  references: string[];
}): Promise<string> {
  const id = randomUUID();
  const { error } = await user.client.rpc(
    "save_annotation_with_relationships",
    {
      p_user_id: user.id,
      p_annotation_id: id,
      p_annotation_metadata: { text: noteText },
      p_new_selectors: highlights.map((highlight) => ({
        ...highlight,
        target_content_id: pageId ?? null,
      })),
      p_relationships: references.map((target) => ({
        target_content_id: target,
        relationship_type: "reference",
      })),
    },
  );
  expect(error).toBeNull();
  return id;
}

/** A note on a page with four highlights. Only the first is used by nothing else. */
export async function addNoteWithSharedHighlights() {
  const page = await addPage();
  const [ownHighlight, ownersHighlight, readersHighlight, pagesHighlight] =
    Array.from({ length: 4 }, () => randomUUID());
  const note = await addNote({
    user: owner,
    highlights: [
      ownHighlight,
      ownersHighlight,
      readersHighlight,
      pagesHighlight,
    ].map((id) => ({
      id,
      metadata: { selector_type: "text_selector", quote, color: 1 },
    })),
    pageId: page,
    references: [page],
  });
  const ownersNote = await addNote({
    user: owner,
    references: [ownersHighlight],
  });
  // The second account can reference only the highlight shared with it.
  await backend.db.query(
    `with resource as (
       insert into public.shared_resources
         (owner_user_id, resource_type, resource_id, access_mode)
       values ($1, 'library_entry', $2, 'granted')
       returning id
     )
     insert into public.shared_resource_grants
       (shared_resource_id, grantee_user_id, role)
     select id, $3, 'viewer' from resource`,
    [owner.id, readersHighlight, reader.id],
  );
  const readersNote = await addNote({
    user: reader,
    references: [readersHighlight],
  });
  await backend.db.query(
    `insert into public.content_entities_relationships (source_id, target_id, relationship_type)
     values ($1, $2, 'reference')`,
    [page, pagesHighlight],
  );
  return {
    page,
    note,
    ownHighlight,
    ownersHighlight,
    readersHighlight,
    pagesHighlight,
    ownersNote,
    readersNote,
  };
}

/** A chat about a page, with its summary, stored as the app stores it. */
export async function addChatWithSummary() {
  const [page, thread, summary] = [await addPage(), randomUUID(), randomUUID()];
  const chats = new AIChatStorage({ storage: owner.client });
  const createdAt = new Date().toISOString();
  await chats.persistThreadState({
    userId: owner.id,
    threadId: thread,
    metadata: { title: paper.title },
    expectedRevision: 0,
    createdAt,
    idempotencyKey: randomUUID(),
  });
  await chats.upsertSummarySelector({
    id: summary,
    userId: owner.id,
    externalId: thread,
    quote,
    createdAt,
    updatedAt: createdAt,
  });
  await chats.upsertUserContentEntityLink({
    id: summary,
    userId: owner.id,
    createdAt,
  });
  await chats.upsertRelationships([
    { source_id: thread, target_id: page, relationship_type: "reference" },
    { source_id: thread, target_id: summary, relationship_type: "selector" },
    { source_id: summary, target_id: page, relationship_type: "chunks" },
  ]);
  return { page, thread, summary };
}

/**
 * Indexes the content with the deployed function. Returns the search rows that
 * now hold its title and text.
 */
export async function indexContent(contentId: string, user = owner) {
  const { error } = await user.client.functions.invoke("index-content", {
    body: { content_entity_id: contentId },
  });
  expect(error).toBeNull();
  const { rows } = await backend.db.query<{
    id: string;
    external_id: string;
    metadata: { quote: string };
  }>(
    `select selector.id, selector.external_id, selector.metadata
       from public.content_entities selector
       join public.content_entities_relationships link on link.source_id = selector.id
      where link.target_id = $1 and link.relationship_type = 'chunks'
        and selector.type = 'selector' and selector.user_id is null`,
    [contentId],
  );
  expect(rows).not.toEqual([]);
  return rows;
}

export async function readStoredIds(ids: string[]) {
  const { rows } = await backend.db.query<{ id: string }>(
    "select id from public.content_entities where id = any($1) order by id",
    [ids],
  );
  return rows.map(({ id }) => id);
}

/** Gives a note the ID that its source gave it, as an import does. */
export async function setExternalId(contentId: string, externalId: string) {
  await backend.db.query(
    "update public.content_entities set external_id = $2 where id = $1",
    [contentId, externalId],
  );
}

/**
 * The stored rows of the content, with names instead of IDs. Background
 * workers can link their own rows to the content at any time, so a link counts
 * only when the test knows both ends.
 */
export async function readRows(content: Record<string, string>) {
  const names = new Map(
    Object.entries(content).map(([name, id]) => [id, name]),
  );
  const ids = [...names.keys()];
  const [entities, library, links] = await Promise.all([
    backend.db.query<{ id: string }>(
      "select id from public.content_entities where id = any($1)",
      [ids],
    ),
    backend.db.query<{ id: string }>(
      "select content_id as id from public.user_content_entities where content_id = any($1)",
      [ids],
    ),
    backend.db.query<{ source: string; target: string }>(
      `select source_id as source, target_id as target
         from public.content_entities_relationships
        where source_id = any($1) and target_id = any($1)`,
      [ids],
    ),
  ]);
  const toNames = (rows: { id: string }[]) =>
    rows.map(({ id }) => names.get(id)).sort();
  return {
    content: toNames(entities.rows),
    library: toNames(library.rows),
    links: links.rows
      .map(
        ({ source, target }) => `${names.get(source)} > ${names.get(target)}`,
      )
      .sort(),
  };
}
