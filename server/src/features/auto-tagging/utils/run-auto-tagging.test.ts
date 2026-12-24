import { Effect } from "effect";
import { describe, expect, test, vi } from "vitest";
import { withExpectedConsoleCalls } from "@app/common/features/core/utils/expected-console";
import { runAutoTaggingForContentEntity } from "./run-auto-tagging";

/** A reel whose video has no transcript yet. */
const reel = {
  id: "reel",
  type: "instagram",
  metadata: {
    media: [{ type: "video", original_url: "https://example.com/reel.mp4" }],
  },
};

function tagReel(enrichmentStatus: string) {
  const markSkipped = vi.fn(async () => undefined);
  const markFailed = vi.fn(async () => undefined);
  const result = Effect.runPromise(
    runAutoTaggingForContentEntity({
      userId: "user",
      contentEntityId: reel.id,
      contentType: reel.type,
      processingRequestId: "request",
      deps: {
        storage: {
          autoTagging: {
            listReadableContentEntityIds: () => Effect.succeed([reel.id]),
            getContentEntityRow: () => Effect.succeed(reel),
          },
          contentProcessing: {
            loadRequest: async () => ({ enrichment_status: enrichmentStatus }),
          },
        },
        services: { backendSentry: { captureException: vi.fn() } },
        contentProcessingWorkflow: {
          markContentProcessingStageSkipped: markSkipped,
          markContentProcessingStageFailed: markFailed,
          recordAiConnectionUnavailable: async () => undefined,
        },
      } as never,
    }),
  );
  return { result, markSkipped, markFailed };
}

describe("tagging of content whose media is missing", () => {
  test.each(["pending", "running"])(
    "waits while the enrichment is %s",
    async (status) => {
      const { result, markSkipped, markFailed } = tagReel(status);

      await expect(result).resolves.toEqual({
        appliedTagIds: [],
        skippedReason: "awaiting-required-enrichment",
      });
      expect(markSkipped).not.toHaveBeenCalled();
      expect(markFailed).not.toHaveBeenCalled();
    },
  );

  // Regression: these saves stayed `running`, because nothing dispatches the
  // tagging again once the enrichment has ended.
  test.each(["completed", "skipped"])(
    "closes the stage when the enrichment is %s",
    async (status) => {
      const { result, markSkipped } = tagReel(status);

      await expect(result).resolves.toMatchObject({
        skippedReason: "required-media-unavailable",
      });
      expect(markSkipped).toHaveBeenCalledWith(
        expect.objectContaining({
          requestId: "request",
          stage: "auto_tagging",
        }),
      );
    },
  );

  test("fails the stage when the enrichment failed", async () => {
    const { result, markFailed } = await withExpectedConsoleCalls({
      expectations: [
        {
          method: "warn",
          messageIncludes:
            "Auto-tagging failed without blocking save processing",
        },
      ],
      run: async () => {
        const tagging = tagReel("failed");
        await tagging.result;
        return tagging;
      },
    });

    await expect(result).resolves.toMatchObject({
      errorMessage: "Auto-tagging requires completed media enrichment",
    });
    expect(markFailed).toHaveBeenCalledOnce();
  });
});
