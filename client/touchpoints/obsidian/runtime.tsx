import { Notice } from "obsidian";
import { Deferred, Effect, Exit, Scope } from "effect";
import { ConsoleLoggerService } from "@app/common/features/core/services/console-logger-service";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import {
  UIFrontendAppProvider,
  disposeUIFrontendRuntime,
} from "@/features/core/live/ui/frontend-app-runtime";
import { useSyncExternalStore, type FC, type PropsWithChildren } from "react";
import { useLogic } from "@/features/core/logic/use-logic";
import type { ObsidianSidebarBridgeServiceInterface } from "@/features/obsidian/types";
import { ObsidianRuntimeViewLogic } from "@/features/obsidian/ui/obsidian-runtime-view-logic";
import { MemexThemeProvider } from "@/features/ui-theme/ui/memex-theme-provider";
import { FontLoader } from "@/features/ui-theme/ui/font-loader";
import type {
  AuthSessionPayload,
  OAuthProviderId,
} from "@app/common/features/auth/services/types";
import { setupWebPlatformContext } from "../web/web-platform-setup";
import { OverlayProvider } from "@/features/in-page-ui/ui/overlay-provider";
import {
  getObsidianHostedAuthUrl,
  OBSIDIAN_SIGN_IN_QUERY_PARAM,
} from "@/features/obsidian/utils/sidebar-iframe-bridge";
import type { ObsidianPendingSignInInterface } from "./obsidian-pending-sign-in-logic";
import type { ObsidianExternalUrlServiceInterface } from "@/features/obsidian/services/types";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import {
  ExtUIContext,
  createContextValue,
} from "@/features/core/live/ui/context-provider";
import type { UITheme } from "@/features/ui-theme/utils/ui-theme-bootstrap";
import { OBSIDIAN_INLINE_RESULT_CARD_ICONS } from "./inline-result-card-icons";
import { isScopeClosed, runObsidianEffect } from "./obsidian-resource-scope";

export interface ObsidianRuntimeContextValue extends Omit<
  OptionsContextType,
  "globalState"
> {
  globalState: OptionsContextType["globalLogic"]["state"];
}

export interface ObsidianRuntimeOptions {
  externalUrls: ObsidianExternalUrlServiceInterface;
  pendingSignIn: ObsidianPendingSignInInterface;
  sidebarBaseUrl: string;
  sidebarBridge: ObsidianSidebarBridgeServiceInterface;
  resolveRuntimeUrl?: (path: string) => string | null;
  initialTheme?: UITheme;
  setupContext?: () => Promise<OptionsContextType>;
  disposeContext?: (context: OptionsContextType) => void;
}

export class ObsidianRuntime {
  readonly logger: LoggerServiceInterface = new ConsoleLoggerService({
    minLevel: "debug",
  });
  private runtimeScope: Scope.Closeable | null = null;
  private contextDeferred: Deferred.Deferred<
    OptionsContextType,
    unknown
  > | null = null;
  private context: OptionsContextType | null = null;
  private contextValue: ObsidianRuntimeContextValue | null = null;
  private stateListeners = new Set<() => void>();
  private hostTheme: UITheme;
  private hasReportedSessionFailure = false;
  readonly externalUrls: ObsidianExternalUrlServiceInterface;

  constructor(private readonly options: ObsidianRuntimeOptions) {
    this.externalUrls = options.externalUrls;
    this.hostTheme = options.initialTheme ?? "dark";
  }

  get sidebarBaseUrl(): string {
    return this.options.sidebarBaseUrl;
  }

  get sidebarBridge(): ObsidianSidebarBridgeServiceInterface {
    return this.options.sidebarBridge;
  }

  ensureContextEffect(
    signal?: AbortSignal,
  ): Effect.Effect<OptionsContextType, unknown> {
    return Effect.suspend(() => {
      if (signal?.aborted) return Effect.interrupt;
      if (this.context != null) {
        return Effect.succeed(this.context);
      }
      if (this.contextDeferred != null) {
        return Deferred.await(this.contextDeferred);
      }

      const scope = (this.runtimeScope ??= Scope.makeUnsafe());
      const deferred = Deferred.makeUnsafe<OptionsContextType, unknown>();
      this.contextDeferred = deferred;

      const load = this.createContextEffect(scope, deferred).pipe(
        Effect.onExit((exit) =>
          Effect.sync(() => {
            if (Exit.isFailure(exit) && this.contextDeferred === deferred) {
              this.contextDeferred = null;
            }
          }),
        ),
        Deferred.into(deferred),
      );

      // Fork into the runtime scope so closing one pane keeps shared
      // initialization running until the plugin unloads.
      return Effect.forkIn(load, scope, { startImmediately: true }).pipe(
        Effect.andThen(Deferred.await(deferred)),
      );
    });
  }

