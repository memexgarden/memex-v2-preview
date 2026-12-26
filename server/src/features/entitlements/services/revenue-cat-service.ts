import { combineSignals } from "@app/common/features/core/utils/combine-signals";
import { Effect } from "effect";
import { attempt, attemptSync } from "../../core/utils/attempt";
import type {
  RevenueCatCustomerState,
  RevenueCatServiceInterface,
} from "./types";

// The limit that the Stripe requests of this feature use.
const REQUEST_TIMEOUT_MS = 15_000;

interface RevenueCatCustomerInfoResponse {
  subscriber?: {
    original_app_user_id?: string | null;
    entitlements?: Record<
      string,
      {
        expires_date?: string | null;
        store?: string | null;
      }
    > | null;
    subscriptions?: Record<
      string,
      {
        expires_date?: string | null;
        store?: string | null;
      }
    > | null;
    non_subscriptions?: Record<
      string,
      Array<{
        purchase_date?: string | null;
        store?: string | null;
      }>
    > | null;
  };
}

export class RevenueCatService implements RevenueCatServiceInterface {
  constructor(private readonly deps: { apiKey: string }) {}

  private get headers() {
    return {
      Accept: "application/json",
      Authorization: `Bearer ${this.deps.apiKey}`,
    };
  }

  private isActivePurchase(expiresDate?: string | null): boolean {
    if (!expiresDate) {
      return true;
    }

    const expiresAt = new Date(expiresDate).getTime();
    return Number.isFinite(expiresAt) && expiresAt > Date.now();
  }

  private isAppStoreStore(store?: string | null): boolean {
    if (!store) {
      return true;
    }

    return store.toLowerCase().includes("app_store");
  }

  private isMobileStore(store?: string | null): boolean {
    if (!store) {
      return true;
    }

    const normalizedStore = store.toLowerCase();
    return (
      normalizedStore.includes("app_store") ||
      normalizedStore.includes("play_store") ||
      normalizedStore.includes("playstore")
    );
  }

  private hasActiveAppStoreEntitlement(
    payload: RevenueCatCustomerInfoResponse["subscriber"],
  ): boolean {
    const entitlementEntries = Object.values(payload?.entitlements ?? {});
    if (
      entitlementEntries.some(
        (entry) =>
          this.isActivePurchase(entry?.expires_date) &&
          this.isAppStoreStore(entry?.store),
      )
    ) {
      return true;
    }

    const subscriptionEntries = Object.values(payload?.subscriptions ?? {});
    return subscriptionEntries.some(
      (entry) =>
        this.isActivePurchase(entry?.expires_date) &&
        this.isAppStoreStore(entry?.store),
    );
  }

  private getActiveMobileProductIds(
    payload: RevenueCatCustomerInfoResponse["subscriber"],
  ): string[] {
    const activeSubscriptionProductIds = Object.entries(
      payload?.subscriptions ?? {},
    ).flatMap(([productId, entry]) =>
      this.isActivePurchase(entry?.expires_date) &&
      this.isMobileStore(entry?.store)
        ? [productId]
        : [],
    );

    const activeNonSubscriptionProductIds = Object.entries(
      payload?.non_subscriptions ?? {},
    ).flatMap(([productId, purchases]) =>
      Array.isArray(purchases) &&
      purchases.some((purchase) => this.isMobileStore(purchase?.store))
        ? [productId]
        : [],
    );

    return Array.from(
      new Set([
        ...activeSubscriptionProductIds,
        ...activeNonSubscriptionProductIds,
      ]),
    );
  }

  getCustomerState(
    appUserId: string,
  ): Effect.Effect<RevenueCatCustomerState, unknown> {
    return Effect.gen({ self: this }, function* () {
      const response = yield* attempt((signal) =>
        fetch(
          `https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(appUserId)}`,
          {
            method: "GET",
            headers: this.headers,
            signal: combineSignals(
              signal,
              AbortSignal.timeout(REQUEST_TIMEOUT_MS),
            ),
          },
        ),
      );
      if (!response.ok) {
        return yield* Effect.fail(
          new Error(
            `RevenueCat subscriber lookup failed: ${response.status} ${response.statusText}`,
          ),
        );
      }

      const payload = (yield* attempt(() =>
        response.json(),
      )) as RevenueCatCustomerInfoResponse;
      return yield* attemptSync(() => {
        const { subscriber } = payload;
        const activeMobileProductIds =
          this.getActiveMobileProductIds(subscriber);
        const hasActiveAppStoreEntitlement =
          this.hasActiveAppStoreEntitlement(subscriber);
        return {
          originalAppUserId:
            typeof subscriber?.original_app_user_id === "string" &&
            subscriber.original_app_user_id.length > 0
              ? subscriber.original_app_user_id
              : null,
          hasActiveAppStoreEntitlement,
          hasActiveMobileEntitlement:
            activeMobileProductIds.length > 0 || hasActiveAppStoreEntitlement,
          activeMobileProductIds,
        };
      });
    });
  }
}
