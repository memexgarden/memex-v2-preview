import { Effect, Exit, Result } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { Logic, type TaskState } from "@app/common/features/core/logic/logic";
import {
  APP_STORE_CREDIT_PACKS,
  BILLING_PLAN_CATALOG,
} from "@app/common/features/core/utils/billing/billing-plan-catalog";
import {
  CREDIT_PACK_PLAN_IDS,
  type CreditPackPlanId,
  type SavedCard,
} from "@app/common/features/entitlements/types";
import type { UsageEntitlement } from "@app/common/features/entitlements/storage/types";
import {
  getTotalUsageBalanceMicros,
  usageMicrosToCredits,
} from "@app/common/features/core/utils/billing/usage-balance";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import { isMobileAppWebView } from "@/features/entitlements/ui/upgrade-flow";
import type {
  BaseGlobalUILogicType,
  ExtUIContextType,
} from "@/features/core/live/ui/types";

const CHECKOUT_POLL_INTERVAL_MS = 2_000;
const CHECKOUT_WAIT_TIMEOUT_MS = 15 * 60 * 1000;
const NATIVE_PURCHASE_WAIT_TIMEOUT_MS = 30_000;
const UPGRADE_SOURCE = "memex-menu-add-credits";

export interface CreditPackOption {
  planId: CreditPackPlanId;
  credits: number;
  priceUsd: number;
  /** Bonus credits over the base rate, in percent; 0 for the smallest pack. */
  bonusPercent: number;
}

const APP_STORE_PRICES = new Map<string, number>(
  Object.values(APP_STORE_CREDIT_PACKS).map((pack) => [
    pack.planId,
    pack.amountUsd,
  ]),
);

function getCreditPackOptions(isNativePurchase: boolean): CreditPackOption[] {
  return BILLING_PLAN_CATALOG.flatMap((plan) => {
    const planId = CREDIT_PACK_PLAN_IDS.find((id) => id === plan.id);
    if (!planId) {
      return [];
    }
    const credits = usageMicrosToCredits(plan.usageBalanceMicrosIncluded);
    return [
      {
        planId,
        credits,
        priceUsd: isNativePurchase
          ? (APP_STORE_PRICES.get(plan.id) ?? plan.amount)
          : plan.amount,
        bonusPercent: Math.round((credits / (plan.amount * 100) - 1) * 100),
      },
    ];
  });
}

/**
 * - `packs`: the pack list.
 * - `confirm`: pay for the chosen pack with the saved card.
 * - `checkout`: the user continues on the Stripe page (the bank asks for a
 *   check, or the browser blocked the tab).
 * - `waiting`: the payment runs, or the Stripe tab is open.
 * - `success`: the credits were added.
 */
type AddCreditsStep = "packs" | "confirm" | "checkout" | "waiting" | "success";

export interface AddCreditsLogicState {
  step: AddCreditsStep;
  packs: CreditPackOption[];
  isNativePurchase: boolean;
  selectedPlanId: CreditPackPlanId | null;
  /** The pack whose tap is checking for a saved card. */
  checkingPlanId: CreditPackPlanId | null;
  savedCard: SavedCard | null;
  purchaseState: TaskState;
  purchaseError: string | null;
  waitingFor: "payment" | "checkout";
  checkoutUrl: string | null;
  checkoutReason: string | null;
  usageBalanceMicros: number | null;
}

interface AddCreditsLogicInputs {
  /** Leaves the Add Credits view for the menu. */
  onBack?: () => void;
  onPaid?: () => void;
}

export interface AddCreditsLogicDeps {
  services: Pick<ExtUIContextType["services"], "logger">;
  bgModules: ExtUIContextType["bgModules"];
  globalLogic: BaseGlobalUILogicType;
  window: Window;
  initialInputs: AddCreditsLogicInputs;
}

export class AddCreditsLogic extends Logic<
  AddCreditsLogicDeps,
  AddCreditsLogicState
