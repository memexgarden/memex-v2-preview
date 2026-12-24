import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { TaskState } from "@app/common/features/core/logic/logic";
import { CHECKOUT_PATH } from "@/features/app-entry-points/types";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import { buildAuthRedirectPath } from "@/features/auth/types";
import { getPendingCheckoutVariantId } from "@/features/checkout-routing/utils/query-params";

interface CheckoutRouteLogicInputs {
  search: string;
}

type Deps = {
  bgModules: OptionsContextType["bgModules"];
  initialInputs: CheckoutRouteLogicInputs;
};

type State = {
  checkoutState: TaskState;
  checkoutError: string | null;
};

export class CheckoutRouteLogic extends Logic<Deps, State> {
  constructor(deps: Deps) {
    super({
      deps,
      initialState: {
        checkoutState: "pristine",
        checkoutError: null,
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    await this.startCheckout();
  }

  startCheckout = async (): Promise<void> => {
    const { signal } = this;
    await this.executeTask("checkout", () =>
      this.openCheckout(signal).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => this.reportCheckoutFailure(error)),
        ),
        // Rule W: a submitted checkout and its failure report finish also when the page closes.
        Effect.uninterruptible,
      ),
    );
  };

  private openCheckout(signal: AbortSignal): Effect.Effect<void, unknown> {
    const { auth, entitlements } = this.deps.bgModules;
    const { search } = this.currentInputs;
    return Effect.gen(function* () {
      const linkToken = yield* Effect.try({
        try: takeLinkToken,
        catch: (error) => error,
      });
      if (linkToken) {
        const link = yield* Effect.tryPromise({
          try: () => entitlements.openCheckoutLink(linkToken),
          catch: (error) => error,
        });
        if (signal.aborted) return;
        yield* openPage(link.checkoutUrl);
        return;
      }

      const variantId = getPendingCheckoutVariantId(search);
      if (!variantId) {
        return yield* Effect.fail(
          new Error("No plan was chosen for checkout."),
        );
      }
      const user = yield* Effect.tryPromise({
        try: () => auth.getCurrentAuthUser(),
        catch: (error) => error,
      });
      if (signal.aborted) return;
      if (user == null) {
        yield* openPage(
          buildAuthRedirectPath({
            pathname: CHECKOUT_PATH,
            checkoutVariantId: variantId,
          }),
        );
        return;
      }

      const result = yield* Effect.tryPromise({
        try: () => entitlements.checkout({ variantId }),
        catch: (error) => error,
      });
      if (result.status !== "payment_link" || !result.checkoutUrl) {
        return yield* Effect.fail(
          new Error("Stripe did not return a checkout page."),
        );
      }
      if (signal.aborted) return;
      yield* openPage(result.checkoutUrl);
    });
  }

  private reportCheckoutFailure(error: unknown): void {
    this.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: { context: "web checkout", errorClass: "red" },
    });
  }
}

/** Reads the token and keeps it out of the history and the Referer. */
function takeLinkToken(): string | null {
  const token = new URLSearchParams(window.location.hash.slice(1)).get("link");
  if (token) {
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${window.location.search}`,
    );
  }
  return token;
}

function openPage(url: string): Effect.Effect<void, unknown> {
  return Effect.try({
    try: () => window.location.assign(url),
    catch: (error) => error,
  });
}
