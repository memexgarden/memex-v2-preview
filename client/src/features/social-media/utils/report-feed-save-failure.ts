import { Effect } from "effect";
import type { ContentScriptServicesDeps } from "@/features/core/live/services/content-script/types";

type FeedSaveDeps = Pick<
  ContentScriptServicesDeps,
  "bgModules" | "getServices"
>;
type UpgradeFlow = ReturnType<FeedSaveDeps["getServices"]>["upgradeFlow"];

const OUT_OF_CREDITS_ERROR_CODES: unknown[] = [
  "INSUFFICIENT_CREDITS",
  "SAVE_CONTENT_INSUFFICIENT_CREDITS",
];

/**
 * Opens the pricing page for a save that needs more credits. Reports every
 * other failure, and a request for the pricing page that rejects.
 */
export function reportFeedSaveFailureEffect({
  error,
  context,
  upgrade,
  deps,
}: {
  error: unknown;
  context: string;
  upgrade: Pick<
    Parameters<UpgradeFlow["requestUpgradeFlow"]>[0],
    "source" | "windowObject"
  >;
  deps: FeedSaveDeps;
}): Effect.Effect<void> {
  const reportEffect = (failure: unknown) =>
    Effect.sync(() =>
      deps.bgModules.errorHandling.events.emitDetached({
        type: "captureError",
        error: failure,
        options: { context, errorClass: "red" },
      }),
    );
  const errorCode =
    error instanceof Error && "errorCode" in error
      ? error.errorCode
      : undefined;
  if (!OUT_OF_CREDITS_ERROR_CODES.includes(errorCode)) {
    return reportEffect(error);
  }
  return Effect.tryPromise({
    try: () =>
      deps.getServices().upgradeFlow.requestUpgradeFlow({
        ...upgrade,
        pricingHeaderTitle: "You're out of credits",
      }),
    catch: (upgradeError) => upgradeError,
  }).pipe(Effect.asVoid, Effect.catch(reportEffect));
}
