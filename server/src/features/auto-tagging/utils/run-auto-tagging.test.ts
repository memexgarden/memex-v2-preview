import { Effect, Fiber } from "effect";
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

describe("tagging that a worker does", () => {
  function tagPage(applyAutoTagging: () => Effect.Effect<never, unknown>) {
    const captureException = vi.fn();
    const markCompleted = vi.fn(async () => undefined);
    const markFailed = vi.fn(async () => undefined);
    const work = runAutoTaggingForContentEntity({
      userId: "user",
      contentEntityId: "page",
      contentType: "web",
      processingRequestId: "request",
      stageAlreadyRunning: true,
      deps: {
        storage: {
          autoTagging: {
            listReadableContentEntityIds: () => Effect.succeed(["page"]),
            getContentEntityRow: () =>
              Effect.succeed({ id: "page", type: "web", metadata: {} }),
          },
        },
        services: { backendSentry: { captureException } },
        autoTaggingWorkflow: {
          createLogic: async () => ({ applyAutoTagging }),
        },
        contentProcessingWorkflow: {
          markContentProcessingStageCompleted: markCompleted,
          markContentProcessingStageFailed: markFailed,
          recordAiConnectionUnavailable: async () => undefined,
        },
      } as never,
    });
    return { work, captureException, markCompleted, markFailed };
  }

  test("fails the stage when a rule throws", async () => {
    const { work, captureException, markFailed } = tagPage(() =>
      Effect.sync(() => {
        throw new Error("The stored rule is not valid");
      }),
    );

    const result = await withExpectedConsoleCalls({
      expectations: [
        {
          method: "warn",
          messageIncludes:
            "Auto-tagging failed without blocking save processing",
        },
      ],
      run: () => Effect.runPromise(work),
    });

    expect(result).toEqual({
      appliedTagIds: [],
      errorMessage: "The stored rule is not valid",
    });
    expect(captureException).toHaveBeenCalledOnce();
    expect(markFailed).toHaveBeenCalledOnce();
  });

  test("leaves the stage open for recovery when the worker stops", async () => {
    const started = Promise.withResolvers<void>();
    const { work, captureException, markCompleted, markFailed } = tagPage(() =>
      Effect.sync(() => started.resolve()).pipe(Effect.andThen(Effect.never)),
    );

    const running = Effect.runFork(work);
    await started.promise;
    await Effect.runPromise(Fiber.interrupt(running));

    expect(markCompleted).not.toHaveBeenCalled();
    expect(markFailed).not.toHaveBeenCalled();
    expect(captureException).not.toHaveBeenCalled();
  });
});
