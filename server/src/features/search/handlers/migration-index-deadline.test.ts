import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createFakeBackend } from "../../core/live/test-fake-backend";
import type { FunctionHandlerDeps } from "../../core/handlers/types";

type MigrationState = {
  migratedCounts: Record<string, number>;
  warnings: Array<{ code: string; message: string; details?: unknown }>;
  cursors: Record<string, unknown>;
};
type MigrationStep = {
  stepIndexingPhase(
    deps: unknown,
    state: MigrationState,
    userId: string,
    pageSize: number,
  ): Promise<void>;
  createInitialState(input: Record<string, unknown>): MigrationState;
  INDEXING_ENTITY_TIMEOUT_MS: number;
};

// The test type check cannot read the `.ts` import paths of server/functions.
const loadStep = async (file: string): Promise<Partial<MigrationStep>> =>
  import(`../../../../functions/migrate-user-data/${file}.ts`);
const { stepIndexingPhase, createInitialState, INDEXING_ENTITY_TIMEOUT_MS } = {
  ...(await loadStep("step-indexing")),
  ...(await loadStep("migration-state")),
  ...(await loadStep("migration-constants")),
} as MigrationStep;

const PAGE_ID = "5b3a1c86-0f0f-4b52-9d6f-6f7a5b0f3c11";
const PAGE_URL = "https://en.wikipedia.org/wiki/Sourdough";
const DEADLINE_MESSAGE = `Indexing timed out after ${INDEXING_ENTITY_TIMEOUT_MS}ms`;

type HeldStep = "read" | "chunks" | "vectors" | "sync";
type ChunkRow = { id: string; text: string } & Record<string, unknown>;

const ARTICLE = {
  type: "web",
  external_id: PAGE_URL,
  metadata: {
    url: PAGE_URL,
    title: "Sourdough",
    summary: "Sourdough is bread made by fermentation.",
  },
};
const VIDEO = {
  type: "youtube",
  external_id: "dQw4w9WgXcQ",
  metadata: {
    title: "Never Gonna Give You Up",
    channel_id: "UCuAXFkgsw1L7xaCfnd5JJOw",
  },
};

/** One library with one saved item. The held step answers after release(). */
function createLibrary(
  held?: HeldStep,
  content = ARTICLE as typeof ARTICLE | typeof VIDEO,
) {
  const events: string[] = [];
  const reached = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  const step = async (name: HeldStep) => {
    events.push(name);
    if (name !== held) return;
    reached.resolve();
    await gate.promise;
  };
  const page = {
    ...content,
    id: PAGE_ID,
    user_id: null,
    lifecycle_status: "enrichment-done",
  };
  const chunks = new Map<string, ChunkRow>();
  const failures: string[] = [];
  const { workflows, request } = createFakeBackend({
    storage: {
      contentBodies: {
        hydrateBodies: async (metadata: object) => {
          await step("read");
          return metadata;
        },
      },
      search: {
        getIndexingContentEntity: async () => page,
        hasUserProfile: async () => true,
        // The channel of the video is not indexed.
        findContentEntityByTypeAndExternalId: async () => null,
        hasPriorContentIndexRows: async () => false,
        persistContentIndexChunkBatch: async (batch: {
          searchChunkRows: ChunkRow[];
        }) => {
          await step("chunks");
          for (const row of batch.searchChunkRows) {
            chunks.set(row.id, {
              embedding_status: "pending",
              model_version: null,
              embedding_updated_at: null,
              ...row,
            });
          }
        },
        getSearchChunks: async () => [...chunks.values()],
        getContentEntityUserId: async () => null,
        getPrimarySearchChunkAnchors: async () => [],
        getSearchChunkIdsMissingEmbeddings: async (ids: string[]) => ids,
        updateSearchChunkEmbedding: async (row: { searchChunkId: string }) => {
          chunks.get(row.searchChunkId)!.embedding_status = "completed";
          return true;
        },
        failSearchChunkEmbeddings: async (params: {
          chunkIds: string[];
          errorMessage: string;
        }) => {
          for (const id of params.chunkIds) {
            chunks.get(id)!.embedding_status = `failed: ${params.errorMessage}`;
          }
        },
      },
      searchQdrant: { updateDenseVectors: async () => undefined },
      pageInteractions: {
        setContentEntityMetadataStatus: async (row: { status: string }) => {
          page.lifecycle_status = row.status;
        },
      },
    },
  });
  const deps = request({
    userId: "user-1",
    isServiceRequest: true,
    services: {
      openRouter: {
        supportsEmbeddings: async () => true,
        generateEmbedding: async () => {
          await step("vectors");
          return [0.1];
        },
      },
      contentEmbeddingConcurrency: 1,
      logger: { error: () => undefined, warn: () => undefined },
      backendSentry: { captureException: () => undefined },
    } as unknown as FunctionHandlerDeps["services"],
    searchWorkflow: {
      ...workflows.searchWorkflow,
      syncSearchContentChunks: async () => step("sync"),
    } as unknown as FunctionHandlerDeps["searchWorkflow"],
    searchRuntimeWorkflow: {
      ...workflows.searchRuntimeWorkflow,
      isFeatureEnabledForUser: async () => false,
    },
    pageInteractionsRuntimeWorkflow: {
      ...workflows.pageInteractionsRuntimeWorkflow,
      failureInbox: {
        clearAsyncIngestionFailure: async () => undefined,
        recordAsyncIngestionFailure: async (failure: {
          failureMessage: string;
        }) => {
          failures.push(failure.failureMessage);
        },
      },
    } as unknown as FunctionHandlerDeps["pageInteractionsRuntimeWorkflow"],
  });
  const query = {
    select: () => query,
    eq: () => query,
    gt: () => query,
    order: () => query,
    limit: async () => ({
      data: [
        {
          content_id: PAGE_ID,
          content_entities: { id: PAGE_ID, type: content.type },
        },
      ],
      error: null,
    }),
  };
  const migrationDeps = { ...deps, db: { from: () => query } };
  const state = createInitialState({
    legacyFirebaseUid: "legacy-user",
    source: "firebase-production",
    dryRun: false,
    skipIndexing: false,
    skipEmbeddings: false,
    mode: "full",
  });
  return {
    events,
    failures,
    page,
    state,
    run: () => stepIndexingPhase(migrationDeps, state, "user-1", 10),
    chunkStates: () =>
      [...chunks.values()].map(({ embedding_status }) => embedding_status),
    reached: reached.promise,
    release: gate.resolve,
  };
}

