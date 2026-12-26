import { Effect } from "effect";
import {
  APP_STORE_CREDIT_PACKS,
  getBillingPlanIncludedUsageBalanceMicros,
  resolveBillingPlanCatalogEntry,
} from "@app/common/features/core/utils/billing/billing-plan-catalog";
import { Logic } from "@app/common/features/core/logic/logic";
import type { BackendLogicProps } from "../../core/handlers/types";
import type { UsersAccountLogic } from "../../users/types";
import type { RevenueCatWebhookEvent } from "../types";

const USER_ID_PATTERN = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

type EntitlementsRevenueCatWebhookLogicDeps = BackendLogicProps<
  "entitlements",
  never
> & {
  users: Pick<UsersAccountLogic, "getUserEffect">;
  allowSandboxPurchases: boolean;
};

export class EntitlementsRevenueCatWebhookLogic extends Logic<
  EntitlementsRevenueCatWebhookLogicDeps,
  Record<string, never>
> {
  constructor(deps: EntitlementsRevenueCatWebhookLogicDeps) {
    super({ deps, initialState: {} });
  }

  /** One accepted delivery. It runs to its end, so RevenueCat learns its result. */
  process(event: RevenueCatWebhookEvent): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      if (
        event.type !== "NON_RENEWING_PURCHASE" ||
        event.store !== "APP_STORE"
      ) {
        return;
      }

      if (
        event.environment !== "PRODUCTION" &&
        !(this.deps.allowSandboxPurchases && event.environment === "SANDBOX")
      ) {
        return;
      }

      const productId = event.product_id?.trim() ?? "";
      if (!Object.hasOwn(APP_STORE_CREDIT_PACKS, productId)) {
        return;
      }
      const { planId } =
        APP_STORE_CREDIT_PACKS[
          productId as keyof typeof APP_STORE_CREDIT_PACKS
        ];
      const pack = resolveBillingPlanCatalogEntry(planId);
      const transactionId = event.transaction_id?.trim();
      if (!pack || !transactionId) {
        return yield* Effect.fail(
          new Error(`Invalid RevenueCat credit pack purchase for ${productId}`),
        );
      }

      const userIds = new Set([
        event.app_user_id,
        event.original_app_user_id,
        ...(event.aliases ?? []),
      ]);
      for (const candidate of userIds) {
        if (typeof candidate !== "string" || !USER_ID_PATTERN.test(candidate))
          continue;

        const user = yield* this.deps.users.getUserEffect(candidate);
        if (!user?.id) continue;

        yield* this.deps.storage.entitlements.applyBillingWebhookEntitlements({
          provider: "revenuecat",
          eventKey: `app-store:${event.environment}:${transactionId}`,
          eventType: event.type,
          resourceId: transactionId,
          userId: user.id,
          productId,
          usageBalancePaygMicrosDelta:
            getBillingPlanIncludedUsageBalanceMicros(pack),
          currentPlanId: pack.id,
          status: "active",
          updatedAtMs: Date.now(),
        });
        return;
      }

      return yield* Effect.fail(
        new Error(
          `Unable to resolve account for RevenueCat credit pack purchase ${transactionId}`,
        ),
      );
    }).pipe(Effect.uninterruptible);
  }
}
