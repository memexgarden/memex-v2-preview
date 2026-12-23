import { Deferred, Effect, Result } from "effect";
import type { UserDoc } from "@app/common/features/users/types";
import type { UsageEntitlement } from "@app/common/features/entitlements/storage/types";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import type { UpgradeFlowResult } from "@/features/entitlements/types";
import { areCacheValuesEqual } from "./cache-equality";
import {
  getTotalUsageBalanceMicros as getEntitlementTotalUsageBalanceMicros,
  hasSufficientUsageBalanceMicros,
} from "@app/common/features/core/utils/billing/usage-balance";
import { CLIENT_ACTION_MIN_START_USAGE_MICROS } from "@app/common/features/usage-pricing/types";
import type { EnsureCreditsResult } from "./global-ui-logic-types";
import type { GlobalUIPartDeps } from "./global-ui-host";

type GlobalUIEntitlementsControllerDeps = Pick<
  GlobalUIPartDeps,
  | "bgModules"
  | "getSignal"
  | "getState"
  | "hideFullScreenOverlay"
  | "hideUpgradeStatusOverlay"
  | "services"
  | "setSharedState"
  | "showFullScreenOverlay"
  | "showUpgradeErrorOverlay"
  | "showUpgradeStatusOverlay"
  | "showUpgradeSuccessOverlay"
>;

type EntitlementsRefreshParams = {
  previousEntitlements?: UsageEntitlement | null;
  requireCredits?: boolean;
  requireChange?: boolean;
  timeoutMs?: number;
  intervalMs?: number;
};

type UpgradeFlowParams = {
  source: string;
  /** False when the caller shows the loading and success states itself. */
  showResultOverlay?: boolean;
};

class AccountChangedError extends Error {
  constructor() {
    super("The account changed while its credits were loading");
  }
}

/**
 * Keeps the usage entitlements of the signed-in user: the credit checks, the
 * entitlement refresh from the source of truth and the upgrade flow.
 */
export class GlobalUIEntitlementsController {
  constructor(private readonly deps: GlobalUIEntitlementsControllerDeps) {}

  private get state() {
    return this.deps.getState();
  }

  private get signal() {
    return this.deps.getSignal();
  }

  private activeUpgradeFlow: {
    userId: string | undefined;
    result: Deferred.Deferred<UpgradeFlowResult, unknown>;
  } | null = null;
  /** The upgrade that shows the status overlay, so only that one closes it. */
  private statusOverlayOwner: string | null = null;

  resolveNextEntitlementsForUser(
    user: UserDoc | null,
    options?: {
      trustUserEntitlements?: boolean;
    },
  ): UsageEntitlement | null {
    if (!user) {
      return null;
    }

    if (options?.trustUserEntitlements) {
      return user.entitlements ?? null;
    }

    if (this.state.user?.id !== user.id) {
      return user.entitlements ?? null;
    }

    const incomingEntitlements = user.entitlements ?? null;
    const currentEntitlements = this.getCurrentEntitlements();

    if (!currentEntitlements) {
      return incomingEntitlements;
    }

    if (!incomingEntitlements) {
      return currentEntitlements;
    }

    if (incomingEntitlements.updatedAt > currentEntitlements.updatedAt) {
      return incomingEntitlements;
    }

    if (incomingEntitlements.updatedAt < currentEntitlements.updatedAt) {
      return currentEntitlements;
    }

    if (
      this.hasCreditsRemaining(currentEntitlements) &&
      !this.hasCreditsRemaining(incomingEntitlements)
    ) {
      return currentEntitlements;
    }

    if (
      currentEntitlements.status === "active" &&
      incomingEntitlements.status !== "active"
    ) {
      return currentEntitlements;
    }

    return incomingEntitlements;
  }

  getCurrentEntitlements(): UsageEntitlement | null {
    return this.state.user?.entitlements ?? null;
  }

  setUserEntitlementsState = (entitlements: UsageEntitlement | null): void => {
    const user = this.state.user;
    if (
      !user ||
      areCacheValuesEqual(user.entitlements, entitlements ?? undefined)
    ) {
      return;
    }
    this.deps.setSharedState({
      user: {
        ...user,
        entitlements: entitlements ?? undefined,
      },
    });
  };

  syncEntitlementsState = async (
    entitlements: UsageEntitlement | null,
  ): Promise<void> => {
    this.setUserEntitlementsState(entitlements);
    await this.deps.bgModules.auth.setCurrentUserEntitlements(entitlements);
  };

  private hasCreditsRemaining(entitlements: UsageEntitlement | null): boolean {
    return Boolean(
      entitlements && getEntitlementTotalUsageBalanceMicros(entitlements) > 0,
    );
  }

