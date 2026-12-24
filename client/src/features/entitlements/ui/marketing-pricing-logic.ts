import { Deferred, Effect, Exit } from "effect";
import { combineSignals } from "@app/common/features/core/utils/combine-signals";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import { Logic } from "@app/common/features/core/logic/logic";
import type { TaskState } from "@app/common/features/core/logic/logic";
import type { UsageEntitlement } from "@app/common/features/entitlements/storage/types";
import type { AuthBackgroundRemoteInterface } from "@/features/auth/logic/types";
import {
  resolveWebsiteStartFreePath,
  resolveWebsiteUpgradePath,
} from "../utils/website-pricing-routing";
import { scheduleAfterIdle } from "@/features/core/utils/schedule-after-idle";
import type { ErrorHandlingServiceInterface } from "@/features/error-handling/services/types";

export const BOOK_CALL_URL = "https://calendly.com/hello-olivers/30min";

declare global {
  interface Window {
    Calendly?: { initPopupWidget: (options: { url: string }) => void };
  }
}

interface Props {
  preloadSupportChat?: boolean;
  onCompletePricing?: () => Promise<void>;
  getAuthenticatedEntitlements?: () => Promise<UsageEntitlement | null>;
}

type PricingAuth = Pick<AuthBackgroundRemoteInterface, "getCurrentAuthUser">;

type EntitlementsResult = Awaited<
  ReturnType<NonNullable<Props["getAuthenticatedEntitlements"]>>
> | null;

/** The support chat of the help feature, which the website entry supplies. */
export interface PricingSupportChat {
  prepare(
    logger: LoggerServiceInterface,
    signal: AbortSignal,
    background: boolean,
  ): Promise<(() => void) | null>;
  toggle(logger: LoggerServiceInterface): Promise<void>;
  notifyUnavailable(): void;
}

type Deps = {
  auth: PricingAuth;
  supportChat: PricingSupportChat;
  errorHandling?: Pick<ErrorHandlingServiceInterface, "captureError">;
  services: { logger: LoggerServiceInterface };
  initialInputs: Props;
};

export class MarketingPricingLogic extends Logic<
  Deps,
  {
    createCheckoutState: TaskState;
    createCheckoutError: string | null;
    getEntitlementsState: TaskState;
    getEntitlementsError: string | null;
    startFreeState: TaskState;
    startFreeError: string | null;
    preloadSupportChatState: TaskState;
    preloadSupportChatError: string | null;
    openSupportChatState: TaskState;
    openSupportChatError: string | null;
  }
