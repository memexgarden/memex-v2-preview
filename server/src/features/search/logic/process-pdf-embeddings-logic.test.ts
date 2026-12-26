import { Effect } from "effect";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { recordedChat } from "../../pdf-ingestion/utils/test-pdf-ingestion-deps";
import {
  ProcessPdfEmbeddingsLogic,
  type ProcessPdfEmbeddingsLogicDeps,
} from "./process-pdf-embeddings-logic";

// The text of three pages of a real paper, one chunk for each page.
const texts = [1, 2, 3].map((page) => recordedChat("page", page).content);

function createBatch({ refusals }: { refusals: number }) {
  const job = {
    id: "job-1",
    entity_id: "paper",
    user_id: "user-1",
    chunk_index_start: 0,
    batch_limit: 25,
    status: "pending",
    attempts: 0,
    max_attempts: 5,
  };
  const embedded = new Set<string>();
  const requested: string[] = [];
  const failedRequests: unknown[] = [];
  const entityStatuses: string[] = [];
  const captured: unknown[] = [];
  let refusalsLeft = refusals;
  const chunks = texts.map((text, ordinal) => ({
    id: `chunk-${ordinal + 1}`,
    text,
    chunk_type: "text",
    ordinal,
    metadata: null,
  }));
  const deps = {
    searchWorkflow: { prepareSearchContentChunks: () => Effect.void },
    storage: {
      search: {
        getPdfEmbeddingJob: async () => ({ ...job }),
        updatePdfEmbeddingJob: async ({ patch }: { patch: object }) => {
          Object.assign(job, patch);
        },
        getContentEntityIdentity: async () => ({
          id: "paper",
          type: "pdf",
          user_id: null,
        }),
        getSearchChunks: async () =>
          chunks.filter(({ id }) => !embedded.has(id)),
        getSearchChunkIdsMissingEmbeddings: async (ids: string[]) =>
          ids.filter((id) => !embedded.has(id)),
        writeMissingSearchChunkEmbedding: async (row: {
          searchChunkId: string;
        }) => {
          embedded.add(row.searchChunkId);
          return true;
        },
        listPdfProcessingRequestIds: () => Effect.succeed(["request-1"]),
      },
      searchQdrant: { updateDenseVectors: () => Effect.succeed([]) },
      contentProcessing: {},
      pageInteractions: {
        setContentEntityMetadataStatus: async (input: { status: string }) => {
          entityStatuses.push(input.status);
        },
      },
    },
    services: {
      openRouter: {
        generateEmbedding: async (text: string) => {
          const chunk = chunks.find((entry) => entry.text.startsWith(text));
          requested.push(chunk!.id);
          if (chunk!.id === "chunk-2" && refusalsLeft > 0) {
            refusalsLeft -= 1;
            throw new Error("The model is gone");
          }
          return [1];
        },
      },
      backendSentry: {
        captureException: (error: unknown) => captured.push(error),
      },
      contentEmbeddingConcurrency: 2,
      logger: { error() {}, warn() {} },
    },
    aiBillingWorkflow: { getContentProcessingBillingContext: () => ({}) },
    contentProcessingWorkflow: {
      markContentProcessingStageFailed: async ({
        requestId,
        stage,
        error,
      }: Parameters<
        FunctionHandlerDeps["contentProcessingWorkflow"]["markContentProcessingStageFailed"]
      >[0]) => {
        failedRequests.push([requestId, stage, (error as Error).message]);
      },
    },
  } as unknown as ProcessPdfEmbeddingsLogicDeps;
  const logic = new ProcessPdfEmbeddingsLogic(deps);
  const run = async () => {
    const result = runBoundaryEffect(
      logic.execute({ job_id: "job-1" }, { userId: null }),
    );
    await vi.runAllTimersAsync();
    return result;
  };
  return {
    run,
    job,
    embedded,
    requested,
    failedRequests,
    entityStatuses,
    captured,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

test("embeds a batch again after an error, without the chunks that worked", async () => {
  const batch = createBatch({ refusals: 2 });

  await expect(batch.run()).resolves.toMatchObject({
    success: true,
    embeddingUpdated: true,
  });

  expect(batch.requested).toEqual([
    "chunk-1",
    "chunk-2",
    "chunk-3",
    "chunk-2",
    "chunk-2",
  ]);
  expect(batch.job).toMatchObject({
    status: "completed",
    attempts: 2,
    last_error: null,
  });
  expect(batch.failedRequests).toEqual([]);
  expect(batch.entityStatuses).toEqual([]);
});

test("shows a batch without attempts left on the PDF and its save", async () => {
  const batch = createBatch({ refusals: Number.POSITIVE_INFINITY });

  await expect(batch.run()).resolves.toEqual({
    success: false,
    embeddingUpdated: false,
    message: "The model is gone",
  });

  expect(batch.job).toMatchObject({
    status: "failed",
    attempts: 5,
    last_error: "The model is gone",
    finished_at: expect.any(String),
  });
  expect([...batch.embedded]).toEqual(["chunk-1", "chunk-3"]);
  expect(batch.failedRequests).toEqual([
    ["request-1", "indexing", "The model is gone"],
  ]);
  expect(batch.entityStatuses).toEqual(["failed"]);
  expect(batch.captured).toHaveLength(1);

  await expect(batch.run()).resolves.toMatchObject({
    message: "No-op: embedding job already finalized with status failed",
  });
});