  hasEnoughCreditsForClientAction(
    entitlements: UsageEntitlement | null,
  ): boolean {
    return hasSufficientUsageBalanceMicros(
      getEntitlementTotalUsageBalanceMicros(entitlements),
      CLIENT_ACTION_MIN_START_USAGE_MICROS,
    );
  }

  private didEntitlementsChange(
    previous: UsageEntitlement | null,
    next: UsageEntitlement | null,
  ): boolean {
    if (!previous || !next) {
      return previous !== next;
    }

    return (
      previous.updatedAt !== next.updatedAt ||
      previous.status !== next.status ||
      previous.usageBalancePaygMicros !== next.usageBalancePaygMicros ||
      previous.usageBalanceSubscriptionMicros !==
        next.usageBalanceSubscriptionMicros ||
      previous.lemonsqueezyId !== next.lemonsqueezyId
    );
  }

  /** False once another account signs in while work for `userId` waits. */
  private isCurrentAccount(userId: string | undefined): boolean {
    return this.state.user?.id === userId;
  }

  refreshEntitlementsOnce = (): Promise<UsageEntitlement | null> =>
    Effect.runPromise(this.refreshEntitlementsOnceEffect());

  private refreshEntitlementsOnceEffect(): Effect.Effect<
    UsageEntitlement | null,
    unknown
  > {
    return Effect.gen({ self: this }, function* () {
      const signal = this.signal;
      const userId = this.state.user?.id;
      let entitlements = this.getCurrentEntitlements();
      if (!entitlements) {
        const cachedUser = yield* Effect.tryPromise({
          try: () => this.deps.bgModules.auth.getCachedCurrentUser(),
          catch: (error) => error,
        });
        if (!this.isCurrentAccount(userId)) {
          return this.getCurrentEntitlements();
        }
        entitlements = cachedUser?.entitlements ?? null;
      }
      const currentEntitlements = entitlements;
      this.setUserEntitlementsState(currentEntitlements);
      if (signal.aborted) return currentEntitlements;
      yield* Effect.tryPromise({
        try: () =>
          this.deps.bgModules.auth.setCurrentUserEntitlementsInMemory(
            currentEntitlements,
          ),
        catch: (error) => error,
      });
      return currentEntitlements;
    });
  }

  refreshEntitlementsFromSourceOfTruth = (
    params?: EntitlementsRefreshParams,
  ): Promise<UsageEntitlement | null> =>
    Effect.runPromise(this.refreshFromSourceOfTruthEffect(params));

  // Rule W: this refresh completes the user's purchase, so it takes no signal
  // and polls to the end after cleanup. Only an account change stops it.
  private refreshFromSourceOfTruthEffect(
    params?: EntitlementsRefreshParams,
  ): Effect.Effect<UsageEntitlement | null, unknown> {
    return Effect.gen({ self: this }, function* () {
      const userId = this.state.user?.id;
      const previousEntitlements =
        params?.previousEntitlements ?? this.getCurrentEntitlements();
      const requireCredits = params?.requireCredits ?? false;
      const requireChange = params?.requireChange ?? false;
      const timeoutMs = params?.timeoutMs ?? 15000;
      const intervalMs = params?.intervalMs ?? 500;
      const startedAt = Date.now();

      while (Date.now() - startedAt <= timeoutMs) {
        const entitlements = yield* Effect.tryPromise({
          try: () => this.deps.bgModules.entitlements.getEntitlements(),
          catch: (error) => error,
        });
        if (!this.isCurrentAccount(userId)) {
          return yield* Effect.fail(new AccountChangedError());
        }
        this.setUserEntitlementsState(entitlements);

        const changeSatisfied =
          !requireChange ||
          this.didEntitlementsChange(previousEntitlements, entitlements);
        const creditsSatisfied =
          !requireCredits || this.hasCreditsRemaining(entitlements);

        if (changeSatisfied && creditsSatisfied) {
          yield* Effect.tryPromise({
            try: () =>
              this.deps.bgModules.auth.setCurrentUserEntitlements(entitlements),
            catch: (error) => error,
          });
          return entitlements;
        }

        yield* Effect.sleep(intervalMs);
        if (!this.isCurrentAccount(userId)) {
          return yield* Effect.fail(new AccountChangedError());
        }
      }

      return yield* Effect.fail(
        new Error("Timed out waiting for entitlements to refresh"),
      );
    });
  }

  requestUpgradeFlow = (
    params: UpgradeFlowParams,
  ): Promise<UpgradeFlowResult> =>
    Effect.runPromise(this.requestUpgradeFlowEffect(params));

