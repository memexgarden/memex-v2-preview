import { Effect } from "effect";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import { isLandingDemoPricingHandoffSearch } from "@/features/demo-mode/utils/config";

/** The server accepts the completed onboarding, so the work and its failure report also finish after the page closes. */
export function openPricingLinkEffect({
  search,
  getSignal,
  isCurrentPage,
  globalLogic,
  bgModules,
}: {
  search: string;
  getSignal: () => AbortSignal;
  isCurrentPage: () => boolean;
  globalLogic: Pick<
    OptionsContextType["globalLogic"],
    "applyPricingOnboardingCompletion" | "requestUpgradeFlow"
  >;
  bgModules: Pick<
    OptionsContextType["bgModules"],
    "onboarding" | "errorHandling"
  >;
}): Effect.Effect<void, unknown> {
  return Effect.uninterruptible(
    Effect.gen(function* () {
      if (isLandingDemoPricingHandoffSearch(search)) {
        const result = yield* Effect.tryPromise({
          try: () => bgModules.onboarding.completeCurrentOnboarding(),
          catch: (error) => error,
        });
        if (getSignal().aborted) return;
        if (!result) {
          return yield* Effect.fail(
            new Error("Onboarding completion could not be resolved"),
          );
        }
        yield* Effect.try({
          try: () => globalLogic.applyPricingOnboardingCompletion(result),
          catch: (error) => error,
        });
      }
      if (!isCurrentPage()) return;
      yield* Effect.tryPromise({
        try: () => globalLogic.requestUpgradeFlow({ source: "pricing-link" }),
        catch: (error) => error,
      });
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() =>
          bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: { context: "open pricing from URL", errorClass: "red" },
          }),
        ),
      ),
    ),
  );
}
