import { Effect } from "effect";
import type { UserDoc } from "@app/common/features/users/types";
import type { UsageEntitlement } from "@app/common/features/entitlements/storage/types";
import type { UpgradeFlowResult } from "@/features/entitlements/types";
import { areCacheValuesEqual } from "./cache-equality";
import {
  getTotalUsageBalanceMicros as getEntitlementTotalUsageBalanceMicros,
  hasSufficientUsageBalanceMicros,
} from "@app/common/features/core/utils/billing/usage-balance";
import { CLIENT_ACTION_MIN_START_USAGE_MICROS } from "@app/common/features/usage-pricing/types";
import type { EnsureCreditsResult } from "./global-ui-logic-types";
import type { GlobalUIPartDeps } from "./global-ui-host";
import {
  AccountChangedError,
  GlobalUIUpgradeFlowController,
  type EntitlementsRefreshParams,
  type UpgradeFlowParams,
} from "./global-ui-upgrade-flow-controller";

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

/**
 * Keeps the usage entitlements of the signed-in user: the credit checks, the
 * entitlement refresh from the source of truth and the upgrade flow.
 */
export class GlobalUIEntitlementsController {
  private readonly upgradeFlow: GlobalUIUpgradeFlowController;

  constructor(private readonly deps: GlobalUIEntitlementsControllerDeps) {
    this.upgradeFlow = new GlobalUIUpgradeFlowController({
      ...deps,
      getCurrentEntitlements: () => this.getCurrentEntitlements(),
      setUserEntitlementsState: (entitlements) =>
        this.setUserEntitlementsState(entitlements),
      hasCreditsRemaining: (entitlements) =>
        this.hasCreditsRemaining(entitlements),
      didEntitlementsChange: (previous, next) =>
        this.didEntitlementsChange(previous, next),
      isCurrentAccount: (userId) => this.isCurrentAccount(userId),
      refreshFromSourceOfTruthEffect: (params) =>
        this.refreshFromSourceOfTruthEffect(params),
    });
  }

  private get state() {
    return this.deps.getState();
  }

  private get signal() {
    return this.deps.getSignal();
  }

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

  syncEntitlementsState = (
    entitlements: UsageEntitlement | null,
  ): Effect.Effect<void, unknown> =>
    Effect.gen({ self: this }, function* () {
      const userId = this.state.user?.id;
      if (!userId) return;
      this.setUserEntitlementsState(entitlements);
      yield* Effect.tryPromise({
        try: () =>
          this.deps.bgModules.auth.setCurrentUserEntitlements(
            userId,
            entitlements,
          ),
        catch: (error) => error,
      });
    });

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
      if (signal.aborted || !userId) return currentEntitlements;
      yield* Effect.tryPromise({
        try: () =>
          this.deps.bgModules.auth.setCurrentUserEntitlementsInMemory(
            userId,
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
          if (!userId) return entitlements;
          yield* Effect.tryPromise({
            try: () =>
              this.deps.bgModules.auth.setCurrentUserEntitlements(
                userId,
                entitlements,
              ),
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
    Effect.runPromise(this.upgradeFlow.requestEffect(params), {
      signal: params.signal,
    });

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
      const upgradeResult = yield* this.upgradeFlow.requestEffect(params);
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
