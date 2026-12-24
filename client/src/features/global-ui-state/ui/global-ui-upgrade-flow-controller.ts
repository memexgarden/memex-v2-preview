import { Deferred, Effect, Result } from "effect";
import type { UsageEntitlement } from "@app/common/features/entitlements/storage/types";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import { getTotalUsageBalanceMicros } from "@app/common/features/core/utils/billing/usage-balance";
import type { UpgradeFlowResult } from "@/features/entitlements/types";
import type { GlobalUIPartDeps } from "./global-ui-host";

export type EntitlementsRefreshParams = {
  previousEntitlements?: UsageEntitlement | null;
  requireCredits?: boolean;
  requireChange?: boolean;
  timeoutMs?: number;
  intervalMs?: number;
};

export type UpgradeFlowParams = {
  source: string;
  /** False when the caller shows the loading and success states itself. */
  showResultOverlay?: boolean;
};

export class AccountChangedError extends Error {
  constructor() {
    super("The account changed while its credits were loading");
  }
}

type GlobalUIUpgradeFlowControllerDeps = Pick<
  GlobalUIPartDeps,
  | "bgModules"
  | "getState"
  | "hideUpgradeStatusOverlay"
  | "services"
  | "showFullScreenOverlay"
  | "showUpgradeErrorOverlay"
  | "showUpgradeStatusOverlay"
  | "showUpgradeSuccessOverlay"
> & {
  getCurrentEntitlements(): UsageEntitlement | null;
  setUserEntitlementsState(entitlements: UsageEntitlement | null): void;
  hasCreditsRemaining(entitlements: UsageEntitlement | null): boolean;
  didEntitlementsChange(
    previous: UsageEntitlement | null,
    next: UsageEntitlement | null,
  ): boolean;
  isCurrentAccount(userId: string | undefined): boolean;
  refreshFromSourceOfTruthEffect(
    params?: EntitlementsRefreshParams,
  ): Effect.Effect<UsageEntitlement | null, unknown>;
};

/** Buys credits: in the store sheet of the phone app, or on the credits page. */
export class GlobalUIUpgradeFlowController {
  constructor(private readonly deps: GlobalUIUpgradeFlowControllerDeps) {}

  private activeUpgradeFlow: {
    userId: string | undefined;
    result: Deferred.Deferred<UpgradeFlowResult, unknown>;
  } | null = null;
  /** The upgrade that shows the status overlay, so only that one closes it. */
  private statusOverlayOwner: string | null = null;

  requestEffect(
    params: UpgradeFlowParams,
  ): Effect.Effect<UpgradeFlowResult, unknown> {
    return Effect.gen({ self: this }, function* () {
      if (!this.deps.services.upgradeFlow.hasNativePurchases()) {
        this.deps.showFullScreenOverlay("add-credits");
        return {
          requestId: generateUUID(),
          source: params.source,
          status: "opened-pricing" as const,
        };
      }

      const userId = this.deps.getState().user?.id;
      if (this.activeUpgradeFlow && this.activeUpgradeFlow.userId === userId) {
        return yield* Deferred.await(this.activeUpgradeFlow.result);
      }

      const activeFlow = {
        userId,
        result: yield* Deferred.make<UpgradeFlowResult, unknown>(),
      };
      this.activeUpgradeFlow = activeFlow;
      return yield* this.nativeUpgradeEffect(params, userId).pipe(
        Effect.onExit((exit) => {
          if (this.activeUpgradeFlow === activeFlow) {
            this.activeUpgradeFlow = null;
          }
          return Deferred.done(activeFlow.result, exit);
        }),
      );
    });
  }

