import { Effect } from "effect";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import { withRpcSignal } from "@/features/web-extension-rpc/utils/with-rpc-signal";
import { normalizeErrorMessage } from "./auto-tagging-manager-helpers";
import type { AutoTaggingManagerState } from "./auto-tagging-manager-state";

type BgModules = ExtUIContextType["bgModules"];

interface BackfillDeps<
  Method extends
    "enqueueAutoTaggingBackfill" | "getAutoTaggingBackfillEstimate",
> {
  bgModules: Pick<BgModules, "errorHandling"> & {
    pageInteractions: Pick<BgModules["pageInteractions"], Method>;
  };
}

/**
 * Counts the library items a full library backfill scans. The draft rule
 * is not estimated: the backfill decides per item what it tags.
 */
export function countFullLibraryScanItems(
  deps: BackfillDeps<"getAutoTaggingBackfillEstimate">,
  params: {
    signal: AbortSignal;
    applyPatch: (
      patch: Partial<
        Pick<
          AutoTaggingManagerState,
          "errorMessage" | "fullLibraryScanCount" | "fullLibraryScanCountState"
        >
      >,
    ) => void;
  },
): Effect.Effect<void, unknown> {
  const { signal, applyPatch } = params;
  return Effect.gen(function* () {
    const eligibleCount = yield* Effect.tryPromise({
      try: (readSignal) =>
        withRpcSignal(deps.bgModules.pageInteractions, readSignal)
          .getAutoTaggingBackfillEstimate({ target: { type: "library" } })
          .then((estimate) => estimate.eligibleCount),
      catch: (error) => error,
    });
    if (signal.aborted) return;
    applyPatch({
      fullLibraryScanCount: eligibleCount,
      fullLibraryScanCountState: "ready",
    });
  }).pipe(
    Effect.tapError((error) =>
      Effect.sync(() => {
        if (signal.aborted) return;
        deps.bgModules.errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: {
            context: "Auto-tagging full library scan count failed",
            errorClass: "red",
          },
        });
        applyPatch({
          fullLibraryScanCountState: "error",
          errorMessage: `Could not count the library items: ${normalizeErrorMessage(error)}`,
        });
      }),
    ),
  );
}

/**
 * Applies a saved rule to the full library.
 *
 * Rule W: the user asked for the rule and its backfill in one step. When
 * cleanup starts after the rule is saved, the backfill still starts and a
 * failure is still reported, so the effect is uninterruptible and passes no signal.
 */
export function enqueueFullLibraryBackfill(
  deps: BackfillDeps<"enqueueAutoTaggingBackfill">,
  params: {
    ruleId: string;
    /** The account that saved the rule. */
    expectedUserId: string | undefined;
    applyPatch: (
      patch: Partial<
        Pick<
          AutoTaggingManagerState,
          | "errorMessage"
          | "isAiBackfillConfirmOpen"
          | "isBackfillQueueOpen"
          | "isModelSelectOpen"
        >
      >,
    ) => void;
  },
): Effect.Effect<void, unknown> {
  const { ruleId, expectedUserId, applyPatch } = params;
  return Effect.uninterruptible(
    Effect.gen(function* () {
      yield* Effect.tryPromise({
        try: () =>
          deps.bgModules.pageInteractions.enqueueAutoTaggingBackfill({
            rule_id: ruleId,
            target: { type: "library" },
            expectedUserId,
          }),
        catch: (error) => error,
      });
      applyPatch({
        isAiBackfillConfirmOpen: false,
        isModelSelectOpen: false,
        isBackfillQueueOpen: true,
      });
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          deps.bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: {
              context: "Auto-tagging full library backfill failed",
              errorClass: "red",
            },
          });
          applyPatch({
            isAiBackfillConfirmOpen: false,
            isModelSelectOpen: false,
            errorMessage: `Saved the rule, but could not apply it to your library: ${normalizeErrorMessage(error)}`,
          });
        }),
      ),
    ),
  );
}