> {
  /** One id per chosen pack, so a retried confirm charges the card once. */
  private purchaseId: string | null = null;
  /** Bumped to stop the wait for a Stripe payment. */
  private checkoutWaitId = 0;

  constructor(deps: AddCreditsLogicDeps) {
    const isNativePurchase = isMobileAppWebView(deps.window);
    super({
      deps,
      initialState: {
        step: "packs",
        packs: getCreditPackOptions(isNativePurchase),
        isNativePurchase,
        selectedPlanId: null,
        checkingPlanId: null,
        savedCard: null,
        purchaseState: "pristine",
        purchaseError: null,
        waitingFor: "payment",
        checkoutUrl: null,
        checkoutReason: null,
        usageBalanceMicros: null,
      },
    });
  }

  protected async onCleanup(): Promise<void> {
    this.checkoutWaitId += 1;
  }

  selectPack = (planId: CreditPackPlanId): void => {
    if (this.state.purchaseState === "running") {
      return;
    }
    this.purchaseId = generateUUID();
    this.setState({
      selectedPlanId: planId,
      purchaseState: "pristine",
      purchaseError: null,
      checkoutUrl: null,
      checkoutReason: null,
    });

    if (this.state.isNativePurchase) {
      void this.buyInMobileApp();
      return;
    }
    void this.checkSavedCardAndContinue(planId);
  };

  showPacks = (): void => {
    this.checkoutWaitId += 1;
    this.setState({
      step: "packs",
      checkoutUrl: null,
      checkoutReason: null,
      purchaseError: null,
    });
  };

  confirmPurchase = async (): Promise<void> => {
    const planId = this.state.selectedPlanId;
    const purchaseId = this.purchaseId;
    if (!planId || !purchaseId) {
      return;
    }
    const buyerId = this.accountId;

    // Rule W: the charge and the entitlement sync finish after the view closes.
    await this.executeTask("purchase", () =>
      Effect.gen({ self: this }, function* () {
        this.setState({ step: "waiting", waitingFor: "payment" });
        const result = yield* Effect.tryPromise({
          try: () =>
            this.deps.bgModules.entitlements.checkout({
              planId,
              useSavedCard: true,
              purchaseId,
            }),
          catch: (error) => error,
        });
        if (result.status === "payment_link") {
          if (this.signal.aborted) return;
          // The payment page belongs to the account that chose the pack.
          if (this.accountId !== buyerId) {
            this.setState({ step: "packs" });
            return;
          }
          this.setState({
            step: "checkout",
            checkoutUrl: result.checkoutUrl,
            checkoutReason: result.reason ?? null,
          });
          return;
        }
        if (result.status !== "succeeded") {
          return yield* Effect.fail(
            new Error(`Unexpected checkout status ${result.status}`),
          );
        }
        // The credits are already added; the global state shows them
        // even when this view has closed.
        yield* this.showPaidBalanceEffect(buyerId, result.entitlement ?? null);
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            this.captureError(error, "add-credits-buy-with-saved-card");
            this.setState({ step: "confirm" });
          }),
        ),
        Effect.mapError(
          () => new Error("The payment did not go through. Please try again."),
        ),
        Effect.uninterruptible,
      ),
    );
  };

  /** Opens the Stripe page from the `checkout` step's button. */
  openCheckout = (): void => {
    const checkoutUrl = this.state.checkoutUrl;
    if (!checkoutUrl) {
      return;
    }
    this.deps.window.open(checkoutUrl, "_blank", "noopener,noreferrer");
    void this.waitForCheckoutPayment();
  };

  goBack = (): void => {
    this.currentInputs.onBack?.();
  };

  private async checkSavedCardAndContinue(
    planId: CreditPackPlanId,
  ): Promise<void> {
    const signal = this.signal;
    await this.executeTask("purchase", () =>
      this.savedCardOrCheckoutEffect(planId),
    );
    if (!signal.aborted && this.state.step === "waiting") {
      await this.waitForCheckoutPayment();
    }
  }

  private savedCardOrCheckoutEffect(
    planId: CreditPackPlanId,
  ): Effect.Effect<void, unknown> {
    const signal = this.signal;
    const buyerId = this.accountId;
    return Effect.gen({ self: this }, function* () {
      this.setState({ checkingPlanId: planId });
      const { card: savedCard } = yield* Effect.tryPromise({
        try: () => this.deps.bgModules.entitlements.getSavedCard(),
        catch: (error) => error,
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() =>
            this.captureError(error, "add-credits-load-saved-card"),
          ),
        ),
        Effect.mapError(
          () => new Error("Could not check your saved card. Please try again."),
        ),
        Effect.ensuring(
          Effect.sync(() => this.setState({ checkingPlanId: null })),
        ),
      );
      // The card belongs to the account that asked for it.
      if (signal.aborted || this.accountId !== buyerId) return;
      if (savedCard) {
        this.setState({ savedCard, step: "confirm" });
        return;
      }

      this.setState({ step: "waiting", waitingFor: "checkout" });
      yield* this.openCheckoutTabEffect(planId, buyerId);
    });
  }

  private openCheckoutTabEffect(
    planId: CreditPackPlanId,
    buyerId: string | undefined,
  ): Effect.Effect<void, unknown> {
    return Effect.acquireUseRelease(
      // The tab opens right after the card check, while the browser still
      // links it to the tap; when it blocks the tab anyway, the
      // `checkout` step's button opens the Stripe page.
      Effect.sync(() => this.deps.window.open("", "_blank")),
      (checkoutWindow) =>
        this.createCheckoutUrlEffect(planId).pipe(
          Effect.flatMap((checkoutUrl) =>
            Effect.try({
              try: () => {
                if (this.accountId !== buyerId) {
                  checkoutWindow?.close();
                  this.setState({ step: "packs" });
                  return;
                }
                if (!checkoutWindow || checkoutWindow.closed) {
                  this.setState({
                    step: "checkout",
                    checkoutUrl,
                    checkoutReason: null,
                  });
                  return;
                }
                checkoutWindow.opener = null;
                checkoutWindow.location.href = checkoutUrl;
              },
              catch: (error) => error,
            }),
          ),
        ),
      (checkoutWindow, exit) =>
        Effect.sync(() => {
          if (Exit.isFailure(exit)) checkoutWindow?.close();
        }),
    );
  }

  private createCheckoutUrlEffect(
    planId: CreditPackPlanId,
  ): Effect.Effect<string, Error> {
    return Effect.tryPromise({
      try: async () => {
        const result = await this.deps.bgModules.entitlements.checkout({
          planId,
        });
        if (result.status !== "payment_link") {
          throw new Error(`Unexpected checkout status ${result.status}`);
        }
        return result.checkoutUrl;
      },
      catch: (error) => error,
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          this.captureError(error, "add-credits-create-checkout");
          this.setState({ step: "packs" });
        }),
      ),
      Effect.mapError(
        () => new Error("Could not open the payment page. Please try again."),
      ),
    );
  }

  private waitForCheckoutPayment(): Promise<void> {
    const waitId = ++this.checkoutWaitId;
    this.setState({ step: "waiting", waitingFor: "checkout" });
    return runBoundaryEffect(
      this.checkoutPaymentEffect(waitId).pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            this.captureError(error, "add-credits-checkout-sync");
            if (waitId !== this.checkoutWaitId) return;
            this.setState({
              step: "packs",
              purchaseState: "error",
              purchaseError:
                "Your payment went through, but we could not load your new credits. They will appear shortly.",
            });
          }),
        ),
      ),
    );
  }

  private checkoutPaymentEffect(waitId: number): Effect.Effect<void, unknown> {
    const signal = this.signal;
    const buyerId = this.accountId;
    return Effect.uninterruptible(
      Effect.gen({ self: this }, function* () {
        const startedAt = Date.now();
        const previousMicros = this.shownBalanceMicros;

        while (Date.now() - startedAt < CHECKOUT_WAIT_TIMEOUT_MS) {
          yield* Effect.sleep(CHECKOUT_POLL_INTERVAL_MS);
          if (signal.aborted || waitId !== this.checkoutWaitId) return;

          const read = yield* this.readFreshEntitlementsEffect().pipe(
            Effect.result,
          );
          if (signal.aborted || waitId !== this.checkoutWaitId) return;
          if (Result.isFailure(read)) {
            // A failed read is retried on the next poll.
            this.deps.services.logger.warn(
              "Failed to read credits after checkout",
              { error: read.failure },
            );
            continue;
          }
          if (
            this.accountId !== buyerId ||
            getTotalUsageBalanceMicros(read.success) > previousMicros
          ) {
            yield* this.showPaidBalanceEffect(buyerId, read.success);
            return;
          }
        }

        if (waitId !== this.checkoutWaitId) return;
        this.setState({
          step: "packs",
          purchaseState: "error",
          purchaseError:
            "We stopped waiting for the payment. If you paid, your credits will appear shortly.",
        });
      }),
    );
  }

  /** The app's store sheet is the confirm step; this view shows loading and success. */
  private buyInMobileApp(): Promise<void> {
    return this.executeTask("purchase", () => this.mobilePurchaseEffect());
  }

  // Rule W: the user bought these credits, so the new balance is stored also
  // when the view closes during the read. Only the wait for the store ends with
  // the view. From then on the global Logic takes care of the purchase.
  private mobilePurchaseEffect(): Effect.Effect<void, unknown> {
    const signal = this.signal;
    const buyerId = this.accountId;
    const failSync = (error: unknown) =>
      this.failMobilePurchaseEffect(
        error,
        "add-credits-mobile-purchase-sync",
        "Your purchase went through, but we could not load your new credits. They will appear shortly.",
      );
    return Effect.uninterruptibleMask((restore) =>
      Effect.gen({ self: this }, function* () {
        this.setState({ step: "waiting", waitingFor: "payment" });
        const previousMicros = this.shownBalanceMicros;
        const result = yield* restore(
          Effect.tryPromise({
            try: (viewSignal) =>
              this.deps.globalLogic.requestUpgradeFlow({
                source: UPGRADE_SOURCE,
                showResultOverlay: false,
                signal: viewSignal,
              }),
            catch: (error) => error,
          }),
        );
        if (signal.aborted) return;
        // The account that signed in later does not see how the purchase ended.
        if (this.accountId !== buyerId) {
          if (result.status === "error") {
            this.captureError(
              new Error(result.error ?? "The purchase did not complete"),
              "add-credits-mobile-purchase",
            );
          }
          this.setState({ step: "packs" });
          return;
        }
        if (result.status === "cancelled") {
          this.setState({ step: "packs" });
          return;
        }
        if (result.status !== "purchased" && result.status !== "restored") {
          return yield* this.failMobilePurchaseEffect(
            new Error(
              "error" in result && result.error
                ? result.error
                : "The purchase did not complete",
            ),
            "add-credits-mobile-purchase",
          );
        }

        const startedAt = Date.now();
        while (Date.now() - startedAt < NATIVE_PURCHASE_WAIT_TIMEOUT_MS) {
          if (signal.aborted) return;
          const entitlements = yield* this.readFreshEntitlementsEffect().pipe(
            Effect.catch(failSync),
          );
          if (
            this.accountId !== buyerId ||
            getTotalUsageBalanceMicros(entitlements) > previousMicros
          ) {
            yield* this.showPaidBalanceEffect(buyerId, entitlements).pipe(
              Effect.catch(failSync),
            );
            return;
          }
          yield* Effect.sleep(CHECKOUT_POLL_INTERVAL_MS);
        }
        if (signal.aborted) return;

        return yield* this.failMobilePurchaseEffect(
          new Error(
            "Your purchase went through, but the credits have not arrived yet. They will appear shortly.",
          ),
          "add-credits-mobile-purchase-sync",
        );
      }),
    );
  }

  private failMobilePurchaseEffect(
    error: unknown,
    context: string,
    message?: string,
  ): Effect.Effect<never, unknown> {
    return Effect.suspend(() => {
      this.captureError(error, context);
      this.setState({ step: "packs" });
      return Effect.fail(message == null ? error : new Error(message));
    });
  }

  private get accountId(): string | undefined {
    return this.deps.globalLogic.state.user?.id;
  }

  private get shownBalanceMicros(): number {
    return getTotalUsageBalanceMicros(
      this.deps.globalLogic.state.user?.entitlements ?? null,
    );
  }

  private readFreshEntitlementsEffect() {
    return Effect.tryPromise({
      try: () => this.deps.bgModules.entitlements.getFreshEntitlements(),
      catch: (error) => error,
    });
  }

  /** The balance belongs to the buyer, so an account that signed in later never gets it. */
  private showPaidBalanceEffect(
    buyerId: string | undefined,
    entitlements: UsageEntitlement | null,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      if (this.accountId !== buyerId) {
        this.setState({ step: "packs" });
        return;
      }
      yield* Effect.tryPromise({
        try: () => this.deps.globalLogic.syncEntitlementsState(entitlements),
        catch: (error) => error,
      });
      if (this.signal.aborted) return;
      this.showSuccess(entitlements);
    });
  }

  private showSuccess(entitlements: UsageEntitlement | null): void {
    this.setState({
      step: "success",
      usageBalanceMicros: getTotalUsageBalanceMicros(entitlements),
    });
    this.currentInputs.onPaid?.();
  }

  private captureError(error: unknown, context: string): void {
    this.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: { context, errorClass: "red" },
    });
  }
}
