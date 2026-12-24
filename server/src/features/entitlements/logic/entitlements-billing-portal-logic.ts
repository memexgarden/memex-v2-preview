import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import { normalizeMemexPublicOrigin } from "@app/common/features/core/utils/public-endpoints";
import type { BackendLogicProps } from "../../core/handlers/types";
import type { UsersAccountLogic } from "../../users/types";

type BillingPortalDeps = BackendLogicProps<never, "stripe"> & {
  users: Pick<UsersAccountLogic, "getUserEffect">;
  webAppOrigin: string;
};

export class EntitlementsBillingPortalLogic extends Logic<
  BillingPortalDeps,
  Record<string, never>
> {
  constructor(deps: BillingPortalDeps) {
    super({ deps, initialState: {} });
  }

  createBillingPortalSession(
    userId: string | null,
  ): Effect.Effect<{ portalUrl: string }, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { users, services, webAppOrigin } = this.deps;
      if (!userId) {
        return yield* Effect.fail(new Error("User must be authenticated"));
      }

      const user = yield* users.getUserEffect(userId);
      const subscriptionId = user?.entitlements?.lemonsqueezyId?.trim();
      if (!subscriptionId) {
        return yield* Effect.fail(new Error("No Stripe subscription found"));
      }

      const returnUrl = yield* Effect.try({
        try: () => normalizeMemexPublicOrigin(webAppOrigin),
        catch: (error) => error,
      });
      return yield* services.stripe.createBillingPortalSession({
        subscriptionId,
        returnUrl,
      });
    });
  }
}
