import { Effect } from "effect";
import { describe, expect, test } from "vitest";
import { ContentProcessingPendingError } from "../../content-processing/types";
import { saveContentEntity } from "./save-content-entity-logic";
import {
  createTestSaveContentBackend,
  TEST_REQUEST_ID,
  TEST_STORED_CONTENT_ID,
  TEST_USER_ID,
} from "./test-save-content-backend";

const page = { type: "web", url: "https://en.wikipedia.org/wiki/Sourdough" };
const pdf = { type: "pdf", url: "https://arxiv.org/pdf/2406.00693v2" };
const reel = {
  type: "instagram",
  url: "https://www.instagram.com/reel/CuZsgfKLyiX/",
  external_id: "CuZsgfKLyiX",
  media: [{ type: "video", original_url: "https://example.com/reel.mp4" }],
};
const pageId = "5b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a2b";
const processing = (method: string) => `workflow.contentProcessing.${method}`;
const ENRICH = "workflow.enrichment.invokeEnrichContentFunction";
const SCHEDULE_ENRICH = "workflow.scheduleEnrichContentInvocation";
const SCHEDULE_INDEX = "workflow.scheduleDirectIndexContentInvocation";
const SKIPPED = processing("markContentProcessingStageSkipped");
const SYNC = "workflow.syncSearchContentUserIds";
const LIFECYCLE = "storage.pageInteractions.getContentEntityLifecycleStatus";
const NO_TAG_RULES =
  "workflow.preparation.completeAutoTaggingSkippedIfNoActiveRules";

const storedPage = {
  "storage.pageInteractions.saveContentEntity": async () => ({
    contentEntityId: pageId,
    isNew: false,
  }),
};
const queuedTranscription = {
  "social.getInstagramPostData": async () => reel,
  "workflow.mediaTranscriptionQueue.ensureMediaTranscriptionProcessingRequests":
    async () => ({
      requestIds: ["media-1", "media-2"],
      createdRequestIds: ["media-1"],
    }),
};
const save = (
  backend: ReturnType<typeof createTestSaveContentBackend>,
  payload: object,
) => saveContentEntity(payload as never, backend.deps);
const settle = () => new Promise((resolve) => setImmediate(resolve));
const skippedStages = (
  backend: ReturnType<typeof createTestSaveContentBackend>,
) => backend.inputsOf(SKIPPED).map(({ stage }) => stage);

