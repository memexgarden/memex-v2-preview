import { Effect } from "effect";
import type { UsageEntitlement } from "@app/common/features/entitlements/storage/types";
import { Logic } from "@app/common/features/core/logic/logic";
import type { BackendLogicProps } from "../../core/handlers/types";

export type V1SubscriberGrantResult =
  | { status: "not_eligible" | "already_entitled" | "already_granted" }
  | { status: "granted"; expiresAt: number };

function hasActivePaidPlan(
  entitlements: UsageEntitlement | null | undefined,
): boolean {
  return (
    entitlements?.status === "active" &&
    typeof entitlements.currentPlanId === "string" &&
    entitlements.currentPlanId.trim().length > 0
  );
}

type V1SubscriberGrantLogicDeps = BackendLogicProps<"entitlements", "stripe">;

export class V1SubscriberGrantLogic extends Logic<
  V1SubscriberGrantLogicDeps,
  Record<string, never>
> {
  constructor(deps: V1SubscriberGrantLogicDeps) {
    super({ deps, initialState: {} });
  }

  grantIfEligible(params: {
    userId: string;
    email: string;
    entitlements: UsageEntitlement | null | undefined;
    now: number;
    eligibilityConfirmed?: boolean;
  }): Effect.Effect<V1SubscriberGrantResult, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { stripe } = this.deps.services;
      if (hasActivePaidPlan(params.entitlements)) {
        return { status: "already_entitled" };
      }

      if (params.eligibilityConfirmed !== true) {
        if (stripe.isConfigured?.() === false) {
          return { status: "not_eligible" };
        }
        const hasStripeCustomer = yield* Effect.tryPromise({
          try: () => stripe.hasCustomerWithEmail(params.email),
          catch: (error) => error,
        });
        if (!hasStripeCustomer) {
          return { status: "not_eligible" };
        }
      }

      const grant =
        yield* this.deps.storage.entitlements.grantV1CustomerFreeYear({
          userId: params.userId,
          now: params.now,
        });
      if (!grant.applied) {
        return { status: "already_granted" };
      }

      return { status: "granted", expiresAt: grant.expiresAt };
    });
  }
}
