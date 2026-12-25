import { Effect } from "effect";
import { describe, expect, test, vi } from "vitest";
import type { ContentProcessingRequestRow } from "../../content-processing/types";
import {
  createTestSaveContentBackend,
  TEST_REQUEST_ID,
} from "../logic/test-save-content-backend";
import {
  recordSaveFailure,
  resumeSaveAutoTagging,
  resumeSaveEnrichment,
  resumeSaveFetch,
} from "./resume-save-stages";

const UPDATED_AT = "2026-12-23T10:00:00Z";
const contentId = "5b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a2b";
const pagePayload = {
  data: {
    id: contentId,
    type: "web",
    url: "https://en.wikipedia.org/wiki/Sourdough",
  },
};
const CLAIM = "storage.contentProcessing.updateRequestIfUnchanged";
const STORED = "storage.autoTagging.getContentEntityRow";
const LIFECYCLE = "storage.pageInteractions.getContentEntityLifecycleStatus";
const SKIPPED = "workflow.contentProcessing.markContentProcessingStageSkipped";
const FAILURE = "workflow.failureInbox.recordAsyncIngestionFailure";
const SCHEDULE_ENRICH = "workflow.scheduleEnrichContentInvocation";

const request = (patch: Partial<ContentProcessingRequestRow> = {}) =>
  ({
    id: TEST_REQUEST_ID,
    updated_at: UPDATED_AT,
    original_payload: pagePayload,
    content_entity_id: contentId,
    content_type: "web",
    fetch_attempts: 1,
    ...patch,
  }) as ContentProcessingRequestRow;

describe("a save that stopped while it fetched", () => {
  const resume = (claimed: boolean, patch = {}) => {
    const save = vi.fn(async () => ({}));
    const backend = createTestSaveContentBackend({
      respond: { [CLAIM]: async () => claimed },
    });
    const run = Effect.runPromise(
      resumeSaveFetch({
        deps: backend.deps,
        request: request(patch),
        save: save as never,
      }),
    );
    return { backend, save, run };
  };

  test("runs again under the same request and counts the attempt", async () => {
    const { backend, save, run } = resume(true);
    await run;

    expect(backend.inputsOf(CLAIM)).toMatchObject([
      {
        requestId: TEST_REQUEST_ID,
        updatedAt: UPDATED_AT,
        patch: { fetch_status: "running", fetch_attempts: 2 },
      },
    ]);
    expect(save).toHaveBeenCalledOnce();
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        processingRequestId: TEST_REQUEST_ID,
        payload: expect.objectContaining({
          data: expect.objectContaining(pagePayload.data),
        }),
      }),
    );
  });

  test("stays untouched when its row changed meanwhile", async () => {
    const { save, run } = resume(false);
    await run;

    expect(save).not.toHaveBeenCalled();
  });

  test("fails with a message to retry when its input cannot be read", async () => {
    const { backend, save, run } = resume(true, { original_payload: {} });

    await expect(run).rejects.toThrow("Save the item again to retry");
    expect(backend.inputsOf(CLAIM)).toEqual([]);
    expect(save).not.toHaveBeenCalled();
  });
});

describe("a save that stopped while it enriched", () => {
  test("enriches the stored content again", async () => {
    const backend = createTestSaveContentBackend({
      respond: {
        [STORED]: () =>
          Effect.succeed({
            id: contentId,
            type: "web",
            metadata: { url: pagePayload.data.url },
          }),
      },
    });

    await Effect.runPromise(
      resumeSaveEnrichment({ deps: backend.deps, request: request() }),
    );

    expect(backend.inputsOf(SCHEDULE_ENRICH)).toMatchObject([
      { contentEntityId: contentId, processingRequestId: TEST_REQUEST_ID },
    ]);
  });

  test("leaves the pages of a PDF to the PDF ingestion", async () => {
    const backend = createTestSaveContentBackend();

    await Effect.runPromise(
      resumeSaveEnrichment({
        deps: backend.deps,
        request: request({ content_type: "pdf" }),
      }),
    );

    expect(backend.inputsOf(SKIPPED).map(({ stage }) => stage)).toEqual([
      "enrichment",
      "indexing",
    ]);
    expect(backend.inputsOf(SCHEDULE_ENRICH)).toEqual([]);
  });

  test.each([
    ["was never stored", { content_entity_id: null }],
    ["was deleted", {}],
  ])("fails with a clear message when the content %s", async (_case, patch) => {
    const backend = createTestSaveContentBackend();

    await expect(
      Effect.runPromise(
        resumeSaveEnrichment({ deps: backend.deps, request: request(patch) }),
      ),
    ).rejects.toThrow("Save the item again");
  });
});

describe("a save that stopped before its tagging", () => {
  const tag = async (patch: object, lifecycle: string | null) => {
    const backend = createTestSaveContentBackend({
      respond: { [LIFECYCLE]: async () => lifecycle },
    });
    await Effect.runPromise(
      resumeSaveAutoTagging({ deps: backend.deps, request: request(patch) }),
    );
    await backend.backgroundWork();
    return backend
      .inputsOf("invokeRegisteredFunction")
      .map((input) => input[0]);
  };

  test("is tagged", async () => {
    await expect(tag({}, null)).resolves.toEqual(["auto-tag-content"]);
  });

  test("waits for the PDF ingestion while the pages are not read", async () => {
    const pdf = { content_type: "pdf" };

    await expect(tag(pdf, "indexing")).resolves.toEqual([]);
    await expect(tag(pdf, "indexing-done")).resolves.toEqual([
      "auto-tag-content",
    ]);
  });
});

test("a failed recovery shows the save among the failed links", async () => {
  const backend = createTestSaveContentBackend();

  await Effect.runPromise(
    recordSaveFailure({
      deps: backend.deps,
      request: request(),
      error: new Error("Saving stopped"),
    }),
  );

  expect(backend.inputsOf(FAILURE)).toMatchObject([
    {
      entityId: contentId,
      failureCode: "save-content-entity-interrupted",
      failureMessage: "Saving stopped",
    },
  ]);
});