  ensureContext(): Promise<OptionsContextType> {
    return runObsidianEffect(this.ensureContextEffect());
  }

  private createContextEffect(
    scope: Scope.Closeable,
    deferred: Deferred.Deferred<OptionsContextType, unknown>,
  ): Effect.Effect<OptionsContextType, unknown> {
    return Effect.gen({ self: this }, function* () {
      const disposeContext =
        this.options.disposeContext ?? disposeUIFrontendRuntime;
      const releaseContext = (context: OptionsContextType) =>
        Effect.tryPromise({
          try: async () => {
            disposeContext(context);
            await context.globalLogic.cleanup();
          },
          catch: () => undefined,
        }).pipe(Effect.ignore);

      const context = yield* Effect.tryPromise({
        try: (signal) =>
          (this.options.setupContext != null
            ? this.options.setupContext()
            : setupWebPlatformContext({
                disableExtensionAuthSync: true,
                disableSystemThemeDetection: true,
                disablePersistedThemeBootstrap: true,
                disableDocumentThemeBootstrap: true,
                initialTheme: this.hostTheme,
                resolveRuntimeUrl: this.options.resolveRuntimeUrl,
                inlineIcons: OBSIDIAN_INLINE_RESULT_CARD_ICONS,
              })
          ).then(async (resolved) => {
            // setupWebPlatformContext cannot cancel mid-flight; release late results on dispose.
            if (
              signal.aborted ||
              isScopeClosed(scope) ||
              this.contextDeferred !== deferred
            ) {
              disposeContext(resolved);
              await resolved.globalLogic.cleanup().catch(() => undefined);
              throw signal.reason ?? new Error("Obsidian runtime disposed");
            }
            return resolved;
          }),
        catch: (error) => error,
      });

      if (isScopeClosed(scope) || this.contextDeferred !== deferred) {
        yield* releaseContext(context);
        return yield* Effect.interrupt;
      }

      yield* Effect.tryPromise({
        try: () => context.globalLogic.initialize(),
        catch: (error) => error,
      }).pipe(Effect.onError(() => releaseContext(context)));

      if (isScopeClosed(scope) || this.contextDeferred !== deferred) {
        yield* releaseContext(context);
        return yield* Effect.interrupt;
      }

      this.applyHostColorThemeToContext(context);
      const unsubscribe = context.globalLogic.subscribe(() => {
        for (const listener of this.stateListeners) {
          listener();
        }
      });
      yield* Scope.addFinalizer(
        scope,
        Effect.sync(() => {
          unsubscribe();
          if (this.context === context) {
            this.context = null;
            this.contextValue = null;
          }
        }).pipe(Effect.andThen(releaseContext(context))),
      );
      this.context = context;
      return context;
    });
  }

  private applyHostColorThemeToContext(context: OptionsContextType): void {
    context.globalLogic.applyHostColorTheme(this.hostTheme);
  }

  getContextValue(): ObsidianRuntimeContextValue {
    if (this.context == null) {
      throw new Error("Obsidian runtime has not been initialized");
    }

    if (this.contextValue == null) {
      this.contextValue = createContextValue({
        services: this.context.services,
        bgModules: this.context.bgModules,
        globalLogic: this.context.globalLogic,
        events: this.context.events,
        uiCapabilities: this.context.uiCapabilities,
      }) as ObsidianRuntimeContextValue;
    }
    return this.contextValue;
  }

