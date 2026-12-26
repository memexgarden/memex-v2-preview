import { Effect } from "effect";
import { cacheRead } from "@/features/core/utils/cache-read";
import { runRpcRead } from "@/features/core/utils/rpc/run-rpc-read";
import type { ConnectSelfHostedInstanceInput } from "@app/common/features/memex-services/types";
import type {
  EntitlementsBackgroundEvent,
  EntitlementsBackgroundRemoteInterface,
  EntitlementsBackgroundState,
} from "./types";
import type { BackgroundModuleDeps } from "@/features/core/live/background-worker/common";
import { LogicWithRPC } from "@/features/core/utils/rpc/logic-with-rpc";
import type { CheckoutInput } from "@app/common/features/entitlements/types";
import { getMemexUrl } from "@/features/core/utils/memex-url-utils";
import type { UserDoc } from "@app/common/features/users/types";
import type { CheckoutTabsServiceInterface } from "../services/types";

export interface Deps extends BackgroundModuleDeps {
  checkoutTabs: CheckoutTabsServiceInterface;
  getCachedCurrentUser?: () => Promise<UserDoc | null>;
}

export class EntitlementsBackgroundLogic extends LogicWithRPC<
  Deps,
  EntitlementsBackgroundState,
  EntitlementsBackgroundEvent,
  EntitlementsBackgroundRemoteInterface
