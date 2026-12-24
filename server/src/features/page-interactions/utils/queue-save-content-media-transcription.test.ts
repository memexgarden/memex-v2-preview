import { expect, test } from "vitest";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import {
  createTestSaveContentBackend,
  TEST_REQUEST_ID,
} from "../logic/test-save-content-backend";
import { queueSaveContentMediaTranscription } from "./queue-save-content-media-transcription";
import type { SavedContentEntity } from "./save-content-entity-shared";

const CONTENT_ID = "5b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a2b";
const WAIT = "workflow.contentProcessing.waitForContentProcessingStage";
const FAIL = "workflow.contentProcessing.failCurrentContentProcessingStage";

test("a failed transcription ends the other waits and fails the save", async () => {
  const waits: Array<AbortSignal | undefined> = [];
  const backend = createTestSaveContentBackend({
    respond: {
      "workflow.mediaTranscriptionQueue.ensureMediaTranscriptionProcessingRequests":
        async () => ({
          requestIds: ["first", "second"],
          createdRequestIds: ["first", "second"],
        }),
      "services.mediaTranscriptionRunner.trigger": async () => undefined,
      [WAIT]: (input: { requestId: string; signal?: AbortSignal }) => {
        waits.push(input.signal);
        return input.requestId === "first"
          ? Promise.reject(new Error("No speech"))
          : new Promise(() => undefined);
      },
      [FAIL]: async () => undefined,
    } as never,
  });
  const transcription = await runBoundaryEffect(
    queueSaveContentMediaTranscription({
      entity: {
        type: "twitter",
        media: [
          {
            type: "video",
            original_url: "https://video.twimg.com/a.mp4",
            duration: 3_600,
          },
          {
            type: "video",
            original_url: "https://video.twimg.com/b.mp4",
            duration: 3_600,
          },
        ],
      } as unknown as SavedContentEntity,
      contentType: "twitter",
      contentEntityId: CONTENT_ID,
      processingRequestId: TEST_REQUEST_ID,
      reason: "insert",
      skipBilling: undefined,
      authUserId: "user",
      deps: backend.deps,
    }),
  );
  expect(transcription.requestIds).toEqual(["first", "second"]);

  await expect(
    runBoundaryEffect(transcription.completeParentEnrichment()),
  ).rejects.toThrow("No speech");

  expect(waits).toHaveLength(2);
  expect(waits[1]?.aborted).toBe(true);
  expect(backend.inputsOf(FAIL)).toMatchObject([
    { requestId: TEST_REQUEST_ID, error: new Error("No speech") },
  ]);
});