  subscribeState(listener: () => void): () => void {
    this.stateListeners.add(listener);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  getStateSnapshot(): OptionsContextType["globalLogic"]["state"] {
    if (this.context == null) {
      throw new Error("Obsidian runtime has not been initialized");
    }
    return this.context.globalLogic.state;
  }

  setHostColorTheme(theme: UITheme): void {
    this.hostTheme = theme;
    if (this.context == null) {
      return;
    }

    this.applyHostColorThemeToContext(this.context);
  }

  async startOAuthLogin(): Promise<string | null> {
    return getObsidianHostedAuthUrl({
      baseUrl: this.sidebarBaseUrl,
      signInId: this.options.pendingSignIn.start(),
    });
  }

  completeOAuthFromCallbackUrlEffect(
    callbackUrl: string,
    provider: OAuthProviderId = "google",
  ): Effect.Effect<void, unknown> {
    return Effect.suspend(() => {
      if (
        !this.options.pendingSignIn.take(
          new URL(callbackUrl).searchParams.get(OBSIDIAN_SIGN_IN_QUERY_PARAM),
        )
      ) {
        return Effect.fail(
          new Error(
            "This sign-in was not started from Obsidian, or it expired. Start the login again.",
          ),
        );
      }
      // Rule W: accepted OAuth session completion finishes cleanly.
      return Effect.uninterruptible(
        Effect.gen({ self: this }, function* () {
          const context = yield* this.ensureContextEffect();
          yield* Effect.tryPromise({
            try: () =>
              context.bgModules.auth.completeOAuthFromCallbackUrl(
                callbackUrl,
                provider,
              ),
            catch: (error) => error,
          });
          yield* Effect.tryPromise({
            try: () => context.bgModules.auth.confirmAuth(),
            catch: (error) => error,
          });
        }),
      );
    });
  }

  completeOAuthFromCallbackUrl(
    callbackUrl: string,
    provider: OAuthProviderId = "google",
  ): Promise<void> {
    return runObsidianEffect(
      this.completeOAuthFromCallbackUrlEffect(callbackUrl, provider),
    );
  }

  reportSidebarError(error: unknown, context: string): Notice {
    this.context?.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: { context, errorClass: "red" },
    });
    return new Notice(context);
  }

  /**
   * Reads the session for a sidebar page. Null means that the person is signed
   * out. Undefined means that the read failed, which must not sign a page out.
   */
  getAuthSessionEffect(
    signal?: AbortSignal,
  ): Effect.Effect<AuthSessionPayload | null | undefined, unknown> {
    return Effect.gen({ self: this }, function* () {
      const context = yield* this.ensureContextEffect(signal);
      if (signal?.aborted) return yield* Effect.interrupt;
      return yield* Effect.tryPromise({
        try: () => context.bgModules.auth.refreshIdToken(),
        catch: (error) => error,
      }).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            this.hasReportedSessionFailure = false;
          }),
        ),
        Effect.catch((error) =>
          Effect.sync(() => {
            const { hasAuthSession } = context.globalLogic.state;
            // The read also rejects for a signed-out person.
            if (hasAuthSession === false) return null;
            // Each state change reads again, so one failure reports once.
            if (
              hasAuthSession === true &&
              !signal?.aborted &&
              !this.hasReportedSessionFailure
            ) {
              this.hasReportedSessionFailure = true;
              this.reportSidebarError(
                error,
                "Memex could not refresh the sidebar session.",
              );
            }
            return undefined;
          }),
        ),
      );
    });
  }

  getAuthSession(): Promise<AuthSessionPayload | null | undefined> {
    return runObsidianEffect(this.getAuthSessionEffect());
  }

  disposeEffect(): Effect.Effect<void> {
    return Effect.suspend(() => {
      const scope = this.runtimeScope;
      this.runtimeScope = null;
      this.contextDeferred = null;
      this.stateListeners.clear();
      if (scope == null) {
        this.context = null;
        this.contextValue = null;
        return Effect.void;
      }
      return Scope.close(scope, Exit.void).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            this.context = null;
            this.contextValue = null;
          }),
        ),
      );
    });
  }

  dispose(): Promise<void> {
    return runObsidianEffect(this.disposeEffect());
  }
}

const ObsidianRuntimeContent: FC<
  PropsWithChildren<{
    runtime: ObsidianRuntime;
    isolationRoot?: ShadowRoot;
  }>
> = ({ runtime, isolationRoot, children }) => {
  const { logic } = useLogic({
    LogicClass: ObsidianRuntimeViewLogic,
    deps: { runtime },
  });
  const colorTheme = useSyncExternalStore(
    logic.subscribeRuntime,
    logic.getColorTheme,
  );
  const runtimeContext = runtime.getContextValue();
  const contextValue = createContextValue({
    services: runtimeContext.services,
    bgModules: runtimeContext.bgModules,
    globalLogic: runtimeContext.globalLogic,
    events: runtimeContext.events,
    uiCapabilities: runtimeContext.uiCapabilities,
    shadowRoot: isolationRoot,
  });

  const content = (
    <MemexThemeProvider
      theme={colorTheme}
      defaultTheme="dark"
      iconsService={runtimeContext.services.icons}
      cssVariableTarget={isolationRoot}
    >
      <FontLoader />
      <ExtUIContext.Provider value={contextValue}>
        <OverlayProvider>{children}</OverlayProvider>
      </ExtUIContext.Provider>
    </MemexThemeProvider>
  );

  return content;
};

export const ObsidianRuntimeProvider: typeof ObsidianRuntimeContent = (
  props,
) => (
  <UIFrontendAppProvider context={props.runtime.getContextValue()}>
    <ObsidianRuntimeContent {...props} />
  </UIFrontendAppProvider>
);
