import { Effect } from "effect";
import { isLandingDemoPricingHandoffSearch } from "@/features/demo-mode/utils/config";
import type { WebAppInnerLogicInputs } from "./web-app-inner-logic";

type Auth = WebAppInnerLogicInputs["auth"];
type CapturedErrorOptions = {
  context: string;
  errorClass: "red" | "yellow";
};

const tryStep = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

/** Finishes a step that the server accepted and reports its failure, also after the page closes. */
function finishAndReport<A>(
  step: Effect.Effect<A, unknown>,
  {
    errorHandling,
    options,
  }: {
    errorHandling: WebAppInnerLogicInputs["bgModules"]["errorHandling"];
    options: CapturedErrorOptions;
  },
): Effect.Effect<A, unknown> {
  return Effect.uninterruptible(
    step.pipe(
      Effect.tapError((error) =>
        Effect.sync(() =>
          errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options,
          }),
        ),
      ),
    ),
  );
}

/** Completes the onboarding of a landing demo visitor, then opens the plans. */
export function openPricingEffect({
  search,
  getSignal,
  isCurrentPage,
  globalLogic,
  bgModules,
}: Pick<WebAppInnerLogicInputs, "search" | "globalLogic" | "bgModules"> & {
  getSignal: () => AbortSignal;
  isCurrentPage: () => boolean;
}): Effect.Effect<void, unknown> {
  return finishAndReport(
    Effect.gen(function* () {
      if (isLandingDemoPricingHandoffSearch(search)) {
        const result = yield* tryStep(() =>
          bgModules.onboarding.completeCurrentOnboarding(),
        );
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
      yield* tryStep(() =>
        globalLogic.requestUpgradeFlow({ source: "pricing-link" }),
      );
    }),
    {
      errorHandling: bgModules.errorHandling,
      options: { context: "open pricing from URL", errorClass: "red" },
    },
  );
}

/** Takes the stored notice. The read deletes it, so it runs to its end. */
export function takeTwitterClaimNoticeEffect({
  auth,
  errorHandling,
  onNotice,
}: {
  auth: Auth;
  errorHandling: WebAppInnerLogicInputs["bgModules"]["errorHandling"];
  onNotice: (
    notice: Awaited<ReturnType<Auth["consumeTwitterClaimDashboardNotice"]>>,
  ) => void;
}): Effect.Effect<void, unknown> {
  return finishAndReport(
    tryStep(() => auth.consumeTwitterClaimDashboardNotice()).pipe(
      Effect.flatMap((notice) =>
        Effect.try({ try: () => onNotice(notice), catch: (error) => error }),
      ),
    ),
    {
      errorHandling,
      options: {
        context: "web-app:twitter-claim-dashboard-notice",
        errorClass: "yellow",
      },
    },
  );
}
