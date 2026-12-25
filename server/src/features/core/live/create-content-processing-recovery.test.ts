/** Recovery of stopped indexing on the real database, beside another process. */
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { Effect } from "effect";
import { Client } from "pg";
import { expect, onTestFinished, test } from "vitest";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { ContentProcessingStorage } from "../../content-processing/storage/content-processing-storage";
import type { ContentProcessingRequestRow } from "../../content-processing/storage/types";
import {
  markContentProcessingStageCompleted,
  markContentProcessingStageRunning,
} from "../../content-processing/utils/processing-requests";
import { SearchStorage } from "../../search/storage/search-storage";
import { PostgresWorkOwnershipService } from "../services/postgres-work-ownership-service";
import { createTestBackend } from "../tests/api";
import { createTestBackendServices } from "../tests/test-services";
import { createContentProcessingRecoveryLogic } from "./create-content-processing-recovery";
import { setupDatabaseDeps } from "./setup-deps";

/**
 * Leaves the open saves of the other tests in this database alone, and lets
 * another process write once, between the read and the write of a count.
 */
class InterleavedStorage extends ContentProcessingStorage {
  requestId = "";
  beforeCount: () => Promise<void> = async () => {};

  override listInterruptedRequests(
    ...args: Parameters<ContentProcessingStorage["listInterruptedRequests"]>
  ) {
    return super
      .listInterruptedRequests(...args)
      .pipe(
        Effect.map((requests) =>
          requests.filter(({ id }) => id === this.requestId),
        ),
      );
  }

  override updateRequestIfAttemptsUnchanged(
    ...args: Parameters<
      ContentProcessingStorage["updateRequestIfAttemptsUnchanged"]
    >
  ) {
    const change = this.beforeCount;
    this.beforeCount = async () => {};
    return Effect.promise(change).pipe(
      Effect.andThen(super.updateRequestIfAttemptsUnchanged(...args)),
    );
  }
}

/** Leaves the pending pages of the other tests in this database alone. */
class OwnPagesSearchStorage extends SearchStorage {
  /** The saves of these tests have no page yet. */
  ownPageIds: string[] = [];

  override async listEntitiesWithPendingSearchChunkEmbeddings() {
    const pending = await super.listEntitiesWithPendingSearchChunkEmbeddings();
    return pending.filter(({ entityId }) => this.ownPageIds.includes(entityId));
  }
}

/** A save whose indexing left a result, but stopped before it was recorded. */
async function setUp() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
  const { rows } = await backend.db.query<{ id: string }>(
    `insert into public.content_processing_requests
       (original_payload, result_payload, current_stage, overall_status,
        fetch_status, enrichment_status, auto_tagging_status, indexing_status,
        indexing_attempts, updated_at)
     values ('{}', '{"indexingCheckpoint": {}}', 'indexing', 'running',
       'completed', 'completed', 'skipped', 'running', 1,
       now() - interval '1 minute') returning id`,
  );
  const requestId = rows[0]!.id;
  onTestFinished(async () => {
    await backend.db.query(
      "delete from public.content_processing_requests where id = $1",
      [requestId],
    );
  });
  const db = backend.serviceClient;
  const logger = new MemoryLoggerService();
  const reported: string[] = [];
  const workOwnership = new PostgresWorkOwnershipService({
    createClient: async () =>
      new Client({ connectionString: backend.stack.databaseUrl }),
    onError: (error) => {
      throw error;
    },
    idleCloseMs: 0,
  });
  return {
    requestId,
    readErrors: () => ({
      logged: logger.entries
        .filter(({ level }) => level === "error")
        .map(({ fields }) => (fields?.error as Error | undefined)?.message),
      reported,
    }),
    otherProcess: {
      storage: { contentProcessing: new ContentProcessingStorage({ db }) },
    },
    recover: (beforeCount: () => Promise<void> = async () => {}) => {
      const services = createTestBackendServices();
      const deps = setupDatabaseDeps({
        services: {
          ...services,
          logger,
          workOwnership,
          backendSentry: Object.assign(Object.create(services.backendSentry), {
            captureException: (error: Error) => reported.push(error.message),
          }),
        },
      });
      const contentProcessing = new InterleavedStorage({ db });
      contentProcessing.requestId = requestId;
      contentProcessing.beforeCount = beforeCount;
      const logic = createContentProcessingRecoveryLogic({
        ...deps,
        storage: {
          ...deps.storage,
          contentProcessing,
          search: new OwnPagesSearchStorage({
            db,
            directQueries: deps.storage.search.directQueries,
          }),
        },
        userId: null,
        isServiceRequest: true,
        request: new Request(backend.stack.apiUrl),
        getApiUrl: () => backend.stack.apiUrl,
      });
      return Effect.runPromise(logic.recover());
    },
    readRow: async () => {
      const result = await backend.db.query<ContentProcessingRequestRow>(
        "select * from public.content_processing_requests where id = $1",
        [requestId],
      );
      return result.rows[0]!;
    },
  };
}

test("counts a resumed run beside a run that another process starts", async () => {
  const { requestId, otherProcess, recover, readRow } = await setUp();

  await recover(() =>
    markContentProcessingStageRunning({
      deps: otherProcess,
      requestId,
      stage: "indexing",
    }),
  );

  expect((await readRow()).indexing_attempts).toBe(3);
});

test("a save that ends while its recovery starts is no failure", async () => {
  const { requestId, otherProcess, recover, readErrors, readRow } =
    await setUp();

  const result = await recover(() =>
    markContentProcessingStageCompleted({
      deps: otherProcess,
      requestId,
      stage: "indexing",
    }),
  );

  expect(result).toMatchObject({
    unfinishedRequestCount: 1,
    failedRequestCount: 0,
  });
  expect(readErrors()).toEqual({ logged: [], reported: [] });

  expect(await readRow()).toMatchObject({
    overall_status: "completed",
    indexing_status: "completed",
    indexing_error: null,
    last_error_message: null,
  });
});

test("an open save without its content is reported and fails", async () => {
  const { recover, readErrors, readRow } = await setUp();
  const message = "The saved content no longer exists. Save the item again.";

  expect(await recover()).toMatchObject({ failedRequestCount: 1 });

  const { logged, reported } = readErrors();
  expect(logged).toContain(message);
  expect(reported).toContain(message);
  expect(await readRow()).toMatchObject({
    overall_status: "failed",
    indexing_status: "failed",
    indexing_error: message,
  });
});
