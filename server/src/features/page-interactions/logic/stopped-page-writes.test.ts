/**
 * Deletes of pages, notes and chats that stop after one of their database
 * writes and then run again, on the isolated backend. Only the stop is a test
 * double.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AIChatStorage } from "@app/common/features/ai-chat/storage/ai-chat-storage";
import { composePageInteractionsStorage } from "@app/common/features/core/live/compose-page-interactions-storage";
import { withMemexApiRequests } from "@app/common/features/core/utils/instance/api-client-fetch";
import type { DeleteContentEntityInput } from "@app/common/features/page-interactions/handlers/types";
import { PageInteractionsStorage } from "@app/common/features/page-interactions/storage/page-interactions-storage";
import type { BackendDatabase } from "../../core/database/database";
import { createBackendStorage } from "../../core/live/backend-storage";
import { openObjectStorage } from "../../core/live/object-storage";
import {
  createTestBackend,
  type TestBackend,
  type TestUser,
} from "../../core/tests/api";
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
const [quote, noteText] = paper.abstract.split(/(?<=\.) /);

const STOP_MESSAGE = "The process stopped";

let backend: TestBackend;
let owner: TestUser;
let reader: TestUser;

beforeAll(async () => {
  backend = await createTestBackend();
  [owner, reader] = await Promise.all([
    backend.createUser(),
    backend.createUser(),
  ]);
});

afterAll(() => backend.close());

/** The database client of a cloud function. No request leaves after `stopAfter` writes. */
function createDb(stopAfter = Infinity) {
  const { stack } = backend;
  let writes = 0;
  const stoppingFetch: typeof fetch = async (input, init) => {
    if (writes >= stopAfter) throw new Error(STOP_MESSAGE);
    const response = await fetch(input, init);
    if (init?.method !== "GET") writes += 1;
    return response;
  };
  return createClient<BackendDatabase>(stack.baseUrl, stack.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: withMemexApiRequests(stoppingFetch, [stack.baseUrl]) },
  });
}

const createPages = (stopAfter?: number) =>
  composePageInteractionsStorage(
    new PageInteractionsStorage({ storage: createDb(stopAfter) }),
  );

