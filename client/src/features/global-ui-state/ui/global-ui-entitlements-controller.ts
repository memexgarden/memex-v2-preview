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
  constructor(private readonly deps: GlobalUIEntitlementsControllerDeps) {}

  private get state() {
    return this.deps.getState();
  }

  private get signal() {
    return this.deps.getSignal();
  }

  private activeUpgradeFlow: Promise<UpgradeFlowResult> | null = null;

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

  refreshEntitlementsOnce = async (): Promise<UsageEntitlement | null> => {
    const signal = this.signal;
    const entitlements =
      this.getCurrentEntitlements() ??
      (await this.deps.bgModules.auth.getCachedCurrentUser())?.entitlements ??
      null;
    this.setUserEntitlementsState(entitlements);
    if (signal.aborted) return entitlements;
    await this.deps.bgModules.auth.setCurrentUserEntitlementsInMemory(
      entitlements,
    );
    return entitlements;
  };

  refreshEntitlementsFromSourceOfTruth = async (params?: {
    previousEntitlements?: UsageEntitlement | null;
    requireCredits?: boolean;
    requireChange?: boolean;
    timeoutMs?: number;
    intervalMs?: number;
  }): Promise<UsageEntitlement | null> => {
    const previousEntitlements =
      params?.previousEntitlements ?? this.getCurrentEntitlements();
    const requireCredits = params?.requireCredits ?? false;
    const requireChange = params?.requireChange ?? false;
    const timeoutMs = params?.timeoutMs ?? 15000;
    const intervalMs = params?.intervalMs ?? 500;
    const startedAt = Date.now();

    while (Date.now() - startedAt <= timeoutMs) {
      const entitlements =
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: this refresh completes the user's purchase, so it polls to the end after cleanup.
        await this.deps.bgModules.entitlements.getEntitlements();
      this.setUserEntitlementsState(entitlements);

      const changeSatisfied =
        !requireChange ||
        this.didEntitlementsChange(previousEntitlements, entitlements);
      const creditsSatisfied =
        !requireCredits || this.hasCreditsRemaining(entitlements);

      if (changeSatisfied && creditsSatisfied) {
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: this stores the entitlements of the user's purchase, so it must finish after cleanup.
        await this.deps.bgModules.auth.setCurrentUserEntitlements(entitlements);
        return entitlements;
      }

      await new Promise<void>((resolve) => setTimeout(resolve, intervalMs));
    }

    throw new Error("Timed out waiting for entitlements to refresh");
  };

  requestUpgradeFlow = async (params: {
    source: string;
    /** False when the caller shows the loading and success states itself. */
    showResultOverlay?: boolean;
  }): Promise<UpgradeFlowResult> => {
    const { upgradeFlow } = this.deps.services;
    if (!upgradeFlow.hasNativePurchases()) {
      this.deps.showFullScreenOverlay("add-credits");
      return {
        requestId: generateUUID(),
        source: params.source,
        status: "opened-pricing",
      };
    }

    if (this.activeUpgradeFlow) {
      return this.activeUpgradeFlow;
    }

    const previousEntitlements = this.getCurrentEntitlements();
    const shouldShowSyncOverlay =
      params.source === "action-gate" || params.source === "shared-url-import";
    const upgradePromise = (async () => {
      const result = await upgradeFlow.requestUpgradeFlow({
        source: params.source,
        userId: this.state.user?.id,
      });

      if (
        (result.status === "purchased" || result.status === "restored") &&
        this.state.hasAuthSession
      ) {
        let syncedEntitlements =
          this.getCurrentEntitlements() ?? previousEntitlements;
        let syncMobilePurchaseError: unknown = null;

        try {
          const syncedMobilePurchase =
            // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user bought credits, so the purchase sync must finish after cleanup.
            await this.deps.bgModules.entitlements.syncMobilePurchase();
          const shouldTrustSyncedEntitlement =
            syncedMobilePurchase.outcome === "up_to_date" ||
            syncedMobilePurchase.outcome === "transferred";

          // Transitional outcomes can contain stale snapshots while
          // backend transfer/webhook propagation is still in flight.
          if (
            shouldTrustSyncedEntitlement &&
            syncedMobilePurchase.entitlement
          ) {
            await this.syncEntitlementsState(syncedMobilePurchase.entitlement);
          }

          syncedEntitlements =
            (shouldTrustSyncedEntitlement
              ? syncedMobilePurchase.entitlement
              : null) ?? this.getCurrentEntitlements();
          const didSyncCredits =
            shouldTrustSyncedEntitlement &&
            this.didEntitlementsChange(
              previousEntitlements,
              syncedEntitlements,
            ) &&
            this.hasCreditsRemaining(syncedEntitlements);

          if (didSyncCredits) {
            if (params.showResultOverlay !== false) {
              await this.deps.showUpgradeSuccessOverlay(
                this.getTotalUsageBalanceMicros(syncedEntitlements),
              );
            }
            return result;
          }
        } catch (error) {
          syncMobilePurchaseError = error;
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: the purchase sync runs to the end after cleanup, so its failure is still logged.
          this.deps.services.logger.error(
            "Failed to sync mobile purchase directly",
            { error },
          );
        }

        if (params.showResultOverlay === false) {
          return result;
        }

        if (!shouldShowSyncOverlay) {
          void this.refreshEntitlementsFromSourceOfTruth({
            previousEntitlements: syncedEntitlements ?? previousEntitlements,
            requireChange: true,
            requireCredits: true,
            timeoutMs: 30000,
          })
            .then((refreshedEntitlements) =>
              this.deps.showUpgradeSuccessOverlay(
                this.getTotalUsageBalanceMicros(refreshedEntitlements),
              ),
            )
            .catch((error) => {
              // oxlint-disable-next-line architecture/logic-signal -- Rule W: the purchase refresh runs to the end after cleanup, so its failure is still logged.
              this.deps.services.logger.error(
                "Failed to refresh entitlements after mobile upgrade",
                { error: syncMobilePurchaseError ?? error },
              );
            });

          return result;
        }

        this.deps.showUpgradeStatusOverlay("syncing");

        try {
          const refreshedEntitlements =
            await this.refreshEntitlementsFromSourceOfTruth({
              previousEntitlements: syncedEntitlements ?? previousEntitlements,
              requireChange: true,
              requireCredits: true,
              timeoutMs: 30000,
            });
          await this.deps.showUpgradeSuccessOverlay(
            this.getTotalUsageBalanceMicros(refreshedEntitlements),
          );
        } catch (error) {
          const syncErrorMessage =
            syncMobilePurchaseError instanceof Error
              ? syncMobilePurchaseError.message
              : syncMobilePurchaseError != null
                ? String(syncMobilePurchaseError)
                : null;
          const errorMessage =
            error instanceof Error
              ? error.message
              : "Failed to refresh entitlements";

          await this.deps.showUpgradeErrorOverlay(
            syncErrorMessage == null
              ? errorMessage
              : `${syncErrorMessage}. ${errorMessage}`,
          );

          return {
            ...result,
            status: "error" as const,
            error:
              syncErrorMessage == null
                ? errorMessage
                : `${syncErrorMessage}. ${errorMessage}`,
          };
        }
      }

      return result;
    })();

    this.activeUpgradeFlow = upgradePromise;

    try {
      return await upgradePromise;
    } finally {
      if (this.activeUpgradeFlow === upgradePromise) {
        this.activeUpgradeFlow = null;
      }
    }
  };

  ensureCreditsOrPromptUpgrade = async (params: {
    source: string;
  }): Promise<EnsureCreditsResult> => {
    if (this.hasCreditsRemaining(this.getCurrentEntitlements())) {
      return {
        allowed: true,
        reason: "has-credits",
      };
    }

    const upgradeResult = await this.requestUpgradeFlow(params);
    if (
      (upgradeResult.status === "purchased" ||
        upgradeResult.status === "restored") &&
      this.hasCreditsRemaining(this.getCurrentEntitlements())
    ) {
      return {
        allowed: true,
        reason: "upgraded",
        upgradeResult,
      };
    }

    if (upgradeResult.status === "opened-pricing") {
      return {
        allowed: false,
        reason: "opened-pricing",
        upgradeResult,
      };
    }

    if (upgradeResult.status === "cancelled") {
      return {
        allowed: false,
        reason: "cancelled",
        upgradeResult,
      };
    }

    return {
      allowed: false,
      reason: "error",
      upgradeResult,
    };
  };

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
