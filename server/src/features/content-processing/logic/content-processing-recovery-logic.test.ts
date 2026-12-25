import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { ContentProcessingRequestRow } from "../storage/types";
import {
  ContentProcessingPendingError,
  type ContentProcessingStage,
} from "../types";
import {
  ContentProcessingRecoveryLogic,
  type ContentProcessingRecoveryDeps,
} from "./content-processing-recovery-logic";

type Stage = ContentProcessingStage;
type Row = Pick<
  ContentProcessingRequestRow,
  | "id"
  | "source"
  | "overall_status"
  | "updated_at"
  | `${Stage}_status`
  | `${Stage}_attempts`
>;

const NOW = Date.parse("2026-12-23T12:00:00Z");
const HOUR = 60 * 60 * 1000;
const STAGES: Stage[] = ["fetch", "enrichment", "indexing", "auto_tagging"];
const ago = (ms: number) => new Date(NOW - ms).toISOString();

function save(id: string, patch: Partial<Row> = {}): Row {
  return {
    id,
    source: "save-content-entity",
    overall_status: "running",
    updated_at: ago(HOUR),
    fetch_status: "completed",
    fetch_attempts: 1,
    enrichment_status: "completed",
    enrichment_attempts: 1,
    indexing_status: "completed",
    indexing_attempts: 1,
    auto_tagging_status: "completed",
    auto_tagging_attempts: 1,
    ...patch,
  };
}