  // Rule W: the user bought credits, so this work takes no signal and finishes
  // after cleanup. After an account change the store still completes the
  // purchase for its buyer, but nothing here may touch the next account.
  private nativeUpgradeEffect(
    params: UpgradeFlowParams,
    userId: string | undefined,
  ): Effect.Effect<UpgradeFlowResult, unknown> {
    return Effect.gen({ self: this }, function* () {
      const previousEntitlements = this.deps.getCurrentEntitlements();
      const result = yield* Effect.tryPromise({
        try: () =>
          this.deps.services.upgradeFlow.requestUpgradeFlow({
            source: params.source,
            userId,
          }),
        catch: (error) => error,
      });
      if (
        (result.status !== "purchased" && result.status !== "restored") ||
        !this.deps.getState().hasAuthSession ||
        !this.deps.isCurrentAccount(userId)
      ) {
        return result;
      }

      const entitlementsBeforeSync =
        this.deps.getCurrentEntitlements() ?? previousEntitlements;
      const sync = yield* Effect.result(
        this.syncPurchaseEffect({ params, userId, previousEntitlements }),
      );
      const syncError = Result.isFailure(sync) ? sync.failure : null;
      if (syncError != null) {
        this.deps.services.logger.error(
          "Failed to sync mobile purchase directly",
          { error: syncError },
        );
      }
      if (
        !this.deps.isCurrentAccount(userId) ||
        params.showResultOverlay === false ||
        (Result.isSuccess(sync) && sync.success.isComplete)
      ) {
        return result;
      }

      const showRefreshedCredits = this.deps
        .refreshFromSourceOfTruthEffect({
          previousEntitlements: Result.isSuccess(sync)
            ? (sync.success.entitlements ?? previousEntitlements)
            : entitlementsBeforeSync,
          requireChange: true,
          requireCredits: true,
          timeoutMs: 30000,
        })
        .pipe(
          Effect.flatMap((entitlements) =>
            this.showCreditsEffect(entitlements),
          ),
        );

      const waitsForCredits =
        params.source === "action-gate" ||
        params.source === "shared-url-import";
      if (!waitsForCredits) {
        void Effect.runPromise(
          showRefreshedCredits.pipe(
            Effect.catch((error) =>
              Effect.sync(() => {
                if (error instanceof AccountChangedError) return;
                this.deps.services.logger.error(
                  "Failed to refresh entitlements after mobile upgrade",
                  { error: syncError ?? error },
                );
              }),
            ),
          ),
        );
        return result;
      }

      const overlayOwner = generateUUID();
      this.statusOverlayOwner = overlayOwner;
      this.deps.showUpgradeStatusOverlay("syncing");
      return yield* showRefreshedCredits.pipe(
        Effect.as(result),
        Effect.catch((error) =>
          error instanceof AccountChangedError
            ? Effect.sync(() => {
                if (this.statusOverlayOwner === overlayOwner) {
                  this.deps.hideUpgradeStatusOverlay();
                }
                return result;
              })
            : this.showRefreshFailureEffect({ result, error, syncError }),
        ),
      );
    });
  }

  /** Applies the synced credits. Complete when they show the purchase. */
  private syncPurchaseEffect({
    params,
    userId,
    previousEntitlements,
  }: {
    params: UpgradeFlowParams;
    userId: string | undefined;
    previousEntitlements: UsageEntitlement | null;
  }): Effect.Effect<
    { isComplete: boolean; entitlements: UsageEntitlement | null },
    unknown
  > {
    return Effect.gen({ self: this }, function* () {
      const { outcome, entitlement } = yield* Effect.tryPromise({
        try: () => this.deps.bgModules.entitlements.syncMobilePurchase(),
        catch: (error) => error,
      });
      if (!this.deps.isCurrentAccount(userId)) {
        return { isComplete: false, entitlements: null };
      }
      // Transitional outcomes can contain stale snapshots while
      // backend transfer/webhook propagation is still in flight.
      const isTrusted = outcome === "up_to_date" || outcome === "transferred";
      if (isTrusted && entitlement) {
        this.deps.setUserEntitlementsState(entitlement);
        yield* Effect.tryPromise({
          try: () =>
            this.deps.bgModules.auth.setCurrentUserEntitlements(entitlement),
          catch: (error) => error,
        });
      }

      const entitlements =
        (isTrusted ? entitlement : null) ?? this.deps.getCurrentEntitlements();
      const isComplete =
        isTrusted &&
        this.deps.isCurrentAccount(userId) &&
        this.deps.didEntitlementsChange(previousEntitlements, entitlements) &&
        this.deps.hasCreditsRemaining(entitlements);
      if (isComplete && params.showResultOverlay !== false) {
        yield* this.showCreditsEffect(entitlements);
      }
      return { isComplete, entitlements };
    });
  }

  private showCreditsEffect(
    entitlements: UsageEntitlement | null,
  ): Effect.Effect<void, unknown> {
    return Effect.tryPromise({
      try: () => {
        this.statusOverlayOwner = null;
        return this.deps.showUpgradeSuccessOverlay(
          getTotalUsageBalanceMicros(entitlements),
        );
      },
      catch: (error) => error,
    });
  }

  private showRefreshFailureEffect({
    result,
    error,
    syncError,
  }: {
    result: UpgradeFlowResult;
    error: unknown;
    syncError: unknown;
  }): Effect.Effect<UpgradeFlowResult, unknown> {
    const refreshMessage =
      error instanceof Error ? error.message : "Failed to refresh entitlements";
    const syncMessage =
      syncError instanceof Error ? syncError.message : syncError;
    const message =
      syncMessage == null
        ? refreshMessage
        : `${String(syncMessage)}. ${refreshMessage}`;
    return Effect.tryPromise({
      try: () => {
        this.statusOverlayOwner = null;
        return this.deps.showUpgradeErrorOverlay(message);
      },
      catch: (overlayError) => overlayError,
    }).pipe(Effect.as({ ...result, status: "error" as const, error: message }));
  }
}
