import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { UsageEntitlement } from "@app/common/features/entitlements/storage/types";
import type { CompleteOnboardingOutput } from "@app/common/features/onboarding/handlers/types";
import type { OnboardingPathDoc } from "@app/common/features/onboarding/types";
import { normalizeOnboardingPath } from "@app/common/features/core/utils/onboarding/onboarding-path";
import type { BackendLogicProps } from "~/features/core/handlers/types";
import type { UsersAccountLogic } from "~/features/users/types";

type OnboardingLogicDeps = BackendLogicProps & {
  users: Pick<UsersAccountLogic, "getUserEffect" | "changeOnboardingPath">;
};

const withPricingStep = (stored: unknown, now: string): OnboardingPathDoc => {
  const path = normalizeOnboardingPath(stored);
  path.progress.pricing ??= now;
  return path;
};

export class OnboardingLogic extends Logic<
  OnboardingLogicDeps,
  Record<never, never>
> {
  constructor(deps: OnboardingLogicDeps) {
    super({ deps, initialState: {} });
  }

  complete(userId: string): Effect.Effect<CompleteOnboardingOutput, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { users } = this.deps;
      const user = yield* users.getUserEffect(userId);
      // Entitlements are not written back here: saves debit credits
      // concurrently, and a stale copy would restore spent balance.
      const entitlements = user?.entitlements as UsageEntitlement | undefined;
      const now = new Date().toISOString();
      const previous =
        user?.onboardingPath && entitlements
          ? yield* users.changeOnboardingPath(userId, (stored) =>
              withPricingStep(stored, now),
            )
          : null;
      if (!previous || !entitlements)
        return yield* Effect.fail(
          new Error("Onboarding state is not available for this user"),
        );
      return {
        path: withPricingStep(previous, now),
        entitlements,
        bonusUsageBalanceMicros: 0,
        usageBalanceMicrosGranted: 0,
        alreadyGranted:
          normalizeOnboardingPath(previous).progress.pricing != null ||
          (previous as { status?: unknown }).status === "completed",
      };
    });
  }
}
