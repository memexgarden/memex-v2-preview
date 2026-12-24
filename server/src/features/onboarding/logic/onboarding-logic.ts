import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { UsageEntitlement } from "@app/common/features/entitlements/storage/types";
import type { CompleteOnboardingOutput } from "@app/common/features/onboarding/handlers/types";
import type { OnboardingPathDoc } from "@app/common/features/onboarding/types";
import { normalizeOnboardingPath } from "@app/common/features/core/utils/onboarding/onboarding-path";
import type { BackendLogicProps } from "~/features/core/handlers/types";
import type { UsersAccountLogic } from "~/features/users/types";

type OnboardingLogicDeps = BackendLogicProps & {
  users: Pick<UsersAccountLogic, "getUserEffect" | "updateUser">;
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
      if (!user?.onboardingPath || !user.entitlements)
        return yield* Effect.fail(
          new Error("Onboarding state is not available for this user"),
        );
      const path = normalizeOnboardingPath(
        user.onboardingPath as OnboardingPathDoc,
      );
      const entitlements = user.entitlements as UsageEntitlement;
      const alreadyGranted =
        path.progress.pricing != null ||
        (user.onboardingPath as { status?: unknown }).status === "completed";
      const now = new Date().toISOString();
      if (!path.progress.pricing) path.progress.pricing = now;
      // Entitlements are not written back here: saves debit credits
      // concurrently, and a stale copy would restore spent balance.
      yield* Effect.tryPromise({
        try: () => users.updateUser(userId, { onboardingPath: path }),
        catch: (error) => error,
      }).pipe(Effect.uninterruptible);
      return {
        path,
        entitlements,
        bonusUsageBalanceMicros: 0,
        usageBalanceMicrosGranted: 0,
        alreadyGranted,
      };
    });
  }
}