describe("the processing after a save", () => {
  test("completes the fetch stage and schedules the enrichment of new content", async () => {
    const backend = createTestSaveContentBackend();

    const saved = await save(backend, { data: page, provider: "x" });

    expect(saved.jobId).toBe(TEST_REQUEST_ID);
    expect(
      backend.inputsOf(processing("markContentProcessingStageCompleted")),
    ).toEqual([
      {
        requestId: TEST_REQUEST_ID,
        stage: "fetch",
        contentEntityId: TEST_STORED_CONTENT_ID,
        contentType: "web",
        resultPatch: {
          entity: {
            contentEntityId: TEST_STORED_CONTENT_ID,
            type: "web",
            isNew: true,
            isUpdate: false,
          },
        },
      },
    ]);
    expect(backend.inputsOf(SCHEDULE_ENRICH)).toEqual([
      expect.objectContaining({
        contentEntityId: TEST_STORED_CONTENT_ID,
        reason: "insert",
        provider: "x",
        deferIndexing: false,
        processingRequestId: TEST_REQUEST_ID,
      }),
    ]);
  });

  test("returns the enriched entity to a caller that waits for it", async () => {
    const backend = createTestSaveContentBackend({
      respond: {
        [ENRICH]: async () => ({ entity: { title: "Enriched", isNew: false } }),
      },
    });

    const { entity } = await save(backend, {
      data: page,
      waitForEnrichment: true,
      waitForIndexing: true,
    });

    expect(entity).toMatchObject({ title: "Enriched", isNew: true });
    expect(
      backend
        .inputsOf(processing("waitForContentProcessingStage"))
        .map(({ stage }) => stage),
    ).toEqual(["enrichment", "indexing"]);
  });

  test("fails when a required enrichment returns nothing", async () => {
    const backend = createTestSaveContentBackend({
      respond: { [ENRICH]: async () => null },
    });

    await expect(
      save(backend, { data: page, waitForEnrichment: true }),
    ).rejects.toThrow("Failed to resolve required enrichment");
  });

  test("fails when the required media is not complete after the enrichment", async () => {
    const image = { type: "image", id: pageId };
    const backend = createTestSaveContentBackend({
      respond: { [ENRICH]: async () => ({ entity: { title: "Photo" } }) },
    });

    await expect(
      save(backend, { data: image, waitForRequiredMediaEnrichment: true }),
    ).rejects.toThrow("Required media enrichment is incomplete");
  });

  test("gives a new reader access to an indexed page and does not index it again", async () => {
    const backend = createTestSaveContentBackend({
      respond: { ...storedPage, [LIFECYCLE]: async () => "indexing-done" },
    });

    await save(backend, { data: page });

    expect(backend.inputsOf(SKIPPED)).toEqual([
      expect.objectContaining({
        stage: "enrichment",
        resultPatch: {
          asyncProcessing: {
            skipped: true,
            reason: "existing-content-entity-indexed",
          },
        },
      }),
      { requestId: TEST_REQUEST_ID, stage: "indexing" },
    ]);
    expect(backend.inputsOf(SYNC)).toEqual([{ contentId: pageId }]);
    expect(backend.inputsOf(SCHEDULE_ENRICH)).toEqual([]);
  });

  test("processes an indexed page again on a retry", async () => {
    const backend = createTestSaveContentBackend({
      respond: {
        ...storedPage,
        [LIFECYCLE]: async () => "indexing-done",
        [processing("createContentProcessingRequest")]: async () => ({
          id: TEST_REQUEST_ID,
          retried: true,
        }),
      },
    });

    await save(backend, { data: page });

    expect(
      backend.inputsOf(processing("patchContentProcessingResult"))[0],
    ).toMatchObject({
      resultPatch: { asyncProcessing: { forced: true, reason: "retry" } },
    });
    expect(backend.inputsOf(SCHEDULE_ENRICH)).toHaveLength(1);
  });

  test("leaves the work to a request that already processes the page", async () => {
    const backend = createTestSaveContentBackend({
      respond: {
        [processing("findActiveContentProcessingRequestForContentEntity")]:
          async () => ({ id: "active-1", current_stage: "indexing" }),
      },
    });

    await save(backend, { data: page });

    expect(backend.inputsOf(SKIPPED)[0].resultPatch.asyncProcessing).toEqual({
      skipped: true,
      reason: "active-processing-request",
      requestId: "active-1",
      currentStage: "indexing",
    });
    expect(backend.inputsOf(SCHEDULE_INDEX)).toEqual([]);
    expect(backend.inputsOf(SYNC)).toHaveLength(1);
  });

  // Regression: nothing dispatched the tagging of this save, so it stayed
  // `running` after all its work was done.
  test("tags a post after the active request added its media", async () => {
    let finishEnrichment = () => {};
    const enriched = new Promise<void>((resolve) => {
      finishEnrichment = resolve;
    });
    const backend = createTestSaveContentBackend({
      respond: {
        "social.getInstagramPostData": async () => reel,
        "storage.autoTagging.getContentEntityRow": () =>
          Effect.succeed({ type: reel.type, metadata: reel }),
        [processing("findActiveContentProcessingRequestForContentEntity")]:
          async () => ({ id: "active-1", current_stage: "enrichment" }),
        [processing("waitForContentProcessingStage")]: () => enriched,
      },
    });

    await save(backend, { data: reel });
    const tagging = () =>
      backend
        .inputsOf("invokeRegisteredFunction")
        .filter((input) => JSON.stringify(input).includes("auto-tag-content"));
    expect(tagging()).toEqual([]);
    expect(
      backend.inputsOf(processing("waitForContentProcessingStage")),
    ).toMatchObject([{ requestId: "active-1", stage: "enrichment" }]);

    finishEnrichment();
    await settle();

    expect(tagging()).toHaveLength(1);
    expect(JSON.stringify(tagging()[0])).toContain(TEST_REQUEST_ID);
  });

  test("indexes stored content that is enriched but not indexed", async () => {
    const post = {
      id: pageId,
      type: "twitter",
      status: "enrichment-done",
      media: [{ type: "image", original_url: "https://example.com/p.png" }],
    };
    const backend = createTestSaveContentBackend({
      respond: {
        ...storedPage,
        "storage.pageInteractions.getContentEntityByExternalId": async () =>
          post,
      },
    });

    await save(backend, {
      data: { type: "twitter", url: "https://x.com/jack/status/20" },
    });

    expect(backend.namesOf(/^social\.get/)).toEqual([]);
    expect(backend.inputsOf(SCHEDULE_INDEX)).toEqual([
      {
        contentEntityId: pageId,
        contentType: "twitter",
        force: true,
        processingRequestId: TEST_REQUEST_ID,
      },
    ]);
    expect(skippedStages(backend)).toEqual(["enrichment"]);
  });

  test("returns after the fetch and processes the save in the background", async () => {
    let finish = () => {};
    const backend = createTestSaveContentBackend({
      respond: {
        ...storedPage,
        [LIFECYCLE]: async () => "indexing-done",
        [SYNC]: () =>
          new Promise<void>((resolve) => {
            finish = resolve;
          }),
      },
    });

    const saved = await save(backend, { data: page, waitForFetch: true });
    await settle();

    expect(saved.entity).toMatchObject({ contentEntityId: pageId });
    expect(skippedStages(backend)).toEqual(["enrichment"]);
    finish();
    await settle();
    expect(skippedStages(backend)).toEqual(["enrichment", "indexing"]);
  });

  test("records a failure of the background processing", async () => {
    const failure = new Error("Search is down");
    let background: Promise<unknown> | undefined;
    const backend = createTestSaveContentBackend({
      respond: {
        ...storedPage,
        [LIFECYCLE]: async () => "indexing-done",
        [SYNC]: async () => {
          throw failure;
        },
        "services.edgeRuntime.getWaitUntil":
          () => (promise: Promise<unknown>) => {
            background = promise;
          },
      },
    });

    await save(backend, { data: page, waitForFetch: true });

    await expect(background).rejects.toBe(failure);
    expect(
      backend.inputsOf(processing("failCurrentContentProcessingStage")),
    ).toEqual([{ requestId: TEST_REQUEST_ID, error: failure }]);
  });

  test.each([
    ["a page", page],
    ["a PDF", pdf],
  ])(
    "tags %s that search missed and fails its indexing stage",
    async (_content, data) => {
      const failure = new Error("Search is down");
      const backend = createTestSaveContentBackend({
        respond: {
          ...storedPage,
          "workflow.preparation.initializePdfContentForSave": async ({
            entity,
          }) => ({
            entity: { ...entity, status: "indexing-done" },
            fingerprint: "fingerprint-1",
            contentEntityId: pageId,
            isNew: false,
            jobId: "job-1",
          }),
          [LIFECYCLE]: async () => "indexing-done",
          [SYNC]: async () => {
            throw failure;
          },
        },
      });

      await expect(save(backend, { data })).rejects.toBe(failure);

      expect(
        backend.inputsOf(processing("markContentProcessingStageFailed")),
      ).toEqual([
        { requestId: TEST_REQUEST_ID, stage: "indexing", error: failure },
      ]);
      expect(skippedStages(backend)).toEqual(["enrichment"]);
      expect(backend.inputsOf("invokeRegisteredFunction")).toEqual([
        expect.arrayContaining(["auto-tag-content"]),
      ]);
    },
  );

  test("does not fail the request of a stage that is still running", async () => {
    const pending = new ContentProcessingPendingError(
      "Still running",
      TEST_REQUEST_ID,
      "enrichment",
      1_000,
    );
    const backend = createTestSaveContentBackend({
      respond: {
        [ENRICH]: async () => {
          throw pending;
        },
      },
    });

    await expect(
      save(backend, { data: page, waitForEnrichment: true }),
    ).rejects.toBe(pending);
    expect(
      backend.inputsOf(processing("failCurrentContentProcessingStage")),
    ).toEqual([]);
  });

  test("skips the processing stages of a PDF, which has its own ingestion", async () => {
    const backend = createTestSaveContentBackend({
      respond: {
        "workflow.preparation.initializePdfContentForSave": async ({
          entity,
        }) => ({
          entity: { ...entity, page_count: 12 },
          fingerprint: "fingerprint-1",
          contentEntityId: pageId,
          isNew: true,
          jobId: "job-1",
        }),
      },
    });

    const { entity } = await save(backend, { data: pdf });

    expect(entity).toMatchObject({ contentEntityId: pageId, page_count: 12 });
    expect(
      backend.inputsOf(
        "workflow.saveBilling.resolveLibrarySaveChargeMicros",
      )[0],
    ).toMatchObject({ contentType: "pdf", pdfPageCount: 12 });
    expect(backend.inputsOf(SKIPPED)).toEqual([
      expect.objectContaining({
        stage: "enrichment",
        resultPatch: {
          pdfIngestion: {
            initialized: true,
            contentEntityId: pageId,
            jobId: "job-1",
            autoTaggingDeferred: true,
          },
        },
      }),
      { requestId: TEST_REQUEST_ID, stage: "indexing" },
    ]);
    expect(backend.inputsOf("invokeRegisteredFunction")).toEqual([]);
  });

  test("tags fetched text at once, unless the user has no rules", async () => {
    const respond = {
      "storage.autoTagging.getContentEntityRow": () =>
        Effect.succeed({
          type: "web",
          metadata: { full_text: "Sourdough is a type of bread" },
        }),
      "workflow.preparation.hasUsableFetchedAutoTaggingContent": async () =>
        true,
    };
    const tagged = createTestSaveContentBackend({ respond });
    const untagged = createTestSaveContentBackend({
      respond: { ...respond, [NO_TAG_RULES]: async () => true },
    });

    await save(tagged, { data: page });
    await save(untagged, { data: page });

    expect(tagged.inputsOf("invokeRegisteredFunction")).toEqual([
      [
        "auto-tag-content",
        {
          content_entity_id: TEST_STORED_CONTENT_ID,
          content_type: "web",
          user_id: TEST_USER_ID,
          processing_request_id: TEST_REQUEST_ID,
        },
        { userId: TEST_USER_ID },
      ],
    ]);
    expect(untagged.inputsOf("invokeRegisteredFunction")).toEqual([]);
  });

  test("returns the requested tags with the saved entity", async () => {
    const tag = { id: "8e3f4051-6273-4d84-8e95-0f1a2b3c4d5e", name: "bread" };
    const backend = createTestSaveContentBackend({
      respond: {
        "workflow.preparation.applyRequestedSaveTagsToContentEntity":
          async () => [tag],
      },
    });

    const saved = await save(backend, { data: page, tags: ["bread"] });

    expect(saved.entity).toMatchObject({ tag_ids: [tag.id] });
    expect(saved).toMatchObject({ tags: [tag] });
  });
});

