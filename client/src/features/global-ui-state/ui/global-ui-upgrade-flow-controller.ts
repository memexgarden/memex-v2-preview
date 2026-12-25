import { Deferred, Effect, Fiber, Result } from "effect";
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
  /** Aborts when the view that asked closes. The purchase itself goes on. */
  signal?: AbortSignal;
};

/** One request to the phone app for its store sheet. */
type NativePurchase = {
  params: UpgradeFlowParams;
  userId: string | undefined;
  hasAnswer: boolean;
  /** A later request took its place before the app answered. */
  replacedBy: NativePurchase | null;
  result: Deferred.Deferred<UpgradeFlowResult, unknown>;
  fiber: Fiber.Fiber<UpgradeFlowResult, unknown> | null;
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

  private activePurchase: NativePurchase | null = null;
  /** Replaced purchases that the app can still answer, oldest first. */
  private replacedPurchases: NativePurchase[] = [];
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
      const current = this.activePurchase;
      // The user paid already. A new request would open the store again.
      if (current?.hasAnswer && current.userId === userId) {
        return yield* Deferred.await(current.result);
      }

      const purchase: NativePurchase = {
        params,
        userId,
        hasAnswer: false,
        replacedBy: null,
        result: yield* Deferred.make<UpgradeFlowResult, unknown>(),
        fiber: null,
      };
      this.activePurchase = purchase;
      if (current && !current.hasAnswer) {
        yield* this.replaceEffect(current, purchase);
      }
      // The purchase does not belong to the view that asked for it.
      purchase.fiber = yield* this.nativeUpgradeEffect(purchase).pipe(
        Effect.onExit((exit) => {
          if (this.activePurchase === purchase) this.activePurchase = null;
          return Deferred.done(purchase.result, exit);
        }),
        Effect.forkDetach({ startImmediately: true }),
      );
      return yield* Deferred.await(purchase.result);
    });
  }

  /**
   * The app may never answer, so a new request does not wait for an earlier
   * one. The app opens one store sheet for both, so callers of the same
   * account get the result of the new request.
   */
  private replaceEffect(
    earlier: NativePurchase,
    purchase: NativePurchase,
  ): Effect.Effect<void> {
    return Effect.suspend(() => {
      earlier.replacedBy = purchase;
      this.replacedPurchases.push(earlier);
      return Deferred.completeWith(
        earlier.result,
        earlier.userId === purchase.userId
          ? Deferred.await(purchase.result)
          : Effect.succeed({
              requestId: generateUUID(),
              source: earlier.params.source,
              status: "cancelled" as const,
            }),
      );
    });
  }

  /**
   * The app shows one store sheet at a time, so after this answer no answer
   * to an earlier request follows.
   */
  private acceptAnswerEffect(purchase: NativePurchase): Effect.Effect<void> {
    return Effect.suspend(() => {
      purchase.hasAnswer = true;
      const index = this.replacedPurchases.indexOf(purchase);
      const settled = this.replacedPurchases.splice(
        0,
        index < 0 ? this.replacedPurchases.length : index + 1,
      );
      return Effect.forEach(
        settled,
        ({ fiber }) =>
          fiber && fiber !== purchase.fiber
            ? Fiber.interrupt(fiber)
            : Effect.void,
        { discard: true },
      );
    });
  }

  private showsOverlay({ params, replacedBy }: NativePurchase): boolean {
    return params.showResultOverlay !== false && !replacedBy;
  }

  /** No open view and no later request takes care of the result. */
  private isLeftBehind({ params, replacedBy }: NativePurchase): boolean {
    return replacedBy !== null || params.signal?.aborted === true;
  }

  /**
   * The view that asked reports a failure while it is open. A later request of
   * the same account reports for both. After a request of another account, no
   * caller waits for this one.
   */
  private reportFailure(purchase: NativePurchase, message?: string): void {
    const { params, replacedBy, userId } = purchase;
    const isReportedByCaller = replacedBy
      ? replacedBy.userId === userId
      : params.showResultOverlay === false && !params.signal?.aborted;
    if (isReportedByCaller) return;
    this.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error: new Error(message ?? "The purchase did not complete"),
      options: { context: "native-purchase", errorClass: "red" },
    });
  }

  // Rule W: the user bought credits, so this work finishes after the view and
  // the page state close. After an account change the store still completes the
  // purchase for its buyer, but nothing here may touch the next account.
  private nativeUpgradeEffect(
    purchase: NativePurchase,
  ): Effect.Effect<UpgradeFlowResult, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { params, userId } = purchase;
      const previousEntitlements = this.deps.getCurrentEntitlements();
      const result = yield* Effect.tryPromise({
        try: (signal) =>
          this.deps.services.upgradeFlow.requestUpgradeFlow({
            source: params.source,
            userId,
            signal,
          }),
        catch: (error) => error,
      });
      yield* this.acceptAnswerEffect(purchase);
      if (result.status === "error") {
        this.reportFailure(purchase, result.error);
      }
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
        this.syncPurchaseEffect(purchase, previousEntitlements),
      );
      const syncError = Result.isFailure(sync) ? sync.failure : null;
      if (syncError != null) {
        this.deps.services.logger.error(
          "Failed to sync mobile purchase directly",
          { error: syncError },
        );
      }
      const isLeftBehind = this.isLeftBehind(purchase);
      if (
        !this.deps.isCurrentAccount(userId) ||
        (params.showResultOverlay === false && !isLeftBehind) ||
        (Result.isSuccess(sync) && sync.success.isComplete)
      ) {
        return result;
      }

      const refreshCredits = this.deps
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
            this.showsOverlay(purchase)
              ? this.showCreditsEffect(entitlements)
              : Effect.void,
          ),
        );

      const waitsForCredits =
        !isLeftBehind &&
        (params.source === "action-gate" ||
          params.source === "shared-url-import");
      if (!waitsForCredits) {
        yield* refreshCredits.pipe(
          Effect.catch((error) =>
            Effect.sync(() => {
              if (error instanceof AccountChangedError) return;
              this.deps.services.logger.error(
                "Failed to refresh entitlements after mobile upgrade",
                { error: syncError ?? error },
              );
            }),
          ),
          Effect.forkDetach({ startImmediately: true }),
        );
        return result;
      }

      const overlayOwner = generateUUID();
      this.statusOverlayOwner = overlayOwner;
      this.deps.showUpgradeStatusOverlay("syncing");
      return yield* refreshCredits.pipe(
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
  private syncPurchaseEffect(
    purchase: NativePurchase,
    previousEntitlements: UsageEntitlement | null,
  ): Effect.Effect<
    { isComplete: boolean; entitlements: UsageEntitlement | null },
    unknown
  > {
    return Effect.gen({ self: this }, function* () {
      const { outcome, entitlement } = yield* Effect.tryPromise({
        try: () => this.deps.bgModules.entitlements.syncMobilePurchase(),
        catch: (error) => error,
      });
      if (!this.deps.isCurrentAccount(purchase.userId)) {
        return { isComplete: false, entitlements: null };
      }
      // Transitional outcomes can contain stale snapshots while
      // backend transfer/webhook propagation is still in flight.
      const isTrusted = outcome === "up_to_date" || outcome === "transferred";
      const { userId } = purchase;
      if (isTrusted && entitlement && userId) {
        this.deps.setUserEntitlementsState(entitlement);
        yield* Effect.tryPromise({
          try: () =>
            this.deps.bgModules.auth.setCurrentUserEntitlements(
              userId,
              entitlement,
            ),
          catch: (error) => error,
        });
      }

      const entitlements =
        (isTrusted ? entitlement : null) ?? this.deps.getCurrentEntitlements();
      const isComplete =
        isTrusted &&
        this.deps.isCurrentAccount(purchase.userId) &&
        this.deps.didEntitlementsChange(previousEntitlements, entitlements) &&
        this.deps.hasCreditsRemaining(entitlements);
      if (isComplete && this.showsOverlay(purchase)) {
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
