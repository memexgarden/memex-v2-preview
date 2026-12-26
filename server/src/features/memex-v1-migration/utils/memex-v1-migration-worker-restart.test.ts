import { randomUUID } from "node:crypto";
import { Effect } from "effect";
import { Client } from "pg";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { withExpectedConsoleCalls } from "@app/common/features/core/utils/expected-console";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { createUserDataMigrationRunner } from "../../background-workers/workers/runners/user-data-migration";
import { createMemexV1MigrationWorker } from "../../core/live/create-memex-v1-migration-worker";
import {
  createMigrationRecoveryLogic,
  createMigrationWorkerAdmin,
} from "../../core/live/create-migration-worker-admin";
import { PostgresWorkOwnershipService } from "../../core/services/postgres-work-ownership-service";
import { createTestBackend } from "../../core/tests/api";
import { describeRequest } from "../../core/tests/stop-point";
import type { MemexV1SourceCollection } from "./contracts";
import type { TestRow } from "./test-migration-database-functions";
import {
  createTestMigration,
  stopTestMigrationWorker,
} from "./test-migration-worker";

const EMBEDDINGS_URL = "https://openrouter.ai/api/v1/embeddings";
const CREATED_AT = 1_700_000_000_000;
const RUN_TIMEOUT_MS = 120_000;
const WORKER_TOKEN = ["restart", "worker", "token"].join("-");

afterEach(async () => {
  await stopTestMigrationWorker();
  vi.unstubAllGlobals();
});

function addFirestoreDoc(
  store: Map<string, Map<MemexV1SourceCollection, TestRow[]>>,
  uid: string,
  collection: MemexV1SourceCollection,
  id: string,
  data: Record<string, string | number | boolean>,
) {
  let byCollection = store.get(uid);
  if (!byCollection) {
    byCollection = new Map();
    store.set(uid, byCollection);
  }
  const list = byCollection.get(collection) ?? [];
  byCollection.set(collection, list);
  list.push({
    name: `${collection}/objects/${id}`,
    createTime: "2024-01-02T03:04:05.000Z",
    updateTime: "2024-01-02T03:04:05.000Z",
    fields: Object.fromEntries(
      Object.entries(data).map(([key, value]) => [
        key,
        typeof value === "string"
          ? { stringValue: value }
          : typeof value === "number"
            ? { integerValue: String(value) }
            : { booleanValue: value },
      ]),
    ),
  });
}