describe("a save with a video to transcribe", () => {
  test("indexes and tags the post after each transcription ends", async () => {
    let afterEnrichment: () => Promise<void> = async () => {};
    const backend = createTestSaveContentBackend({
      respond: {
        ...queuedTranscription,
        [SCHEDULE_ENRICH]: (input) => {
          afterEnrichment =
            input.afterEnrichment as unknown as () => Promise<void>;
        },
      },
    });

    await save(backend, { data: reel });

    expect(backend.inputsOf(SCHEDULE_ENRICH)[0]).toMatchObject({
      skipMediaTranscription: true,
      deferIndexing: true,
      deferProcessingStageCompletion: true,
    });
    expect(backend.inputsOf(SCHEDULE_INDEX)).toEqual([]);

    await afterEnrichment();

    expect(
      backend.inputsOf("services.mediaTranscriptionRunner.trigger"),
    ).toEqual([
      {
        contentEntityId: TEST_STORED_CONTENT_ID,
        requestIds: ["media-1", "media-2"],
      },
    ]);
    expect(
      backend
        .inputsOf(processing("waitForContentProcessingStage"))
        .map(({ requestId, stage }) => [requestId, stage]),
    ).toEqual([
      ["media-1", "enrichment"],
      ["media-2", "enrichment"],
    ]);
    expect(
      backend.inputsOf(processing("markContentProcessingStageCompleted")).at(-1)
        ?.resultPatch,
    ).toEqual({
      mediaTranscription: {
        requestIds: ["media-1", "media-2"],
        createdRequestIds: ["media-1"],
        completed: true,
      },
    });
    expect(backend.inputsOf(SCHEDULE_INDEX)).toHaveLength(1);
    expect(backend.inputsOf("invokeRegisteredFunction")).toHaveLength(1);
  });

  test("waits for the transcription and returns the stored post", async () => {
    const backend = createTestSaveContentBackend({
      respond: {
        ...queuedTranscription,
        [ENRICH]: async () => ({ entity: { title: "Enriched" } }),
        "storage.pageInteractions.getContentEntitiesByIds": async () => [
          { text: "Stored text", title: "Stored" },
        ],
      },
    });

    const { entity } = await save(backend, {
      data: reel,
      waitForEnrichment: true,
    });

    expect(backend.inputsOf(ENRICH)[0]).toMatchObject({
      waitForEnrichment: true,
      skipMediaTranscription: true,
      deferIndexing: true,
      deferProcessingStageCompletion: true,
    });
    expect(entity).toMatchObject({
      title: "Stored",
      text: "Stored text",
      contentEntityId: TEST_STORED_CONTENT_ID,
    });
    expect(backend.inputsOf(SCHEDULE_INDEX)).toHaveLength(1);
  });

  test("fails the waiting requests when the transcription worker does not start", async () => {
    const failure = new Error("Worker is down");
    const backend = createTestSaveContentBackend({
      respond: {
        ...queuedTranscription,
        "services.mediaTranscriptionRunner.trigger": async () => {
          throw failure;
        },
        "workflow.contentProcessing.loadContentProcessingRequest": async ({
          requestId,
        }) => ({
          overall_status:
            (requestId as unknown) === "media-2" ? "running" : "queued",
        }),
      },
    });

    await expect(
      save(backend, { data: reel, skipEnrichmentScheduling: true }),
    ).rejects.toBe(failure);

    expect(
      backend.inputsOf("services.backendSentry.captureException"),
    ).toHaveLength(1);
    const failedIds = backend
      .inputsOf(processing("failCurrentContentProcessingStage"))
      .map(({ requestId }) => requestId);
    expect(new Set(failedIds)).toEqual(new Set(["media-1", TEST_REQUEST_ID]));
    expect(backend.inputsOf(SCHEDULE_INDEX)).toEqual([]);
  });
});
