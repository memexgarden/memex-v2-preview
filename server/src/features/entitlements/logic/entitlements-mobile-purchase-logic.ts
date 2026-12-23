import { Effect } from "effect";
import type { UsageEntitlement } from "@app/common/features/entitlements/storage/types";
import type {
  RestoreIOSPurchaseOutput,
  SyncMobilePurchaseOutput,
} from "@app/common/features/entitlements/types";
import { Logic } from "@app/common/features/core/logic/logic";
import type { BackendLogicProps } from "../../core/handlers/types";
import type { UsersAccountLogic } from "../../users/types";

const POLL_TIMEOUT_MS = 3000;
const POLL_INTERVAL_MS = 250;

function createEmptyEntitlement(): UsageEntitlement {
  return {
    createdAt: 0,
    updatedAt: 0,
    status: "pristine",
    usageBalancePaygMicros: 0,
    usageBalanceSubscriptionMicros: 0,
  };
}

function hasLocalSubscription(entitlement: UsageEntitlement | null): boolean {
  if (!entitlement) {
    return false;
  }

  return (
    entitlement.status === "active" ||
    (entitlement.usageBalanceSubscriptionMicros ?? 0) > 0
  );
}

type EntitlementsMobilePurchaseLogicDeps = BackendLogicProps<
  never,
  "revenueCat"
> & {
  users: Pick<
    UsersAccountLogic,
    "getEntitlement" | "patchEntitlementAtomically"
  >;
};

export class EntitlementsMobilePurchaseLogic extends Logic<
  EntitlementsMobilePurchaseLogicDeps,
  Record<string, never>
> {
  constructor(deps: EntitlementsMobilePurchaseLogicDeps) {
    super({ deps, initialState: {} });
  }

  private readEntitlement(
    userId: string,
  ): Effect.Effect<UsageEntitlement | null, unknown> {
    return Effect.tryPromise({
      try: () => this.deps.users.getEntitlement(userId),
      catch: (error) => error,
    });
  }

  /** The stored entitlement of the account and the purchase that RevenueCat knows. */
  private readPurchase(userId: string) {
    return Effect.gen({ self: this }, function* () {
      const initialEntitlement =
        (yield* this.readEntitlement(userId)) ?? createEmptyEntitlement();
      const customerState = yield* Effect.tryPromise({
        try: () => this.deps.services.revenueCat.getCustomerState(userId),
        catch: (error) => error,
      });
      return { initialEntitlement, customerState };
    });
  }

  private activateEntitlement(userId: string): Effect.Effect<void, unknown> {
    return Effect.tryPromise({
      try: () =>
        this.deps.users.patchEntitlementAtomically({
          userId,
          status: "active",
          updatedAt: Date.now(),
        }),
      catch: (error) => error,
    }).pipe(Effect.uninterruptible, Effect.asVoid);
  }

  private waitForTransferredEntitlement(
    userId: string,
    initialEntitlement: UsageEntitlement | null,
  ): Effect.Effect<UsageEntitlement | null, unknown> {
    return Effect.gen({ self: this }, function* () {
      const startedAt = Date.now();

      while (Date.now() - startedAt < POLL_TIMEOUT_MS) {
        const latestEntitlement = yield* this.readEntitlement(userId);
        const didSubscriptionChange =
          (latestEntitlement?.usageBalanceSubscriptionMicros ?? 0) !==
            (initialEntitlement?.usageBalanceSubscriptionMicros ?? 0) ||
          latestEntitlement?.status !== initialEntitlement?.status;

        if (didSubscriptionChange && hasLocalSubscription(latestEntitlement)) {
          return latestEntitlement;
        }

        yield* Effect.sleep(POLL_INTERVAL_MS);
      }

      return null;
    });
  }

  restoreIOSPurchase(
    userId: string | null,
  ): Effect.Effect<RestoreIOSPurchaseOutput, unknown> {
    return Effect.gen({ self: this }, function* () {
      if (!userId) {
        return yield* Effect.fail(new Error("User must be authenticated"));
      }

      const { initialEntitlement, customerState } =
        yield* this.readPurchase(userId);

      if (!customerState.hasActiveAppStoreEntitlement) {
        return { outcome: "no_purchase" };
      }

      const currentUserOwnsPurchase =
        customerState.originalAppUserId == null ||
        customerState.originalAppUserId === userId;

      if (currentUserOwnsPurchase) {
        if (initialEntitlement.status !== "active") {
          yield* this.activateEntitlement(userId);
        }
        return { outcome: "up_to_date" };
      }

      if (hasLocalSubscription(initialEntitlement)) {
        return { outcome: "transferred" };
      }

      const transferredEntitlement = yield* this.waitForTransferredEntitlement(
        userId,
        initialEntitlement,
      );
      return hasLocalSubscription(transferredEntitlement)
        ? { outcome: "transferred" }
        : { outcome: "transfer_pending" };
    });
  }

  syncMobilePurchase(
    userId: string | null,
  ): Effect.Effect<SyncMobilePurchaseOutput, unknown> {
    return Effect.gen({ self: this }, function* () {
      if (!userId) {
        return yield* Effect.fail(new Error("User must be authenticated"));
      }

      const { initialEntitlement, customerState } =
        yield* this.readPurchase(userId);

      if (!customerState.hasActiveMobileEntitlement) {
        return {
          outcome: "no_purchase",
          entitlement: initialEntitlement,
        };
      }

      const currentUserOwnsPurchase =
        customerState.originalAppUserId == null ||
        customerState.originalAppUserId === userId;

      if (currentUserOwnsPurchase) {
        if (initialEntitlement.status !== "active") {
          yield* this.activateEntitlement(userId);
        }
        return {
          outcome: "up_to_date",
          entitlement: { ...initialEntitlement, status: "active" },
        };
      }

      if (hasLocalSubscription(initialEntitlement)) {
        return {
          outcome: "transferred",
          entitlement: initialEntitlement,
        };
      }

      const transferredEntitlement = yield* this.waitForTransferredEntitlement(
        userId,
        initialEntitlement,
      );
      return hasLocalSubscription(transferredEntitlement)
        ? { outcome: "transferred", entitlement: transferredEntitlement }
        : { outcome: "transfer_pending", entitlement: initialEntitlement };
    });
  }
}
