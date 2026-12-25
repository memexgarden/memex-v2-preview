import { Effect } from "effect";
import { describe, expect, test } from "vitest";
import {
  mapPublicWebContentIdDeterministic,
  mapSharedContentIdDeterministic,
} from "@app/common/features/core/utils/content/content-id-policy";
import { getContentIdForUrl } from "@app/common/features/core/utils/content/content-entity-utils";
import { ContentProcessingPendingError } from "../../content-processing/types";
import { saveContentEntity } from "./save-content-entity-logic";
import {
  createTestSaveContentBackend,
  PAGE_HTML,
  TEST_REQUEST_ID,
} from "./test-save-content-backend";
import { useSaveContentDatabase, X_POST } from "./test-save-content-database";

const content = useSaveContentDatabase();
const page = { type: "web", url: "https://en.wikipedia.org/wiki/Sourdough" };
const pdf = { type: "pdf", url: "https://arxiv.org/pdf/2406.00693v2" };
const reel = {
  type: "instagram",
  url: "https://www.instagram.com/reel/CuZsgfKLyiX/",
  external_id: "CuZsgfKLyiX",
  media: [{ type: "video", original_url: "https://example.com/reel.mp4" }],
};
const pageKey = getContentIdForUrl(page.url);
const pageId = await mapPublicWebContentIdDeterministic({
  externalId: pageKey,
});
const reelId = await mapSharedContentIdDeterministic({
  type: "instagram",
  externalId: reel.external_id,
});
const processing = (method: string) => `workflow.contentProcessing.${method}`;
const ENRICH = "workflow.enrichment.invokeEnrichContentFunction";
const SCHEDULE_ENRICH = "workflow.scheduleEnrichContentInvocation";
const SCHEDULE_INDEX = "workflow.scheduleDirectIndexContentInvocation";
const SKIPPED = processing("markContentProcessingStageSkipped");
const SYNC = "workflow.syncSearchContentUserIds";

