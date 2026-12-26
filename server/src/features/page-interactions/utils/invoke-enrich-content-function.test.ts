import { expect, test } from "vitest";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import {
  createTestSaveContentBackend,
  TEST_REQUEST_ID,
} from "../logic/test-save-content-backend";
import { invokeEnrichContentFunction } from "./invoke-enrich-content-function";

const enrich = async (taggingStatus: string, isDeferred = false) => {
  const backend = createTestSaveContentBackend({
    respond: {
      "workflow.enrichment.invokeEnrichContentFunction": async () => ({
        success: true,
      }),
      "workflow.contentProcessing.loadContentProcessingRequest": async () => ({
        auto_tagging_status: taggingStatus,
      }),
    },
  });
  await runBoundaryEffect(
    invokeEnrichContentFunction({
      deps: backend.deps,
      contentEntityId: "5b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a2b",
      contentType: "youtube",
      reason: "insert",
      processingRequestId: TEST_REQUEST_ID,
      deferProcessingStageCompletion: isDeferred,
    }),
  );
  await backend.backgroundWork();
  return backend.inputsOf("invokeRegisteredFunction").map((input) => input[0]);
};

// Regression: such a save stayed `running` after all its work was done.
test("an enrichment that did not start the tagging starts it at its end", async () => {
  await expect(enrich("pending")).resolves.toEqual(["auto-tag-content"]);
});

test("tagging that started is not started again", async () => {
  await expect(enrich("running")).resolves.toEqual([]);
});

test("a deferred stage waits for the media transcription", async () => {
  await expect(enrich("pending", true)).resolves.toEqual([]);
});