> {
  private entitlementsRequest: Promise<EntitlementsResult> | null = null;
  private supportChat:
    | { kind: "ready"; toggle: () => void }
    | { kind: "pending"; deferred: Deferred.Deferred<(() => void) | null> }
    | null = null;

  constructor(deps: Deps) {
    super({
      deps,

      initialState: {
        createCheckoutState: "pristine",
        createCheckoutError: null,
        getEntitlementsState: "pristine",
        getEntitlementsError: null,
        startFreeState: "pristine",
        startFreeError: null,
        preloadSupportChatState: "pristine",
        preloadSupportChatError: null,
        openSupportChatState: "pristine",
        openSupportChatError: null,
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    if (!this.currentInputs.preloadSupportChat || typeof window === "undefined")
      return;
    const schedule = () => {
      const cancel = scheduleAfterIdle(() => {
        if (!this.signal.aborted && !this.supportChat) {
          void this.executeTask("preloadSupportChat", () =>
            Effect.asVoid(this.prepareChatEffect(true)),
          );
        }
      });
      this.signal.addEventListener("abort", cancel, { once: true });
    };
    if (document.readyState === "complete") schedule();
    else
      window.addEventListener("load", schedule, {
        once: true,
        signal: this.signal,
      });
  }

  private prepareChatEffect(
    background: boolean,
  ): Effect.Effect<(() => void) | null> {
    return Effect.gen({ self: this }, function* () {
      const { signal } = this;
      const current = this.supportChat;
      if (current?.kind === "ready") return current.toggle;
      if (current?.kind === "pending") {
        return yield* Deferred.await(current.deferred);
      }
      const deferred = yield* Deferred.make<(() => void) | null>();
      const pending = { kind: "pending" as const, deferred };
      this.supportChat = pending;
      const settle = (value: (() => void) | null) =>
        Effect.sync(() => {
          if (this.supportChat !== pending) return;
          this.supportChat =
            value && !signal.aborted ? { kind: "ready", toggle: value } : null;
        }).pipe(Effect.andThen(Deferred.succeed(deferred, value)));
      return yield* Effect.tryPromise({
        try: (requestSignal) =>
          this.deps.supportChat.prepare(
            this.deps.services.logger,
            combineSignals(signal, requestSignal),
            background,
          ),
        catch: (error) => error,
      }).pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            if (!signal.aborted) {
              this.deps.errorHandling?.captureError(error, {
                context: "Prepare landing page support chat",
                errorClass: "red",
              });
            }
            return null;
          }),
        ),
        Effect.onExit((exit) =>
          settle(Exit.isSuccess(exit) ? exit.value : null),
        ),
      );
    });
  }

  handleCreateCheckout = async ({
    variantId,
  }: {
    productId?: string | number;
    variantId: string;
  }) => {
    if (typeof window === "undefined") {
      return {};
    }

    window.location.assign(resolveWebsiteUpgradePath(variantId));
    return {};
  };

  handleStartFree = async () => {
    if (typeof window === "undefined") {
      return;
    }

    let failure: { error: unknown } | undefined;
    await this.executeTask("startFree", () =>
      Effect.gen({ self: this }, function* () {
        yield* Effect.tryPromise({
          try: () => Promise.resolve(this.currentInputs.onCompletePricing?.()),
          catch: (error) => error,
        });
        yield* Effect.try({
          try: () => window.location.assign(resolveWebsiteStartFreePath()),
          catch: (error) => error,
        });
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            failure = { error };
          }),
        ),
      ),
    );
    if (failure) throw failure.error;
  };

  handleGetEntitlements = (): Promise<EntitlementsResult> => {
    if (this.entitlementsRequest) {
      return this.entitlementsRequest;
    }
    this.entitlementsRequest = this.getEntitlements().finally(() => {
      this.entitlementsRequest = null;
    });
    return this.entitlementsRequest;
  };

  private async getEntitlements(): Promise<EntitlementsResult> {
    if (
      this.signal.aborted ||
      !this.currentInputs.getAuthenticatedEntitlements
    ) {
      return null;
    }

    const signal = this.signal;
    let result: EntitlementsResult = null;
    let failure: { error: unknown } | undefined;
    await this.executeTask("getEntitlements", () =>
      Effect.gen({ self: this }, function* () {
        const user = yield* Effect.tryPromise({
          try: () => this.deps.auth.getCurrentAuthUser(),
          catch: (error) => error,
        });
        if (signal.aborted || user == null) return;
        result = yield* Effect.tryPromise({
          try: async () =>
            (await this.currentInputs.getAuthenticatedEntitlements?.()) ?? null,
          catch: (error) => error,
        });
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            failure = { error };
          }),
        ),
      ),
    );
    if (failure) throw failure.error;
    return result;
  }

  handleBookCall = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (
      !window.Calendly ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    event.preventDefault();
    window.Calendly.initPopupWidget({ url: BOOK_CALL_URL });
  };

  handleHelpClick = (): Promise<void> =>
    this.executeTask("openSupportChat", () => this.openSupportChatEffect());

  private openSupportChatEffect(): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { signal } = this;
      if (!this.currentInputs.preloadSupportChat) {
        yield* Effect.tryPromise({
          try: () => this.deps.supportChat.toggle(this.deps.services.logger),
          catch: (error) => error,
        }).pipe(
          Effect.tapError((error) =>
            Effect.sync(() => {
              if (signal.aborted) return;
              this.deps.errorHandling?.captureError(error, {
                context: "Open support chat",
                errorClass: "red",
              });
              this.deps.services.logger.error("Failed to open support chat", {
                error,
              });
            }),
          ),
        );
        return;
      }
      const toggle = yield* this.prepareChatEffect(false);
      if (signal.aborted) return;
      if (toggle) toggle();
      else this.deps.supportChat.notifyUnavailable();
    });
  }
}
