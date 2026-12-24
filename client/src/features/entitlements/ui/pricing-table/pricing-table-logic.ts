import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import { Logic } from "@app/common/features/core/logic/logic";
import type { TaskState } from "@app/common/features/core/logic/logic";
import type {
  AvailablePlan,
  AvailablePlansOutput,
  BillingPlanId,
} from "@app/common/features/entitlements/types";
import type { UsageEntitlement } from "@app/common/features/entitlements/storage/types";
import { isFreeTrialActive } from "@app/common/features/core/utils/billing/free-trial";

export type PublicPlanSelection = "trial" | "we-host" | "self-host";
export type HostedBillingPeriod = "monthly" | "yearly" | "lifetime";

export interface CheckoutOption {
  variantId: string;
  productId?: string | number;
}

function getCheckoutOption(
  plan: AvailablePlan | null | undefined,
): CheckoutOption | null {
  if (plan == null || String(plan.variantId).trim().length === 0) {
    return null;
  }
  return {
    variantId: String(plan.variantId),
    productId: plan.productId,
  };
}

const CHECKOUT_FAILED = "Failed to create checkout";

const getErrorMessage = (error: unknown, fallback: string) =>
  error instanceof Error ? error.message : fallback;

const ENTITLEMENTS_POLL_LIMIT_MS = 20_000;
const ENTITLEMENTS_POLL_INTERVAL_MS = 1_000;
/** A plan that changed in this time belongs to the checkout that just ended. */
const RECENT_ENTITLEMENTS_MS = 30_000;

export interface PricingTableLogicState {
  // The plan whose checkout is being created, for the button loading state.
  selectedPlanId: BillingPlanId | null;
  selectedPublicPlan: PublicPlanSelection;
  hostedBillingPeriod: HostedBillingPeriod;
  isCreatingCheckout: boolean;
  isCheckingEntitlements: boolean;
  checkoutState: TaskState;
  checkoutError: string | null;
  helpState: TaskState;
  helpError: string | null;
  loadPlanState: TaskState;
  loadPlanError: string | null;
  currentPlanId: BillingPlanId | null;
  freeTrialStatus: "unknown" | "active" | "expired" | "none";
  hasSelfHostPreorder: boolean;
}

export interface PricingTableLogicDependencies {
  createCheckout: (params: {
    productId?: string | number;
    variantId: string;
    applyOnboardingOfferDiscount?: boolean;
  }) => Promise<{ checkoutUrl?: string }>;
  checkoutNavigationMode?: "new-tab" | "same-tab";
  availablePlans?: AvailablePlansOutput | null;
  applyOnboardingOfferDiscount?: boolean;
  waitForCheckoutSuccess?: () => Promise<void>;
  getEntitlements: () => Promise<UsageEntitlement | null>;
  onLearnMore?: () => void;
  onClose?: () => void;
  onHelpClick?: () => void | Promise<void>;
  defaultBillingPeriod?: HostedBillingPeriod;
}

export class PricingTableLogic extends Logic<
  {
    services: { logger: LoggerServiceInterface };
    initialInputs: PricingTableLogicDependencies;
  },
  PricingTableLogicState