  private requestUpgradeFlowEffect(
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

      const userId = this.state.user?.id;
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
      const previousEntitlements = this.getCurrentEntitlements();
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
        !this.state.hasAuthSession ||
        !this.isCurrentAccount(userId)
      ) {
        return result;
      }

      const entitlementsBeforeSync =
        this.getCurrentEntitlements() ?? previousEntitlements;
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
        !this.isCurrentAccount(userId) ||
        params.showResultOverlay === false ||
        (Result.isSuccess(sync) && sync.success.isComplete)
      ) {
        return result;
      }

      const showRefreshedCredits = this.refreshFromSourceOfTruthEffect({
        previousEntitlements: Result.isSuccess(sync)
          ? (sync.success.entitlements ?? previousEntitlements)
          : entitlementsBeforeSync,
        requireChange: true,
        requireCredits: true,
        timeoutMs: 30000,
      }).pipe(
        Effect.flatMap((entitlements) => this.showCreditsEffect(entitlements)),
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
      if (!this.isCurrentAccount(userId)) {
        return { isComplete: false, entitlements: null };
      }
      // Transitional outcomes can contain stale snapshots while
      // backend transfer/webhook propagation is still in flight.
      const isTrusted = outcome === "up_to_date" || outcome === "transferred";
      if (isTrusted && entitlement) {
        this.setUserEntitlementsState(entitlement);
        yield* Effect.tryPromise({
          try: () =>
            this.deps.bgModules.auth.setCurrentUserEntitlements(entitlement),
          catch: (error) => error,
        });
      }

      const entitlements =
        (isTrusted ? entitlement : null) ?? this.getCurrentEntitlements();
      const isComplete =
        isTrusted &&
        this.isCurrentAccount(userId) &&
        this.didEntitlementsChange(previousEntitlements, entitlements) &&
        this.hasCreditsRemaining(entitlements);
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
          this.getTotalUsageBalanceMicros(entitlements),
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

  ensureCreditsOrPromptUpgrade = (params: {
    source: string;
  }): Promise<EnsureCreditsResult> =>
    Effect.runPromise(this.ensureCreditsEffect(params));

  private ensureCreditsEffect(params: {
    source: string;
  }): Effect.Effect<EnsureCreditsResult, unknown> {
    return Effect.gen({ self: this }, function* () {
      if (this.hasCreditsRemaining(this.getCurrentEntitlements())) {
        return { allowed: true, reason: "has-credits" };
      }

      const userId = this.state.user?.id;
      const upgradeResult = yield* this.requestUpgradeFlowEffect(params);
      if (!this.isCurrentAccount(userId)) {
        return { allowed: false, reason: "cancelled", upgradeResult };
      }
      if (
        (upgradeResult.status === "purchased" ||
          upgradeResult.status === "restored") &&
        this.hasCreditsRemaining(this.getCurrentEntitlements())
      ) {
        return { allowed: true, reason: "upgraded", upgradeResult };
      }
      if (
        upgradeResult.status === "opened-pricing" ||
        upgradeResult.status === "cancelled"
      ) {
        return { allowed: false, reason: upgradeResult.status, upgradeResult };
      }
      return { allowed: false, reason: "error", upgradeResult };
    });
  }

  setUsageEntitlement = (entitlements: UsageEntitlement | null): void => {
    this.setUserEntitlementsState(entitlements);
  };

  showOutOfCreditsOverlay(): void {
    this.deps.showFullScreenOverlay(
      "out-of-credits",
      {
        onAddCredits: () => {
          this.deps.hideFullScreenOverlay();
          void this.requestUpgradeFlow({
            source: "out-of-credits",
          });
        },
      },
      "document-body",
      false,
      true,
    );
  }

  private getTotalUsageBalanceMicros(
    entitlements: UsageEntitlement | null,
  ): number {
    return getEntitlementTotalUsageBalanceMicros(entitlements);
  }

  isActionAllowed = (options?: {
    showPricingModal?: boolean;
    // False for actions that do not cost credits, such as asking the AI.
    requiresCredits?: boolean;
  }): boolean => {
    const entitlements = this.getCurrentEntitlements();
    if (!entitlements) {
      if (options?.showPricingModal) {
        this.showOutOfCreditsOverlay();
      }
      return false;
    }
    const hasEnoughCredits =
      options?.requiresCredits === false ||
      this.hasEnoughCreditsForClientAction(entitlements);
    if (!hasEnoughCredits && options?.showPricingModal) {
      this.showOutOfCreditsOverlay();
      return false;
    }
    return hasEnoughCredits;
  };
}