/** Runs the workflow of the cloud function `delete-content-entity`. */
function deleteContent(
  input: DeleteContentEntityInput,
  {
    userId = owner.id,
    stopAfter,
  }: { userId?: string; stopAfter?: number } = {},
) {
  const { stack } = backend;
  const db = createDb(stopAfter);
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

type Pages = ReturnType<typeof createPages>;

/** Any failure other than the stop is a fault of the operation, and fails the test. */
async function isStopped(operation: Promise<unknown>): Promise<boolean> {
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

async function addPage(): Promise<string> {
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

async function addNote({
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
async function addNoteWithSharedHighlights() {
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
async function addChatWithSummary() {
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
 * The stored rows of the content, with names instead of IDs. Background
 * workers can link their own rows to the content at any time, so a link counts
 * only when the test knows both ends.
 */
async function readRows(content: Record<string, string>) {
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

describe("a delete that stops after one of its writes and runs again", () => {
  const usedElsewhere = [
    "ownersHighlight",
    "ownersNote",
    "pagesHighlight",
    "readersHighlight",
    "readersNote",
  ];
  const withoutNote = {
    content: [...usedElsewhere, "page"].sort(),
    library: [...usedElsewhere, "page"].sort(),
    links: [
      "ownersHighlight > page",
      "ownersNote > ownersHighlight",
      "page > pagesHighlight",
      "pagesHighlight > page",
      "readersHighlight > page",
      "readersNote > readersHighlight",
    ],
  };
  const withoutPage = {
    content: usedElsewhere,
    library: usedElsewhere,
    links: ["ownersNote > ownersHighlight", "readersNote > readersHighlight"],
  };

  it.each<{
    name: string;
    remove: (
      pages: Pages,
      ids: { page: string; note: string },
    ) => Promise<unknown>;
    remaining: typeof withoutNote;
  }>([
    {
      name: "a note",
      remove: (pages, { note }) =>
        pages.deleteAnnotationByContentId(note, { user_id: owner.id }),
      remaining: withoutNote,
    },
    {
      name: "the notes of a page",
      remove: (pages, { page }) =>
        pages.deleteAnnotationsForPage(page, { user_id: owner.id }),
      remaining: withoutNote,
    },
    {
      name: "a page",
      remove: (pages, { page }) =>
        pages.deletePageForUser(page, { user_id: owner.id }),
      remaining: withoutPage,
    },
  ])(
    "leaves no row of $name, and keeps each highlight that is used elsewhere",
    async ({ remove, remaining }) => {
      const results: unknown[] = [];
      for (let stopAfter = 1, stopped = true; stopped; stopAfter += 1) {
        const ids = await addNoteWithSharedHighlights();
        stopped = await isStopped(remove(createPages(stopAfter), ids));
        if (stopped) await remove(createPages(), ids);
        results.push({ stopAfter, stopped, ...(await readRows(ids)) });
      }
      expect(results.length).toBeGreaterThan(2);
      expect(results).toEqual(
        results.map((_, index) => ({
          stopAfter: index + 1,
          stopped: index + 1 < results.length,
          ...remaining,
        })),
      );
    },
  );

  it("leaves no row of a chat and its summary, and keeps the page", async () => {
    const results: unknown[] = [];
    for (let stopAfter = 1, stopped = true; stopped; stopAfter += 1) {
      const ids = await addChatWithSummary();
      expect(await readRows(ids)).toEqual({
        content: ["page", "summary", "thread"],
        library: ["page", "summary", "thread"],
        links: ["summary > page", "thread > page", "thread > summary"],
      });
      const input = { kind: "chatThread" as const, threadId: ids.thread };
      stopped = await isStopped(deleteContent(input, { stopAfter }));
      if (stopped) await deleteContent(input);
      results.push({ stopAfter, stopped, ...(await readRows(ids)) });
    }
    expect(results.length).toBeGreaterThan(2);
    expect(results).toEqual(
      results.map((_, index) => ({
        stopAfter: index + 1,
        stopped: index + 1 < results.length,
        content: ["page"],
        library: ["page"],
        links: [],
      })),
    );
  });
});

describe("delete-content-entity", () => {
  const nothing = {
    deletedAnnotationContentIds: [],
    deletedSelectorContentIds: [],
    deletedPageContentIds: [],
  };

  it("deletes a note and returns its unused highlight", async () => {
    const ids = await addNoteWithSharedHighlights();
    expect(
      await deleteContent({ kind: "annotation", annotationId: ids.note }),
    ).toEqual({
      ...nothing,
      deletedAnnotationContentIds: [ids.note],
      deletedSelectorContentIds: [ids.ownHighlight],
    });
    const { content } = await readRows(ids);
    expect(content).not.toContain("note");
    expect(content).not.toContain("ownHighlight");
    expect(content).toHaveLength(6);
  });

  it("deletes a highlight only", async () => {
    const ids = await addNoteWithSharedHighlights();
    expect(
      await deleteContent({ kind: "selector", selectorId: ids.ownHighlight }),
    ).toEqual({ ...nothing, deletedSelectorContentIds: [ids.ownHighlight] });
    const { content } = await readRows(ids);
    expect(content).not.toContain("ownHighlight");
    expect(content).toHaveLength(7);
  });

  it("deletes a page with its note and returns both", async () => {
    const ids = await addNoteWithSharedHighlights();
    expect(await deleteContent({ kind: "page", pageId: ids.page })).toEqual({
      pageContentId: ids.page,
      deletedAnnotationContentIds: [ids.note],
      deletedSelectorContentIds: [ids.ownHighlight],
      deletedPageContentIds: [ids.page],
    });
    expect((await readRows(ids)).content).toHaveLength(5);
  });

  it("removes content of another user only from the own library", async () => {
    const ids = await addNoteWithSharedHighlights();
    const before = await readRows(ids);
    const deletes = [
      { kind: "annotation", annotationId: ids.note },
      { kind: "selector", selectorId: ids.ownHighlight },
      { kind: "chatThread", threadId: ids.note },
    ] as const;

    for (const input of deletes) {
      expect(await deleteContent(input, { userId: reader.id })).toEqual(
        nothing,
      );
    }
    expect(await readRows(ids)).toEqual(before);

    await backend.db.query(
      "insert into public.user_content_entities (user_id, content_id) values ($1, $2), ($1, $3)",
      [reader.id, ids.note, ids.ownHighlight],
    );
    for (const input of deletes.slice(0, 2)) {
      expect(await deleteContent(input, { userId: reader.id })).toEqual(
        nothing,
      );
    }
    expect(await readRows(ids)).toEqual(before);
  });

  it("refuses a request without an ID", async () => {
    await expect(
      deleteContent({ kind: "annotation", annotationId: " " }),
    ).rejects.toThrow("annotationId is required");
    await expect(
      deleteContent({ kind: "chatThread", threadId: "" }),
    ).rejects.toThrow("threadId is required");
  });
});