async function createRestartWorld() {
  const stackBackend = await createTestBackend();
  onTestFinished(() => stackBackend.close());
  const { db, stack } = stackBackend;
  const stackFetch = globalThis.fetch;
  const userA = await stackBackend.createUser();
  const userB = await stackBackend.createUser();
  const legacyUidA = randomUUID();
  const legacyUidB = randomUUID();
  const runA = randomUUID();
  const runB = randomUUID();

  await db.query(
    `insert into public.user_data_migration_runs
       (id, legacy_firebase_uid, destination_user_id, status, stage)
     values
       ($1, $2, $3, 'queued', 'queued'),
       ($4, $5, $6, 'running', 'paused')`,
    [runA, legacyUidA, userA.id, runB, legacyUidB, userB.id],
  );

  const { backend, workerOptions } = createTestMigration();
  pointBackendCodeAtNamespace(stackBackend);
  const previousToken = process.env.MIGRATION_WORKER_TOKEN;
  process.env.MIGRATION_WORKER_TOKEN = WORKER_TOKEN;
  onTestFinished(() => {
    if (previousToken === undefined) delete process.env.MIGRATION_WORKER_TOKEN;
    else process.env.MIGRATION_WORKER_TOKEN = previousToken;
  });

  backend.documents.clear();
  const vector = JSON.stringify({
    data: [{ index: 0, embedding: Array.from({ length: 1536 }, () => 0.1) }],
    model: "google/gemini-embedding-2",
    usage: { prompt_tokens: 1, total_tokens: 1 },
  });
  const existingRoutes = [...backend.routes];
  backend.routes.clear();
  backend.routes.set(EMBEDDINGS_URL, () => ({ body: vector }));
  for (const [prefix, route] of existingRoutes)
    backend.routes.set(prefix, route);
  for (const origin of ["https://example.com/", "https://www.example.com/"])
    backend.routes.set(origin, () => ({ status: 404 }));

  const docsByUid = new Map<string, Map<MemexV1SourceCollection, TestRow[]>>();
  const urlA0 = `https://example.com/${legacyUidA}/0`;
  const urlA1 = `https://example.com/${legacyUidA}/1`;
  const urlB0 = `https://example.com/${legacyUidB}/0`;
  for (const [uid, pageId, url, title, offset] of [
    [legacyUidA, "page-0", urlA0, "Account A Page 0", 0],
    [legacyUidA, "page-1", urlA1, "Account A Page 1", 1_000],
    [legacyUidB, "page-b", urlB0, "Account B Page", 0],
  ] as const) {
    addFirestoreDoc(docsByUid, uid, "personalContentMetadata", pageId, {
      canonicalUrl: url,
      title,
      createdWhen: CREATED_AT + offset,
    });
    addFirestoreDoc(
      docsByUid,
      uid,
      "personalContentLocator",
      `locator-${pageId}`,
      {
        personalContentMetadata: pageId,
        location: url,
        primary: true,
        locationType: "remote",
        locationScheme: "normalized-url-v1",
      },
    );
  }
  const extraDocs: Array<
    [string, MemexV1SourceCollection, string, Record<string, string | number>]
  > = [
    [
      legacyUidA,
      "personalTag",
      "tag-a",
      { name: "Research", createdWhen: CREATED_AT },
    ],
    [
      legacyUidA,
      "personalAnnotation",
      "note-a",
      {
        personalContentMetadata: "page-0",
        comment: "<p>Note 0</p>",
        createdWhen: CREATED_AT,
      },
    ],
    [
      legacyUidA,
      "personalTagConnection",
      "conn-page-a",
      {
        personalTag: "tag-a",
        collection: "personalContentMetadata",
        objectId: "page-0",
      },
    ],
    [
      legacyUidA,
      "personalTagConnection",
      "conn-note-a",
      {
        personalTag: "tag-a",
        collection: "personalAnnotation",
        objectId: "note-a",
      },
    ],
    [
      legacyUidB,
      "personalTag",
      "tag-b",
      { name: "Private B", createdWhen: CREATED_AT },
    ],
    [
      legacyUidB,
      "personalTagConnection",
      "conn-page-b",
      {
        personalTag: "tag-b",
        collection: "personalContentMetadata",
        objectId: "page-b",
      },
    ],
  ];
  for (const [uid, col, id, data] of extraDocs)
    addFirestoreDoc(docsByUid, uid, col, id, data);

  onTestFinished(async () => {
    await db.query(
      "delete from public.content_entities where metadata->>'url' = any($1)",
      [[urlA0, urlA1, urlB0]],
    );
  });

  const stackOrigins = [stack.apiUrl, stack.publicUrl, stack.qdrantUrl].filter(
    Boolean,
  );
  const clients: Client[] = [];
  onTestFinished(async () => {
    await Promise.all(
      clients.map((client) => client.end().catch(() => undefined)),
    );
  });

  function startProcess(options: { crashOnCheckpoint?: number } = {}) {
    let client: Client | undefined;
    const ownership = new PostgresWorkOwnershipService({
      createClient: async () => {
        client = new Client({ connectionString: stack.databaseUrl });
        clients.push(client);
        return client;
      },
      onError: (error) => {
        throw error;
      },
    });
    Object.assign(globalThis, {
      [Symbol.for("memex.workOwnership")]: ownership,
    });

    let disconnected = false;
    let checkpointCalls = 0;
    const firestoreUids: string[] = [];
    const contentPosts: string[] = [];

    backend.transport = async (input, init) => {
      const request = describeRequest(input, init);
      const url = new URL(
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url,
      );
      if (
        request.includes("/rpc/checkpoint_migration_processing_requests") &&
        options.crashOnCheckpoint !== undefined &&
        ++checkpointCalls === options.crashOnCheckpoint
      ) {
        disconnected = true;
      }
      if (disconnected) {
        throw new TypeError("Database connection lost");
      }
      if (url.hostname === "firestore.googleapis.com") {
        const parts = url.pathname.split("/").filter(Boolean);
        const collection = parts.at(-3) as MemexV1SourceCollection;
        const uid = parts.at(-2) ?? "";
        firestoreUids.push(uid);
        return new Response(
          JSON.stringify({
            documents: docsByUid.get(uid)?.get(collection) ?? [],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (
        request.startsWith("POST ") &&
        url.pathname.endsWith("/content_entities")
      ) {
        contentPosts.push(request);
      }
      const isStack = stackOrigins.some((origin) =>
        url.href.startsWith(origin),
      );
      return (isStack ? stackFetch : backend.fetch)(input, init);
    };

    return {
      ownership,
      worker: createMemexV1MigrationWorker(workerOptions),
      firestoreUids,
      contentPosts,
      endSession: async () => {
        await client?.end().catch(() => undefined);
        client = undefined;
      },
    };
  }

  const query = <Row extends Record<string, unknown>>(
    sql: string,
    values: unknown[],
  ) => db.query<Row>(sql, values).then(({ rows }) => rows);

  return {
    stack,
    userA,
    userB,
    legacyUidA,
    runA,
    runB,
    urlsA: [urlA0, urlA1],
    startProcess,
    crashAtCheckpoint: async (runId: string, checkpointNumber: number) => {
      const proc = startProcess({ crashOnCheckpoint: checkpointNumber });
      await expect(
        Effect.runPromise(
          proc.ownership.hold(
            `user-data-migration:${runId}`,
            proc.worker.importRun(runId, { recovering: false }),
          ),
        ),
      ).rejects.toThrow("Database connection lost");
      await proc.endSession();
      return proc;
    },
    recoverWithNewOwner: async (runId: string, proc = startProcess()) => {
      const key = `user-data-migration:${runId}`;
      const result = await Effect.runPromise(
        proc.ownership
          .waitUntilFree(key)
          .pipe(
            Effect.andThen(
              proc.ownership.runIfFree(
                key,
                proc.worker.importRun(runId, { recovering: true }),
              ),
            ),
          ),
      );
      await proc.endSession();
      return { next: proc, result };
    },
    queryRun: async (runId: string) =>
      (
        await query<{
          status: string;
          stage: string;
          completed_at: Date | null;
          failed_at: Date | null;
          consecutive_failures: number;
          failed_items: number | null;
        }>(
          `select status, stage, completed_at, failed_at, consecutive_failures,
                  (failure_metadata->'item_failures'->>'total')::int as failed_items
             from public.user_data_migration_runs where id = $1`,
          [runId],
        )
      )[0],
    queryRequests: (runId: string, kind?: "content" | "annotation") =>
      query<{
        id: string;
        parent_request_id: string | null;
        migration_item_id: string;
        migration_item_kind: string;
        overall_status: string;
        content_entity_id: string | null;
        migration_completed_at: Date | null;
        migration_error: string | null;
      }>(
        `select id, parent_request_id, migration_item_id, migration_item_kind,
                overall_status, content_entity_id, migration_completed_at, migration_error
           from public.content_processing_requests
          where migration_run_id = $1 and ($2::text is null or migration_item_kind = $2)
          order by created_at, id`,
        [runId, kind ?? null],
      ),
    queryUserLibrary: (userId: string) =>
      query<{
        content_id: string;
        type: string;
        url: string | null;
        text: string | null;
      }>(
        `select library.content_id, content.type,
                content.metadata->>'url' as url, content.metadata->>'text' as text
           from public.user_content_entities library
           join public.content_entities content on content.id = library.content_id
          where library.user_id = $1
          order by content.type, url, text, library.content_id`,
        [userId],
      ),
    queryUserTags: (userId: string) =>
      query<{ id: string; name: string }>(
        "select id, name from public.user_tags where user_id = $1 order by name",
        [userId],
      ),
    queryUserTagLinks: (userId: string) =>
      query<{ content_entity_id: string; tag_name: string }>(
        `select link.content_entity_id, tag.name as tag_name
           from public.user_content_entity_tags link
           join public.user_tags tag on tag.id = link.tag_id
          where link.user_id = $1
          order by link.content_entity_id, tag.name`,
        [userId],
      ),
  };
}

it(
  "recovers durable content written before checkpoint and keeps accounts and credentials isolated across ownership restart",
  async () => {
    const world = await createRestartWorld();
    const userBTagsBefore = await world.queryUserTags(world.userB.id);

    const first = await world.crashAtCheckpoint(world.runA, 1);

    expect(await world.queryRun(world.runA)).toMatchObject({
      status: "running",
      stage: "v1_content_processing",
      completed_at: null,
      failed_at: null,
    });
    const contentBeforeRestart = await world.queryRequests(
      world.runA,
      "content",
    );
    expect(contentBeforeRestart).toHaveLength(2);
    for (const row of contentBeforeRestart) {
      expect(row).toMatchObject({
        overall_status: "completed",
        content_entity_id: expect.any(String),
        migration_completed_at: null,
        migration_error: null,
      });
    }
    const pagesBeforeRestart = await world.queryUserLibrary(world.userA.id);
    expect(pagesBeforeRestart.map((row) => row.url)).toEqual(world.urlsA);
    expect(
      (await world.queryUserTags(world.userA.id)).map((tag) => tag.name),
    ).not.toContain("Research");
    expect(await world.queryRun(world.runB)).toMatchObject({
      status: "running",
      stage: "paused",
    });
    expect(await world.queryUserLibrary(world.userB.id)).toEqual([]);

    const secondProcess = world.startProcess();
    const runsToResume = await Effect.runPromise(
      createMigrationRecoveryLogic().findRunsToResume(),
    );
    expect(runsToResume).toContain(world.runA);
    expect(runsToResume).not.toContain(world.runB);

    const { next: second, result: recovered } = await world.recoverWithNewOwner(
      world.runA,
      secondProcess,
    );
    expect(recovered).toEqual({ acquired: true, result: "completed" });
    expect(await world.queryRun(world.runA)).toMatchObject({
      status: "completed",
      stage: "completed",
      failed_at: null,
      consecutive_failures: 0,
      failed_items: 0,
    });
    expect(await world.queryRequests(world.runA, "content")).toEqual(
      contentBeforeRestart,
    );
    expect(
      second.contentPosts.filter((post) =>
        world.urlsA.some((url) => post.includes(url)),
      ),
    ).toEqual([]);

    const libraryA = await world.queryUserLibrary(world.userA.id);
    expect(libraryA.filter((row) => row.type === "web")).toEqual(
      pagesBeforeRestart,
    );
    const annotationA = libraryA.find((row) => row.type === "annotation");
    expect(annotationA?.text).toBe("Note 0");
    expect(await world.queryRequests(world.runA, "annotation")).toMatchObject([
      {
        overall_status: "completed",
        content_entity_id: annotationA?.content_id,
        migration_completed_at: expect.any(Date),
        migration_error: null,
      },
    ]);
    expect(
      (await world.queryUserTags(world.userA.id)).map((tag) => tag.name),
    ).toContain("Research");
    const page0Id = pagesBeforeRestart.find(
      (row) => row.url === world.urlsA[0],
    )?.content_id;
    expect(await world.queryUserTagLinks(world.userA.id)).toEqual(
      expect.arrayContaining([
        { content_entity_id: page0Id, tag_name: "Research" },
        { content_entity_id: annotationA?.content_id, tag_name: "Research" },
      ]),
    );

    const allUids = [...first.firestoreUids, ...second.firestoreUids];
    expect(first.firestoreUids.length).toBeGreaterThan(0);
    expect(second.firestoreUids.length).toBeGreaterThan(0);
    expect(allUids.every((uid) => uid === world.legacyUidA)).toBe(true);
    expect(await world.queryRun(world.runB)).toMatchObject({
      status: "running",
      stage: "paused",
    });
    expect(await world.queryRequests(world.runB)).toEqual([]);
    expect(await world.queryUserLibrary(world.userB.id)).toEqual([]);
    expect(await world.queryUserTags(world.userB.id)).toEqual(userBTagsBefore);
    expect(await world.queryUserTagLinks(world.userB.id)).toEqual([]);

    expect(
      await world.userB.client
        .from("user_content_entities")
        .select("content_id"),
    ).toMatchObject({ data: [], error: null, status: 200 });
    expect(
      await world.userB.client
        .from("user_tags")
        .select("name")
        .in("name", ["Research", "Private B"]),
    ).toMatchObject({ data: [], error: null, status: 200 });

    const runner = createUserDataMigrationRunner({
      consoleLike: { log() {}, error() {} },
      recovery: createMigrationRecoveryLogic(),
      reportError: () => undefined,
      workOwnership: second.ownership,
    });
    onTestFinished(() => runner.stop());
    const { adminLogic } = createMigrationWorkerAdmin(runner);
    expect(
      adminLogic.startRun(world.userB.accessToken, { runId: world.runA }),
    ).toEqual({ status: 401, body: { error: "unauthorized" } });
    const refusedAdmin = await withExpectedConsoleCalls({
      expectations: [
        {
          method: "info",
          messageIncludes:
            "[user-data-migration-worker] admin credential verification",
        },
      ],
      run: () =>
        Effect.runPromise(
          adminLogic.execute({
            operation: "retry-failed-content",
            payload: { runId: world.runA },
            credentials: {
              bearerToken: world.userB.accessToken,
              apiKey: world.stack.anonKey,
            },
          }),
        ),
    });
    expect(refusedAdmin).toEqual({
      status: 401,
      body: { error: "unauthorized" },
    });
  },
  RUN_TIMEOUT_MS,
);

it(
  "recovers an annotation committed before its checkpoint without duplicating it",
  async () => {
    const world = await createRestartWorld();

    await world.crashAtCheckpoint(world.runA, 2);

    expect(await world.queryRun(world.runA)).toMatchObject({
      status: "running",
      stage: "v1_annotation_relationships",
      completed_at: null,
      failed_at: null,
    });
    const annotationsBeforeRestart = await world.queryRequests(
      world.runA,
      "annotation",
    );
    expect(annotationsBeforeRestart).toMatchObject([
      {
        overall_status: "completed",
        content_entity_id: expect.any(String),
        migration_completed_at: null,
        migration_error: null,
      },
    ]);
    const annotationId = annotationsBeforeRestart[0]!.content_entity_id!;

    const { result: recovered } = await world.recoverWithNewOwner(world.runA);

    expect(recovered).toEqual({ acquired: true, result: "completed" });
    expect(await world.queryRun(world.runA)).toMatchObject({
      status: "completed",
      stage: "completed",
      failed_at: null,
      consecutive_failures: 0,
      failed_items: 0,
    });
    expect(await world.queryRequests(world.runA, "annotation")).toMatchObject([
      {
        id: annotationsBeforeRestart[0]!.id,
        parent_request_id: null,
        overall_status: "completed",
        content_entity_id: annotationId,
        migration_completed_at: expect.any(Date),
        migration_error: null,
      },
    ]);
    const annotationsAfterRestart = (
      await world.queryUserLibrary(world.userA.id)
    ).filter((row) => row.type === "annotation");
    expect(annotationsAfterRestart).toEqual([
      {
        content_id: annotationId,
        type: "annotation",
        url: null,
        text: "Note 0",
      },
    ]);
    expect(await world.queryUserLibrary(world.userB.id)).toEqual([]);
  },
  RUN_TIMEOUT_MS,
);
