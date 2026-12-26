/** The request row on the real database, also when two processes change it. */
import { randomUUID } from "node:crypto";
import { Effect } from "effect";
import { expect, onTestFinished, test } from "vitest";
import { createTestBackend } from "../../core/tests/api";
import { ContentProcessingTriggerLogic } from "../logic/content-processing-trigger-logic";
import { ContentProcessingStorage } from "../storage/content-processing-storage";
import type { ContentProcessingRequestRow } from "../storage/types";
import {
  markContentProcessingStageCompleted,
  markContentProcessingStageRunning,
  patchContentProcessingResult,
  recordSummaryAiConnectionUnavailable,
} from "./processing-requests";

/** Lets another process write between a read and the write that depends on it. */
class InterleavedStorage extends ContentProcessingStorage {
  afterAttemptsRead: () => Promise<void> = async () => {};
  afterRequestRead: () => Promise<void> = async () => {};

  override loadStageAttempts(
    ...args: Parameters<ContentProcessingStorage["loadStageAttempts"]>
  ) {
    return super
      .loadStageAttempts(...args)
      .pipe(Effect.tap(() => Effect.promise(() => this.afterAttemptsRead())));
  }

  override async loadRequest(requestId: string) {
    const request = await super.loadRequest(requestId);
    const change = this.afterRequestRead;
    this.afterRequestRead = async () => {};
    await change();
    return request;
  }
}

async function setUp(
  row: Partial<
    Pick<
      ContentProcessingRequestRow,
      | "overall_status"
      | "enrichment_status"
      | "indexing_status"
      | "last_error_stage"
      | "last_error_message"
    >
  > = {},
) {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const requestId = randomUUID();
  onTestFinished(async () => {
    await backend.db.query(
      "delete from public.content_processing_requests where id = $1",
      [requestId],
    );
  });
  await backend.db.query(
    `insert into public.content_processing_requests
       (id, original_payload, current_stage, overall_status, fetch_status,
        enrichment_status, indexing_status, last_error_stage, last_error_message)
     values ($1, '{}', 'indexing', $2, 'completed', $3, $4, $5, $6)`,
    [
      requestId,
      row.overall_status ?? "running",
      row.enrichment_status ?? "completed",
      row.indexing_status ?? "pending",
      row.last_error_stage ?? null,
      row.last_error_message ?? null,
    ],
  );
  const db = backend.serviceClient;
  const storage = new InterleavedStorage({ db });
  const readRow = async () => {
    const { rows } = await backend.db.query<ContentProcessingRequestRow>(
      "select * from public.content_processing_requests where id = $1",
      [requestId],
    );
    return rows[0]!;
  };
  const trigger = new ContentProcessingTriggerLogic({
    storage: { contentProcessing: storage },
  } as never);
  return {
    requestId,
    storage,
    deps: { storage: { contentProcessing: storage } },
    otherProcess: {
      storage: { contentProcessing: new ContentProcessingStorage({ db }) },
    },
    recordFailure: (
      failure: Parameters<ContentProcessingTriggerLogic["recordFailure"]>[0],
    ) => Effect.runPromise(trigger.recordFailure(failure)),
    readRow,
  };
}

test("two runs of a stage that start together count as two attempts", async () => {
  const { deps, requestId, storage, readRow } = await setUp();
  const bothRead = Promise.withResolvers<void>();
  let reads = 0;
  storage.afterAttemptsRead = async () => {
    reads += 1;
    if (reads === 2) bothRead.resolve();
    await bothRead.promise;
  };
  const start = () =>
    markContentProcessingStageRunning({ deps, requestId, stage: "indexing" });

  await Promise.all([start(), start()]);

  expect(await readRow()).toMatchObject({
    indexing_status: "running",
    indexing_attempts: 2,
    fetch_attempts: 1,
  });
});

test("a stage of a deleted request starts without an error", async () => {
  const { deps } = await setUp();

  await expect(
    markContentProcessingStageRunning({
      deps,
      requestId: randomUUID(),
      stage: "indexing",
    }),
  ).resolves.toBeUndefined();
});

test.each(["auto_tagging", "indexing"] as const)(
  "a failed call leaves %s completed when the stage ended meanwhile",
  async (stage) => {
    const { otherProcess, requestId, storage, recordFailure, readRow } =
      await setUp();
    storage.afterRequestRead = () =>
      markContentProcessingStageCompleted({
        deps: otherProcess,
        requestId,
        stage,
      });

    await recordFailure({
      requestId,
      stage,
      error: new Error("The call timed out"),
    });

    expect(await readRow()).toMatchObject({
      overall_status: "running",
      [`${stage}_status`]: "completed",
      [`${stage}_error`]: null,
      last_error_stage: null,
      last_error_message: null,
    });
  },
);

test("a failed call is recorded and keeps a result that arrived meanwhile", async () => {
  const { otherProcess, requestId, storage, recordFailure, readRow } =
    await setUp();
  storage.afterRequestRead = () =>
    patchContentProcessingResult({
      deps: otherProcess,
      requestId,
      resultPatch: { enrichment: { success: true } },
    });

  await recordFailure({
    requestId,
    stage: "indexing",
    error: Object.assign(new Error("No credits"), { errorCode: "credits" }),
  });

  expect(await readRow()).toMatchObject({
    current_stage: "indexing",
    overall_status: "failed",
    indexing_status: "failed",
    indexing_error: "No credits",
    last_error_stage: "indexing",
    last_error_message: "No credits",
    result_payload: { enrichment: { success: true }, errorCode: "credits" },
  });
});

test("a failed tagging call keeps the failure that already ended the save", async () => {
  const { requestId, recordFailure, readRow } = await setUp({
    overall_status: "failed",
    indexing_status: "failed",
    last_error_stage: "indexing",
    last_error_message: "Indexing failed",
  });

  await recordFailure({
    requestId,
    stage: "auto_tagging",
    error: new Error("Tagging failed"),
  });

  expect(await readRow()).toMatchObject({
    current_stage: "indexing",
    overall_status: "failed",
    auto_tagging_status: "failed",
    auto_tagging_error: "Tagging failed",
    last_error_stage: "indexing",
    last_error_message: "Indexing failed",
  });
});

test("a summary failure is stored, and an error of the database is reported", async () => {
  const { deps, requestId, readRow } = await setUp();
  const reported: unknown[] = [];
  const record = (id: string) =>
    recordSummaryAiConnectionUnavailable({
      deps: {
        ...deps,
        services: {
          backendSentry: {
            captureException: (error: unknown) => reported.push(error),
          },
        },
      } as never,
      requestId: id,
      contentEntityId: randomUUID(),
      error: { code: "connection_unavailable", provider: "claude" },
    });

  await record(requestId);
  expect(reported).toEqual([]);
  expect((await readRow()).result_payload).toEqual({
    aiConnectionUnavailable: {
      summary: { provider: "claude", connectionId: null },
    },
  });

  await record("not-a-uuid");
  expect(reported).toMatchObject([{ code: "22P02" }]);
});
