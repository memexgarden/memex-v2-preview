import { describe, expect, test } from "vitest";
import { mapSharedContentIdDeterministic } from "@app/common/features/core/utils/content/content-id-policy";
import { SaveInsufficientCreditsError } from "@app/common/features/entitlements/types";
import { ContentProcessingPendingError } from "../../content-processing/types";
import {
  saveContentEntity,
  saveContentEntityFunction,
} from "./save-content-entity-logic";
import {
  createTestSaveContentBackend,
  TEST_REQUEST_ID,
  TEST_USER_ID,
} from "./test-save-content-backend";
import { useSaveContentDatabase } from "./test-save-content-database";

const content = useSaveContentDatabase();
const page = { type: "web", url: "https://en.wikipedia.org/wiki/Sourdough" };
const book = {
  type: "book",
  external_id: "isbn:9780142437247",
  isbn_13: ["9780142437247"],
};
const CREATE = "workflow.contentProcessing.createContentProcessingRequest";
const LOAD = "workflow.contentProcessing.loadContentProcessingRequest";
const RESTART =
  "workflow.contentProcessing.restartFailedContentProcessingRequestById";
const RESOLVE = "workflow.resolveUnsavedReferencesForSave";
const RECORD = "workflow.failureInbox.recordAsyncIngestionFailure";
const CLEAR = "workflow.failureInbox.clearAsyncIngestionFailure";
const request = (
  backend: ReturnType<typeof createTestSaveContentBackend>,
  payload: object,
) => saveContentEntityFunction(payload as never, backend.deps);

describe("a save request", () => {
  test("returns a ready YouTube video of the library without a new request", async () => {
    const id = await mapSharedContentIdDeterministic({
      type: "youtube",
      externalId: "dQw4w9WgXcQ",
    });
    const video = {
      media: [
        { type: "video", transcript: { en: [{ text: "Hello", start: 0 }] } },
      ],
    };
    const respond = {
      "youtube.getYoutubeMetadataAndTranscriptForSave": async () => ({
        ...video,
        type: "youtube",
        external_id: "dQw4w9WgXcQ",
        title: "Never Gonna Give You Up",
      }),
    };
    const data = {
      type: "youtube",
      url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    };
    const backend = content.createBackend({ respond });
    await content.addContent({
      id,
      type: "youtube",
      externalId: "dQw4w9WgXcQ",
      metadata: await backend.deps.storage.contentBodies.offloadMetadataBodies(
        id,
        video,
      ),
      inLibrary: true,
    });

    const saved = await saveContentEntity({ data } as never, backend.deps);

    expect(saved).toMatchObject({ isNew: false, entity: { id } });
    expect(backend.namesOf(/^workflow/)).toEqual([]);
    const files = await content.readFiles();
    expect(files.map(({ text }) => JSON.parse(text))).toEqual([
      video.media[0].transcript,
    ]);

    await saveContentEntity({ data, tags: ["music"] } as never, backend.deps);
    expect(backend.inputsOf(CREATE)).toHaveLength(1);
  });

  test("clears the earlier failure of the content after a save", async () => {
    const backend = content.createBackend();

    await request(backend, { data: book });
    const [stored] = await content.readContent();

    expect(backend.inputsOf(CLEAR)).toEqual([
      expect.objectContaining({
        entityId: stored.id,
        userId: content.userId,
      }),
    ]);
  });

  test.each([
    [new SaveInsufficientCreditsError(), "SAVE_CONTENT_INSUFFICIENT_CREDITS"],
    [new Error("Provider is down"), "save-content-entity-failed"],
  ])("records a failed save for the user: %s", async (failure, failureCode) => {
    const backend = createTestSaveContentBackend({
      respond: {
        [RESOLVE]: async () => {
          throw failure;
        },
      },
    });

    await expect(request(backend, { data: book })).rejects.toBe(failure);

    expect(backend.inputsOf(RECORD)).toEqual([
      expect.objectContaining({
        entityId: book.external_id,
        userId: TEST_USER_ID,
        failureCode,
        failureMessage: failure.message,
      }),
    ]);
  });

  test("does not record a save that is still in progress as failed", async () => {
    const pending = new ContentProcessingPendingError("Busy", "id", "fetch", 1);
    const backend = createTestSaveContentBackend({
      respond: {
        [RESOLVE]: async () => {
          throw pending;
        },
      },
    });

    await expect(request(backend, { data: book })).rejects.toBe(pending);
    expect(backend.inputsOf(RECORD)).toEqual([]);
  });

  test("lets only a backend service skip the billing", async () => {
    const payload = { data: book, skipBilling: true };
    const user = content.createBackend();
    const service = content.createBackend({ isServiceRequest: true });

    await request(user, payload);
    await request(service, payload);

    expect(user.inputsOf(CREATE)[0].payload.skipBilling).toBeUndefined();
    expect(service.inputsOf(CREATE)[0].payload.skipBilling).toBe(true);
  });

  test("refuses a request without a user", async () => {
    const backend = createTestSaveContentBackend({ userId: null });

    await expect(request(backend, { data: page })).rejects.toThrow(
      "Authentication required",
    );
    expect(backend.calls).toEqual([]);
  });

  test("fails the processing request when a save names references inside its data", async () => {
    const backend = createTestSaveContentBackend();

    await expect(
      request(backend, { data: { ...book, unsavedReferences: [] } }),
    ).rejects.toThrow("must be provided at the top level");
    expect(
      backend.inputsOf(
        "workflow.contentProcessing.failCurrentContentProcessingStage",
      ),
    ).toEqual([expect.objectContaining({ requestId: TEST_REQUEST_ID })]);
  });
});

describe("a repeated save request", () => {
  const stored = {
    id: "request-1",
    user_id: TEST_USER_ID,
    original_payload: { data: page },
  };
  const retry = {
    action: "retryFailedSaveContentProcessingRequest",
    processingRequestId: "request-1",
  };

  test("retries a failed request in place", async () => {
    const ownStored = { ...stored, user_id: content.userId };
    const backend = content.createBackend({
      respond: {
        [LOAD]: async () => ownStored,
        [RESTART]: async () => undefined,
      },
    });

    const saved = await request(backend, retry);

    expect(saved).toMatchObject({ jobId: "request-1" });
    expect(backend.inputsOf(RESTART)).toEqual([
      { request: ownStored, userId: content.userId },
    ]);
    expect(backend.inputsOf(CREATE)).toEqual([]);
  });

  test("does not retry the request of another user", async () => {
    const backend = createTestSaveContentBackend({
      respond: { [LOAD]: async () => ({ ...stored, user_id: "other" }) },
    });

    await expect(request(backend, retry)).rejects.toThrow(
      "Failed save request is no longer retryable",
    );
    expect(backend.namesOf(/^storage/)).toEqual([]);
  });
});