/** The request rows in memory. A stage completes unless the test replaces it. */
function setUp(
  rows: Row[],
  options: {
    busyKeys?: string[];
    resume?: (row: Row, stage: Stage) => Effect.Effect<void, unknown>;
    beforeWork?: (rows: Map<string, Row>) => void;
    pendingEntities?: string[];
    indexingEntities?: string[];
    embeddingsDisabled?: boolean;
  } = {},
) {
  const byId = new Map(rows.map((row) => [row.id, { ...row }]));
  const resumed: string[] = [];
  const failed: { stage: string; message: string }[] = [];
  const embedded: string[] = [];
  const reported: unknown[] = [];
  const closeStage = (id: string, stage: Stage, status: string) => {
    const row = byId.get(id)!;
    row[`${stage}_status`] = status;
    const isOpen = STAGES.some((name) =>
      ["pending", "running"].includes(row[`${name}_status`]),
    );
    if (!isOpen) row.overall_status = "completed";
  };
  const deps = {
    concurrency: 2,
    sources: { excluded: ["own-runner"], bulkImportItem: "bulk-item" },
    areEmbeddingsDisabled: () => options.embeddingsDisabled ?? false,
    storage: {
      contentProcessing: {
        listInterruptedRequests: (query: {
          updatedSince: string;
          excludedSources: string[];
        }) =>
          Effect.sync(() =>
            [...byId.values()]
              .filter(
                (row) =>
                  row.overall_status === "running" &&
                  row.updated_at >= query.updatedSince &&
                  !query.excludedSources.includes(row.source),
              )
              .map(({ id, updated_at }) => ({ id, updated_at })),
          ),
        listOldRequests: (query: {
          updatedBefore: string;
          excludedSources: string[];
          limit: number;
        }) =>
          Effect.sync(() =>
            [...byId.values()]
              .filter(
                (row) =>
                  row.overall_status === "running" &&
                  row.updated_at < query.updatedBefore &&
                  !query.excludedSources.includes(row.source),
              )
              .slice(0, query.limit)
              .map(({ id }) => id),
          ),
        loadRequest: async (id: string) => ({ ...byId.get(id)! }),
        updateRequestIfUnchanged: async (input: {
          requestId: string;
          patch: Partial<Row>;
        }) => {
          Object.assign(byId.get(input.requestId)!, input.patch);
          return true;
        },
      },
      search: {
        listEntitiesWithPendingSearchChunkEmbeddings: async () =>
          (options.pendingEntities ?? []).map((entityId) => ({
            entityId,
            userId: "user",
          })),
        listRunningContentIndexingEntityIds: async () =>
          new Set(options.indexingEntities),
      },
    },
    services: {
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      backendSentry: {
        captureException: (error: unknown) => reported.push(error),
      },
      workOwnership: {
        runIfFree: (key: string, work: Effect.Effect<unknown>) => {
          if (options.busyKeys?.includes(key))
            return Effect.succeed({ acquired: false });
          options.beforeWork?.(byId);
          return Effect.map(work, (result) => ({ acquired: true, result }));
        },
      },
    },
    resumeStage: (row: Row, stage: Stage) => {
      resumed.push(`${row.id}:${stage}`);
      return (
        options.resume?.(row, stage) ??
        Effect.sync(() => closeStage(row.id, stage, "completed"))
      );
    },
    failStage: (row: Row, stage: Stage, error: Error) =>
      Effect.sync(() => {
        failed.push({ stage, message: error.message });
        closeStage(row.id, stage, "failed");
        if (stage !== "auto_tagging")
          byId.get(row.id)!.overall_status = "failed";
      }),
    isWaitingForPdf: () => Effect.succeed(false),
    isReplaced: () => Effect.succeed(false),
    recordFailure: () => Effect.void,
    embedPendingEntity: ({ entityId }: { entityId: string }) =>
      Effect.sync(() => embedded.push(entityId)),
  } as unknown as ContentProcessingRecoveryDeps;
  const recover = async () => {
    const result = Effect.runPromise(
      new ContentProcessingRecoveryLogic(deps).recover(),
    );
    await vi.advanceTimersByTimeAsync(10_000);
    return result;
  };
  return { recover, resumed, failed, embedded, reported, rows: byId };
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("the recovery of interrupted saves", () => {
  test("continues from the first unfinished stage to the end", async () => {
    const { recover, resumed, rows } = setUp([
      save("cut-off", {
        enrichment_status: "running",
        indexing_status: "pending",
        auto_tagging_status: "pending",
      }),
      save("done", { overall_status: "completed" }),
    ]);

    await expect(recover()).resolves.toMatchObject({
      unfinishedRequestCount: 1,
      resumedRequestCount: 1,
      failedRequestCount: 0,
    });

    expect(resumed).toEqual([
      "cut-off:enrichment",
      "cut-off:indexing",
      "cut-off:auto_tagging",
    ]);
    expect(rows.get("cut-off")!.overall_status).toBe("completed");
  });

  test("leaves work that runs in another process alone", async () => {
    const { recover, resumed, failed } = setUp(
      [save("live", { indexing_status: "running" })],
      { busyKeys: ["content-processing:live"] },
    );

    await expect(recover()).resolves.toMatchObject({ resumedRequestCount: 0 });

    expect(resumed).toEqual([]);
    expect(failed).toEqual([]);
  });

  test("ends a request that did not change for 24 hours and never starts it", async () => {
    const { recover, resumed, failed, rows } = setUp([
      save("old", {
        indexing_status: "running",
        updated_at: ago(24 * HOUR + 1),
      }),
      save("recent", {
        indexing_status: "running",
        updated_at: ago(24 * HOUR - 1000),
      }),
    ]);

    await expect(recover()).resolves.toMatchObject({
      endedRequestCount: 1,
      resumedRequestCount: 1,
    });

    expect(resumed).toEqual(["recent:indexing"]);
    expect(failed).toEqual([]);
    expect(rows.get("old")).toMatchObject({
      overall_status: "failed",
      indexing_status: "failed",
    });
  });

  test("gives a save that only starts the time to mark its request", async () => {
    const { recover, resumed } = setUp(
      [save("new", { fetch_status: "running", updated_at: ago(1000) })],
      {
        beforeWork: (rows) => {
          expect(Date.now()).toBe(NOW + 9_000);
          rows.get("new")!.overall_status = "completed";
        },
      },
    );

    await recover();

    expect(resumed).toEqual([]);
  });

  test("leaves the sources with their own recovery to it", async () => {
    const { recover, resumed } = setUp([
      save("own", { source: "own-runner", enrichment_status: "running" }),
      save("bulk-fetch", { source: "bulk-item", fetch_status: "running" }),
      save("bulk-index", { source: "bulk-item", indexing_status: "running" }),
    ]);

    await recover();

    expect(resumed).toEqual(["bulk-index:indexing"]);
  });

  test("fails a stage that stopped three times with a message to retry", async () => {
    const { recover, resumed, failed, rows } = setUp([
      save("crashes", { fetch_status: "running", fetch_attempts: 3 }),
    ]);

    await expect(recover()).resolves.toMatchObject({ failedRequestCount: 1 });

    expect(resumed).toEqual([]);
    expect(failed).toEqual([
      {
        stage: "fetch",
        message:
          "Saving stopped 3 times before it finished. Save the item again to retry.",
      },
    ]);
    expect(rows.get("crashes")!.overall_status).toBe("failed");
  });

  test("starts interrupted tagging again up to the limit", async () => {
    const tagging = { auto_tagging_status: "running" };
    const { recover, resumed, failed } = setUp([
      save("again", { ...tagging, auto_tagging_attempts: 2 }),
      save("limit", { ...tagging, auto_tagging_attempts: 3 }),
    ]);

    await recover();

    expect(resumed).toEqual(["again:auto_tagging"]);
    expect(failed).toMatchObject([{ stage: "auto_tagging" }]);
  });

  test("indexes content whose interrupted tagging reached the limit", async () => {
    const { recover, resumed, rows } = setUp([
      save("limit", {
        indexing_status: "running",
        auto_tagging_status: "running",
        auto_tagging_attempts: 3,
      }),
    ]);

    await recover();

    expect(resumed).toEqual(["limit:indexing"]);
    expect(rows.get("limit")!.indexing_status).toBe("completed");
  });

  test("records and reports the error of a stage and continues the others", async () => {
    const error = new Error("The page could not be read");
    const { recover, failed, reported, rows } = setUp(
      [
        save("broken", { enrichment_status: "running" }),
        save("fine", { enrichment_status: "completed" }),
      ],
      { resume: () => Effect.fail(error) },
    );

    await expect(recover()).resolves.toMatchObject({ failedRequestCount: 1 });

    expect(failed).toEqual([{ stage: "enrichment", message: error.message }]);
    expect(reported).toEqual([error]);
    expect(rows.get("broken")!.overall_status).toBe("failed");
  });

  test("does not fail a stage that still runs elsewhere", async () => {
    const pending = new ContentProcessingPendingError(
      "Transcription still runs",
      "waits",
      "enrichment",
      1000,
    );
    const { recover, failed, reported, rows } = setUp(
      [save("waits", { enrichment_status: "running" })],
      { resume: () => Effect.fail(pending) },
    );

    await recover();

    expect(failed).toEqual([]);
    expect(reported).toEqual([pending]);
    expect(rows.get("waits")!.overall_status).toBe("running");
  });

  test("does not repeat a stage that stays open", async () => {
    const { recover, resumed, failed } = setUp(
      [save("pdf", { auto_tagging_status: "pending" })],
      { resume: () => Effect.void },
    );

    await recover();

    expect(resumed).toEqual(["pdf:auto_tagging"]);
    expect(failed).toEqual([]);
  });
});

describe("chunks that wait for an embedding", () => {
  test("are embedded unless their save or another process does it", async () => {
    const { recover, embedded } = setUp([], {
      pendingEntities: ["queued", "indexing", "busy"],
      indexingEntities: ["indexing"],
      busyKeys: ["content-embedding:busy"],
    });

    await expect(recover()).resolves.toMatchObject({ embeddedEntityCount: 1 });

    expect(embedded).toEqual(["queued"]);
  });

  test("wait while embeddings are off", async () => {
    const { recover, embedded } = setUp([], {
      pendingEntities: ["queued"],
      embeddingsDisabled: true,
    });

    await recover();

    expect(embedded).toEqual([]);
  });
});