> {
  remoteInterface: EntitlementsBackgroundRemoteInterface = {
    getEntitlements: this.getEntitlements,
    getAvailablePlans: this.getAvailablePlans,
    getCurrentBillingSummary: this.getCurrentBillingSummary,
    createBillingPortal: this.createBillingPortal,
    checkout: this.checkout,
    openCheckoutLink: this.openCheckoutLink,
    getSavedCard: this.getSavedCard,
    connectSelfHostedInstance: this.connectSelfHostedInstance,
    getFreshEntitlements: this.getFreshEntitlements,
    getModelCreditBalance: this.getModelCreditBalance,
    getModelCreditActivity: this.getModelCreditActivity,
    getOpenRouterCredentialStatus: this.getOpenRouterCredentialStatus,
    setOpenRouterCredential: this.setOpenRouterCredential,
    deleteOpenRouterCredential: this.deleteOpenRouterCredential,
    restoreIOSPurchase: this.restoreIOSPurchase,
    syncMobilePurchase: this.syncMobilePurchase,
    openUpgradePage: this.openUpgradePage,
    waitForCheckoutSuccess: this.waitForCheckoutSuccess,
    events: this.events,
  };

  constructor(deps: Deps) {
    super({ deps, initialState: {} });
  }

  redirectUrl = getMemexUrl("/upgradeSuccessful");
  pricingUrl = getMemexUrl("/dashboard?pricing=1");

  getEntitlements() {
    return this.withRpcReadSignal((signal) =>
      runRpcRead(
        Effect.gen({ self: this }, function* () {
          const getCachedUser = this.deps.getCachedCurrentUser;
          const cachedUser = getCachedUser
            ? yield* cacheRead(() => getCachedUser())
            : null;
          if (cachedUser) return cachedUser.entitlements ?? null;
          return yield* this.readEntitlements();
        }),
        signal,
      ),
    );
  }

  getFreshEntitlements() {
    return this.withRpcReadSignal((signal) =>
      runRpcRead(this.readEntitlements(), signal),
    );
  }

  private readEntitlements() {
    return Effect.gen({ self: this }, function* () {
      const user = yield* cacheRead(() =>
        this.deps.services.auth.getCurrentUser(),
      );
      if (!user) return null;
      return yield* cacheRead((signal) =>
        this.deps.storage.user.getCurrentUserEntitlement(user.uid, { signal }),
      );
    });
  }

  async getAvailablePlans() {
    return this.deps.services.cloudFunctions.callFunction(
      "get-available-plans",
      {},
    );
  }

  getCurrentBillingSummary() {
    return this.readForAccount((session) =>
      this.deps.services.cloudFunctions.callFunction(
        "get-current-billing-summary",
        {},
        session,
      ),
    );
  }

  createBillingPortal() {
    return this.writeForAccount(({ accessToken }) =>
      this.deps.services.cloudFunctions.callFunction(
        "create-billing-portal",
        {},
        { accessToken },
      ),
    );
  }

  checkout(input: CheckoutInput) {
    return this.writeForAccount(({ accessToken }) =>
      this.deps.services.cloudFunctions.callFunction("checkout", input, {
        accessToken,
      }),
    );
  }

  // No session: the person who follows the link may not be signed in.
  openCheckoutLink(token: string) {
    return Effect.runPromise(this.openCheckoutLinkEffect(token));
  }

  getSavedCard() {
    return this.readForAccount((session) =>
      this.deps.services.cloudFunctions.callFunction(
        "get-saved-card",
        {},
        session,
      ),
    );
  }

  connectSelfHostedInstance(input: ConnectSelfHostedInstanceInput) {
    return this.writeForAccount(({ accessToken }) =>
      this.deps.services.cloudFunctions.callFunction(
        "connect-self-hosted-instance",
        input,
        { accessToken },
      ),
    );
  }

  /** The call belongs to the account that is signed in when it starts. */
  private accountCallEffect<Output>(
    call: (session: {
      accessToken: string;
      signal: AbortSignal;
    }) => Promise<Output>,
  ): Effect.Effect<Output, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { accessToken } = yield* cacheRead(() =>
        this.deps.services.auth.refreshIdToken(),
      );
      return yield* cacheRead((signal) => call({ accessToken, signal }));
    });
  }

  private readForAccount<Output>(
    read: (session: {
      accessToken: string;
      signal: AbortSignal;
    }) => Promise<Output>,
  ): Promise<Output> {
    return this.withRpcReadSignal((signal) =>
      runRpcRead(this.accountCallEffect(read), signal),
    );
  }

  /** Rule W: a purchase or another write finishes also when its caller stops. */
  private writeForAccount<Output>(
    write: (session: { accessToken: string }) => Promise<Output>,
  ): Promise<Output> {
    return Effect.runPromise(this.accountCallEffect(write));
  }

  private openCheckoutLinkEffect(token: string) {
    return Effect.tryPromise({
      try: () =>
        this.deps.services.cloudFunctions.callFunction("open-checkout-link", {
          token,
        }),
      catch: (error) => error,
    });
  }

  getModelCreditBalance() {
    return this.readForAccount(async (session) => {
      const { balance } = await this.deps.services.cloudFunctions.callFunction(
        "get-model-credit-balance",
        {},
        session,
      );
      return balance;
    });
  }

  getModelCreditActivity() {
    return this.readForAccount(async (session) => {
      const { activity } = await this.deps.services.cloudFunctions.callFunction(
        "get-model-credit-activity",
        {},
        session,
      );
      return activity;
    });
  }

  getOpenRouterCredentialStatus() {
    return this.readForAccount(async (session) => {
      const { credential } =
        await this.deps.services.cloudFunctions.callFunction(
          "get-openrouter-credential-status",
          {},
          session,
        );
      return credential;
    });
  }

  setOpenRouterCredential(apiKey: string) {
    return this.writeForAccount(async ({ accessToken }) => {
      const { credential } =
        await this.deps.services.cloudFunctions.callFunction(
          "set-openrouter-credential",
          { apiKey },
          { accessToken },
        );
      return credential;
    });
  }

  deleteOpenRouterCredential() {
    return this.writeForAccount(async ({ accessToken }) => {
      const { credential } =
        await this.deps.services.cloudFunctions.callFunction(
          "delete-openrouter-credential",
          {},
          { accessToken },
        );
      return credential;
    });
  }

  restoreIOSPurchase() {
    return this.writeForAccount(({ accessToken }) =>
      this.deps.services.cloudFunctions.callFunction(
        "restore-ios-purchase",
        {},
        { accessToken },
      ),
    );
  }

  syncMobilePurchase() {
    return this.writeForAccount(({ accessToken }) =>
      this.deps.services.cloudFunctions.callFunction(
        "sync-mobile-purchase",
        {},
        { accessToken },
      ),
    );
  }

  async openUpgradePage() {
    await this.deps.checkoutTabs.open(this.pricingUrl);
  }

  waitForCheckoutSuccess(context?: { tabId?: number }) {
    const originalTabId = context?.tabId;
    const { checkoutTabs } = this.deps;

    return this.withRpcReadEffect((signal) => {
      const wait = Effect.callback<number, unknown>((resume) => {
        const cleanup = () => {
          checkoutTabs.removeUpdateListener(listener);
          signal.removeEventListener("abort", onAbort);
        };
        const onAbort = () => {
          cleanup();
          resume(Effect.fail(signal.reason));
        };
        const listener = (tabId: number, changeInfo: { url?: string }) => {
          if (changeInfo.url?.startsWith(this.redirectUrl)) {
            cleanup();
            resume(Effect.succeed(tabId));
          }
        };
        signal.addEventListener("abort", onAbort, { once: true });
        try {
          checkoutTabs.addUpdateListener(listener);
        } catch (error) {
          signal.removeEventListener("abort", onAbort);
          resume(Effect.fail(error));
          return;
        }
        return Effect.sync(cleanup);
      });
      const tabAction = <T>(action: () => Promise<T>) =>
        Effect.tryPromise({
          try: () => {
            signal.throwIfAborted();
            return action();
          },
          catch: (error) => error,
        });
      return Effect.gen({ self: this }, function* () {
        const tabId = yield* wait;
        yield* tabAction(() => checkoutTabs.close(tabId));
        const [upgradeTab] = yield* tabAction(() =>
          checkoutTabs.findByUrl(this.pricingUrl),
        );
        const returnTabId = upgradeTab?.id ?? originalTabId;
        if (returnTabId != null) {
          yield* tabAction(() => checkoutTabs.activate(returnTabId));
        }
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            if (!signal.aborted) {
              this.deps.services.errorHandling.captureError(error, {
                context: "entitlements:wait-for-checkout-success",
                errorClass: "yellow",
              });
            }
          }),
        ),
      );
    });
  }
}