type Library = ReturnType<typeof createLibrary>;

async function runToDeadline(library: Library, releaseAfterMs?: number) {
  const step = library.run();
  await library.reached;
  if (releaseAfterMs !== undefined) {
    setTimeout(library.release, releaseAfterMs);
  }
  await vi.advanceTimersByTimeAsync(INDEXING_ENTITY_TIMEOUT_MS);
  await step;
  expect(library.state.migratedCounts.indexed_entities).toBe(0);
  expect(library.state.warnings).toEqual([
    {
      code: "INDEXING_FAILED",
      message: `Failed to index entity ${PAGE_ID}: ${DEADLINE_MESSAGE}`,
      details: { entityId: PAGE_ID, type: library.page.type },
    },
  ]);
  const stateAtDeadline = structuredClone(library.state);
  library.release();
  // The late work ends in this time.
  await vi.advanceTimersByTimeAsync(1_000);
  expect(library.state).toEqual(stateAtDeadline);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
});

afterEach(() => {
  vi.useRealTimers();
});

test("an entity that is indexed in time counts and leaves no timer", async () => {
  const library = createLibrary();

  await library.run();

  expect(library.state.migratedCounts.indexed_entities).toBe(1);
  expect(library.state.warnings).toEqual([]);
  expect(library.page.lifecycle_status).toBe("indexing-done");
  expect(new Set(library.chunkStates())).toEqual(new Set(["completed"]));
  expect(vi.getTimerCount()).toBe(0);
});

test("the deadline stops indexing before the first index write", async () => {
  const library = createLibrary("read");

  await runToDeadline(library);

  expect(library.events).toEqual(["read"]);
  expect(library.failures).toEqual([DEADLINE_MESSAGE]);
  expect(library.page.lifecycle_status).toBe("enrichment-done");
  expect(vi.getTimerCount()).toBe(0);
});

test("an accepted chunk write reaches the search index, and no vector is requested", async () => {
  const library = createLibrary("chunks");

  await runToDeadline(library);

  expect(library.events).toEqual(["read", "chunks", "sync"]);
  // The next run sets a failed chunk back to pending.
  expect(new Set(library.chunkStates())).toEqual(
    new Set([`failed: ${DEADLINE_MESSAGE}`]),
  );
  expect(library.failures).toEqual([DEADLINE_MESSAGE]);
  expect(library.page.lifecycle_status).toBe("enrichment-done");
});

test("a vector that was requested before the deadline is kept", async () => {
  const library = createLibrary("vectors");

  await runToDeadline(library);

  expect(new Set(library.chunkStates())).toEqual(new Set(["completed"]));
  expect(library.page.lifecycle_status).toBe("indexing-done");
  expect(library.failures).toEqual([]);
});

test("the deadline ends the wait for the channel of an indexed video", async () => {
  const library = createLibrary("vectors", VIDEO);

  // The wait for the channel takes up to 15 seconds and passes the deadline.
  await runToDeadline(library, INDEXING_ENTITY_TIMEOUT_MS - 5_000);

  expect(new Set(library.chunkStates())).toEqual(new Set(["completed"]));
  expect(library.page.lifecycle_status).toBe("indexing-done");
  expect(vi.getTimerCount()).toBe(0);
});