const addIndexedPage = () =>
  content.addContent({
    id: pageId,
    type: "web",
    externalId: pageKey,
    status: "indexing-done",
    metadata: { url: page.url, public_web_scope: "shared-public-web" },
  });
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
    const backend = content.createBackend();

    const saved = await save(backend, { data: page, provider: "x" });

    expect(saved.jobId).toBe(TEST_REQUEST_ID);
    expect(await content.readFiles()).toEqual([
      { path: expect.stringContaining(`${pageId}/html/`), text: PAGE_HTML },
    ]);
    expect(
      backend.inputsOf(processing("markContentProcessingStageCompleted")),
    ).toEqual([
      {
        requestId: TEST_REQUEST_ID,
        stage: "fetch",
        contentEntityId: pageId,
        contentType: "web",
        resultPatch: {
          entity: {
            contentEntityId: pageId,
            type: "web",
            isNew: true,
            isUpdate: false,
          },
        },
      },
    ]);
    expect(backend.inputsOf(SCHEDULE_ENRICH)).toEqual([
      expect.objectContaining({
        contentEntityId: pageId,
        reason: "insert",
        provider: "x",
        deferIndexing: false,
        processingRequestId: TEST_REQUEST_ID,
      }),
    ]);
  });

  test("returns the enriched entity to a caller that waits for it", async () => {
    const backend = content.createBackend({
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
    const backend = content.createBackend({
      respond: { [ENRICH]: async () => null },
    });

    await expect(
      save(backend, { data: page, waitForEnrichment: true }),
    ).rejects.toThrow("Failed to resolve required enrichment");
  });

  test("fails when the required media is not complete after the enrichment", async () => {
    const photo = { type: "image", url: `${page.url}/bread.jpg` };
    const data = { ...page, media: [photo] };
    const backend = content.createBackend({
      respond: { [ENRICH]: async () => ({ entity: data }) },
    });

    await expect(
      save(backend, { data, waitForRequiredMediaEnrichment: true }),
    ).rejects.toThrow("Required media enrichment is incomplete");
  });

  test("gives a new reader access to an indexed page and does not index it again", async () => {
    const backend = content.createBackend();
    await addIndexedPage();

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
      expect.objectContaining({ stage: "auto_tagging" }),
    ]);
    expect(backend.inputsOf(SYNC)).toEqual([{ contentId: pageId }]);
    expect(backend.inputsOf(SCHEDULE_ENRICH)).toEqual([]);
    expect(await content.readLibrary()).toMatchObject([{ content_id: pageId }]);
  });

  test("processes an indexed page again on a retry", async () => {
    const backend = content.createBackend({
      respond: {
        [processing("createContentProcessingRequest")]: async () => ({
          id: TEST_REQUEST_ID,
          retried: true,
        }),
      },
    });

    await addIndexedPage();
    await save(backend, { data: page });

    expect(
      backend.inputsOf(processing("patchContentProcessingResult"))[0],
    ).toMatchObject({
      resultPatch: { asyncProcessing: { forced: true, reason: "retry" } },
    });
    expect(backend.inputsOf(SCHEDULE_ENRICH)).toHaveLength(1);
  });

  test("leaves the work to a request that already processes the page", async () => {
    const backend = content.createBackend({
      respond: {
        [processing("findActiveContentProcessingRequestForContentEntity")]:
          async () => ({ id: "active-1", current_stage: "indexing" }),
      },
    });

    await save(backend, { data: page });

    expect(backend.inputsOf(SKIPPED)).toContainEqual(
      expect.objectContaining({
        stage: "enrichment",
        resultPatch: {
          asyncProcessing: {
            skipped: true,
            reason: "active-processing-request",
            requestId: "active-1",
            currentStage: "indexing",
          },
        },
      }),
    );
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
    const backend = content.createBackend({
      respond: {
        "social.getInstagramPostData": async () => reel,
        [processing("findActiveContentProcessingRequestForContentEntity")]:
          async () => ({ id: "active-1", current_stage: "enrichment" }),
        [processing("waitForContentProcessingStage")]: () => enriched,
      },
    });

    await content.addTagRule();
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
    await backend.backgroundWork();

    expect(tagging()).toHaveLength(1);
    expect(JSON.stringify(tagging()[0])).toContain(TEST_REQUEST_ID);
  });

  test("indexes stored content that is enriched but not indexed", async () => {
    const postId = await content.addContent({
      type: "twitter",
      externalId: X_POST.external_id,
      status: "enrichment-done",
      metadata: {
        media: [{ type: "image", original_url: "https://example.com/p.png" }],
      },
    });
    const backend = content.createBackend();

    await save(backend, { data: { type: "twitter", url: X_POST.url } });

    expect(backend.namesOf(/^social\.get/)).toEqual([]);
    expect(backend.inputsOf(SCHEDULE_INDEX)).toEqual([
      {
        contentEntityId: postId,
        contentType: "twitter",
        force: true,
        processingRequestId: TEST_REQUEST_ID,
      },
    ]);
    expect(skippedStages(backend)).toEqual(["enrichment", "auto_tagging"]);
  });

  test("returns after the fetch and processes the save in the background", async () => {
    let finish = () => {};
    const backend = content.createBackend({
      respond: {
        [SYNC]: () =>
          new Promise<void>((resolve) => {
            finish = resolve;
          }),
      },
    });

    await addIndexedPage();
    const saved = await save(backend, { data: page, waitForFetch: true });
    await settle();

    expect(saved.entity).toMatchObject({ contentEntityId: pageId });
    expect(skippedStages(backend)).toEqual(["enrichment"]);
    finish();
    await settle();
    expect(skippedStages(backend)).toEqual([
      "enrichment",
      "indexing",
      "auto_tagging",
    ]);
  });

  test("records a failure of the background processing", async () => {
    const failure = new Error("Search is down");
    let background: Promise<unknown> | undefined;
    const backend = content.createBackend({
      respond: {
        [SYNC]: async () => {
          throw failure;
        },
        "services.edgeRuntime.getWaitUntil":
          () => (promise: Promise<unknown>) => {
            background = promise;
          },
      },
    });

    await addIndexedPage();
    await save(backend, { data: page, waitForFetch: true });

    await expect(background).rejects.toBe(failure);
    expect(
      backend.inputsOf(processing("failCurrentContentProcessingStage")),
    ).toEqual([{ requestId: TEST_REQUEST_ID, error: failure }]);
  });

  test("does not fail the request of a stage that is still running", async () => {
    const pending = new ContentProcessingPendingError(
      "Still running",
      TEST_REQUEST_ID,
      "enrichment",
      1_000,
    );
    const backend = content.createBackend({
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
    await backend.backgroundWork();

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
    const tagged = content.createBackend();
    const untagged = content.createBackend({
      userId: await content.createUser(),
    });
    await content.addTagRule();

    await save(tagged, { data: page });
    await save(untagged, { data: page });
    await tagged.backgroundWork();
    await untagged.backgroundWork();

    expect(tagged.inputsOf("invokeRegisteredFunction")).toEqual([
      [
        "auto-tag-content",
        {
          content_entity_id: pageId,
          content_type: "web",
          user_id: content.userId,
          processing_request_id: TEST_REQUEST_ID,
        },
        { userId: content.userId },
      ],
    ]);
    expect(untagged.inputsOf("invokeRegisteredFunction")).toEqual([]);
  });

  test("returns the requested tags with the saved entity", async () => {
    const backend = content.createBackend();

    const saved = await save(backend, { data: page, tags: ["bread"] });

    const [tag] = await content.query<{ id: string; name: string }>(
      `select tag.id, tag.name from public.user_tags tag
         join public.user_content_entity_tags link on link.tag_id = tag.id
        where tag.user_id = $1`,
      [content.userId],
    );
    expect(tag.name).toBe("bread");
    expect(saved.entity).toMatchObject({ tag_ids: [tag.id] });
    expect(saved).toMatchObject({ tags: [tag] });
  });
});

describe("a save with a video to transcribe", () => {
  test("indexes and tags the post after each transcription ends", async () => {
    let afterEnrichment: () => Promise<void> = async () => {};
    const backend = content.createBackend({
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
    await backend.backgroundWork();

    expect(
      backend.inputsOf("services.mediaTranscriptionRunner.trigger"),
    ).toEqual([
      {
        contentEntityId: reelId,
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

  test("waits for the transcription and then returns the post as it is stored", async () => {
    const backend = content.createBackend({
      respond: {
        ...queuedTranscription,
        "social.getInstagramPostData": async () => ({
          ...reel,
          title: "Baking bread",
        }),
        // The answer of the enrichment has no result of the transcription.
        [ENRICH]: async () => ({ entity: { title: "Answer" } }),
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
    const [stored] = await content.readContent();
    expect(stored).toMatchObject({
      id: reelId,
      metadata: { title: "Baking bread" },
    });
    expect(entity).toMatchObject({
      title: stored.metadata.title,
      contentEntityId: reelId,
    });
    expect(backend.inputsOf(SCHEDULE_INDEX)).toHaveLength(1);
  });

  test("fails the waiting requests when the transcription worker does not start", async () => {
    const failure = new Error("Worker is down");
    const backend = content.createBackend({
      respond: {
        ...queuedTranscription,
        "services.mediaTranscriptionRunner.trigger": () => Effect.fail(failure),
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