> {
  constructor(deps: {
    services: { logger: LoggerServiceInterface };
    initialInputs: PricingTableLogicDependencies;
  }) {
    const inputs = deps.initialInputs;
    super({
      deps,

      initialState: {
        selectedPlanId: null,
        selectedPublicPlan: "we-host",
        hostedBillingPeriod: inputs.defaultBillingPeriod ?? "yearly",
        isCreatingCheckout: false,
        isCheckingEntitlements: false,
        checkoutState: "pristine",
        checkoutError: null,
        helpState: "pristine",
        helpError: null,
        loadPlanState: "pristine",
        loadPlanError: null,
        currentPlanId: null,
        freeTrialStatus: "unknown",
        hasSelfHostPreorder: false,
      },
    });
  }

  /**
   * Loads the current plan once on mount. A new `getEntitlements` function
   * identity does not reload it: callers pass inline arrows, and the load
   * itself updates the user, which re-renders the caller.
   */
  protected async onInitialize() {
    // A cleanup stops the poll of the earlier run before it ends this status.
    this.setState({ isCheckingEntitlements: false });
    await this.executeTask("loadPlan", () => this.loadCurrentPlanEffect());
  }

  private loadCurrentPlanEffect(): Effect.Effect<void, unknown> {
    const { logger } = this.deps.services;
    return Effect.tryPromise({
      try: () => this.currentInputs.getEntitlements(),
      catch: (error) => error,
    }).pipe(
      Effect.flatMap((entitlements) =>
        Effect.try({
          try: () => this.showCurrentPlan(entitlements),
          catch: (error) => error,
        }),
      ),
      Effect.tapError((error) =>
        Effect.sync(() =>
          logger.error("Failed to load current billing plan", { error }),
        ),
      ),
    );
  }

  private showCurrentPlan(entitlements: UsageEntitlement | null): void {
    this.setState({
      currentPlanId: entitlements?.currentPlanId ?? null,
      freeTrialStatus:
        entitlements == null || entitlements.currentPlanId != null
          ? "none"
          : isFreeTrialActive(entitlements)
            ? "active"
            : "expired",
      hasSelfHostPreorder: entitlements?.selfHostPreorderedAt != null,
    });
  }

  handleHelpClick = () => {
    if (this.state.helpState === "running") {
      return;
    }

    if (!this.currentInputs.onHelpClick) {
      window.location.hash = "#help";
      return;
    }

    const { logger } = this.deps.services;
    void this.executeTask("help", () =>
      Effect.tryPromise({
        try: () => Promise.resolve(this.currentInputs.onHelpClick?.()),
        catch: (error) => error,
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() =>
            logger.error("Failed to open support chat", { error }),
          ),
        ),
      ),
    );
  };

  handlePublicPlanSelectionChange = (
    selectedPublicPlan: PublicPlanSelection,
  ) => {
    this.setState({ selectedPublicPlan });
  };

  handleHostedBillingPeriodChange = (
    hostedBillingPeriod: HostedBillingPeriod,
  ) => {
    this.setState({ hostedBillingPeriod });
  };

  selectHostedBillingPeriod = (values: readonly unknown[]) => {
    const value = values[0];
    if (value === "monthly" || value === "yearly" || value === "lifetime")
      this.handleHostedBillingPeriodChange(value);
  };

  selectPublicPlan = (values: readonly unknown[]) => {
    const value = values[0];
    if (value === "trial" || value === "we-host" || value === "self-host")
      this.handlePublicPlanSelectionChange(value);
  };

  startCheckout = (plan: AvailablePlan | null) => {
    const checkoutOption = getCheckoutOption(plan);
    if (plan != null && checkoutOption != null) {
      void this.handlePlanSelect(plan.id, checkoutOption);
    }
  };

  handlePlanSelect = async (
    planId: BillingPlanId,
    checkoutOption: CheckoutOption,
    options?: {
      applyOnboardingOfferDiscount?: boolean;
    },
  ) => {
    if (
      this.state.isCreatingCheckout ||
      this.state.checkoutState === "running"
    ) {
      return;
    }

    const signal = this.signal;
    this.setState({
      selectedPlanId: planId,
      checkoutError: null,
    });

    const { logger } = this.deps.services;
    let checkoutUrl: string | undefined;
    await this.executeTask("checkout", () =>
      Effect.tryPromise({
        try: () =>
          this.currentInputs.createCheckout({
            productId: checkoutOption.productId,
            variantId: checkoutOption.variantId,
            applyOnboardingOfferDiscount:
              options?.applyOnboardingOfferDiscount ??
              this.currentInputs.applyOnboardingOfferDiscount,
          }),
        catch: (error) => error,
      }).pipe(
        Effect.map((result) => {
          checkoutUrl = result.checkoutUrl;
        }),
        Effect.tapError((error) =>
          Effect.sync(() =>
            logger.error("Failed to create checkout", { error }),
          ),
        ),
        Effect.mapError(
          (error) => new Error(getErrorMessage(error, CHECKOUT_FAILED)),
        ),
      ),
    );
    if (signal.aborted || !checkoutUrl) return;
    await this.runUntilClose(this.openCheckoutEffect(checkoutUrl), signal);
  };

  private openCheckoutEffect(checkoutUrl: string): Effect.Effect<void> {
    const { logger } = this.deps.services;
    const signal = this.signal;
    return Effect.gen({ self: this }, function* () {
      if (this.currentInputs.checkoutNavigationMode === "same-tab") {
        this.setState({ isCreatingCheckout: true });
        yield* Effect.try({
          try: () => window.location.assign(checkoutUrl),
          catch: (error) => error,
        });
        return;
      }
      yield* Effect.try({
        try: () => window.open(checkoutUrl, "_blank"),
        catch: (error) => error,
      });
      if (signal.aborted) return;
      yield* Effect.tryPromise({
        try: () =>
          Promise.resolve(this.currentInputs.waitForCheckoutSuccess?.()),
        catch: (error) => error,
      });
      yield* this.checkEntitlementsEffect();
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => logger.error("Failed to create checkout", { error })),
      ),
      Effect.catch((error) =>
        Effect.sync(() =>
          this.setState({
            isCreatingCheckout: false,
            checkoutError: getErrorMessage(error, CHECKOUT_FAILED),
          }),
        ),
      ),
    );
  }

  /** The close of the page stops the work and is not a failure. */
  private runUntilClose(
    work: Effect.Effect<void>,
    signal: AbortSignal,
  ): Promise<void> {
    return runBoundaryEffect(work, { signal }).catch((error) => {
      if (!signal.aborted) throw error;
    });
  }

  checkEntitlementsPoll = (): Promise<void> =>
    this.runUntilClose(this.checkEntitlementsEffect(), this.signal);

  private checkEntitlementsEffect(): Effect.Effect<void> {
    const { logger } = this.deps.services;
    const signal = this.signal;
    return Effect.gen({ self: this }, function* () {
      const startTime = Date.now();
      this.setState({ isCheckingEntitlements: true });
      while (Date.now() - startTime < ENTITLEMENTS_POLL_LIMIT_MS) {
        const entitlements = yield* Effect.tryPromise({
          try: () => this.currentInputs.getEntitlements(),
          catch: (error) => error,
        }).pipe(
          Effect.tapError((error) =>
            Effect.sync(() =>
              logger.error("Error polling entitlements", { error }),
            ),
          ),
          Effect.orElseSucceed(() => null),
        );
        if (
          entitlements &&
          entitlements.updatedAt > Date.now() - RECENT_ENTITLEMENTS_MS
        ) {
          this.setState({ isCheckingEntitlements: false });
          return;
        }
        yield* Effect.sleep(ENTITLEMENTS_POLL_INTERVAL_MS);
        if (signal.aborted) return;
      }
      this.setState({
        isCheckingEntitlements: false,
        checkoutError:
          "Verification timed out. Please refresh or contact support if the upgrade was successful.",
      });
    });
  }

  handleLearnMoreClick = () => {
    if (this.currentInputs.onLearnMore) {
      this.currentInputs.onLearnMore();
    } else {
      this.deps.services.logger.warn(
        "Learn more clicked - would open pricing documentation",
      );
    }
  };

  close = () => {
    if (this.currentInputs.onClose) {
      this.currentInputs.onClose();
    }
  };
}
