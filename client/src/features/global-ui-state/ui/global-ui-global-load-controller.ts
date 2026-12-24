import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { TaskName } from "@app/common/features/core/logic/logic";
import { cacheRead } from "@/features/core/utils/cache-read";
import type { ExtGlobalUIState } from "../types";
import { failOnThrow } from "../utils/fail-on-throw";
import type { GlobalUIPartDeps } from "./global-ui-host";

type GlobalUIGlobalLoadControllerDeps = Pick<
  GlobalUIPartDeps,
  | "bootstrapCurrentUserState"
  | "closedViewUpdates"
  | "executeTask"
  | "getSignal"
  | "getState"
  | "isDeferredBootBundleReleased"
  | "loadLibraryResourcesIntoGlobalCache"
  | "loadPersistedUIState"
  | "markDeferredLibraryResourcesPending"
  | "plugins"
  | "releaseDeferredBootBundle"
  | "reportContentProcessingError"
  | "replaceLibraryResourceLoadState"
  | "restartRpcServer"
  | "services"
  | "setupBackgroundListeners"
  | "setupEscapeListener"
  | "setupMobileDashboardBackListener"
  | "setupMobileShellThemeListener"
  | "setupResizeListener"
  | "setupSystemThemeListener"
  | "setupVisibilityListener"
  | "shouldDeferInitialBootBundle"
  | "syncMobileThemeToNative"
>;

/**
 * Runs the global state load: the user bootstrap, the stored preferences,
 * the listeners, the plugin loads and the library resources. A forced
 * refresh during a load runs again after it.
 */
export class GlobalUIGlobalLoadController {
  constructor(private readonly deps: GlobalUIGlobalLoadControllerDeps) {}

  private get state() {
    return this.deps.getState();
  }

  private get signal() {
    return this.deps.getSignal();
  }

  private globalUIReady = false;
  private globalRefreshQueued = false;

  /** A close drops the queued refresh: the next open loads all state. */
  cleanUp(): void {
    this.globalRefreshQueued = false;
  }

  refreshGlobalState = (options: { force?: boolean } = {}): Promise<void> =>
    runBoundaryEffect(this.refreshEffect(options));

  private refreshEffect(options: {
    force?: boolean;
  }): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { signal } = this;
      if (signal.aborted) return;
      this.deps.closedViewUpdates.applyWaiting();
      if (this.state.loadState === "running") {
        if (options.force) this.globalRefreshQueued = true;
        return;
      }
      // A running load returned above.
      if (!options.force && this.state.loadState === "success") {
        return;
      }

      const shouldDeferBootBundle =
        !options.force && this.deps.shouldDeferInitialBootBundle();
      let initializationError: unknown;
      yield* cacheRead(() =>
        this.deps.executeTask("load" as TaskName<ExtGlobalUIState>, () =>
          failOnThrow(this.loadGlobalState(shouldDeferBootBundle)).pipe(
            Effect.tapError((error) =>
              Effect.sync(() => {
                initializationError = error;
                // A failure before the library load started leaves the tags
                // and views without a load; end them in `error`.
                this.deps.replaceLibraryResourceLoadState(
                  ["pristine"],
                  "error",
                );
              }),
            ),
          ),
        ),
      );
      if (this.globalRefreshQueued && !signal.aborted) {
        this.globalRefreshQueued = false;
        return yield* this.refreshEffect({ force: true });
      }
      if (initializationError) return yield* Effect.fail(initializationError);
    });
  }

  private loadGlobalState(
    shouldDeferBootBundle: boolean,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { signal } = this;
      this.deps.restartRpcServer();
      // The dashboard shows while this load runs, so its events,
      // Escape and resize are handled from the start.
      this.deps.setupBackgroundListeners();
      this.deps.setupEscapeListener();
      this.deps.setupResizeListener();
      this.deps.setupVisibilityListener();
      this.deps.setupMobileDashboardBackListener();

      const [userLoad] = yield* Effect.all(
        [
          // A failed user read does not stop the read of the theme.
          Effect.result(
            cacheRead(() =>
              this.deps.bootstrapCurrentUserState({
                hasAuthSession: true,
                deferBootBundle: shouldDeferBootBundle,
              }),
            ),
          ),
          // The theme listeners act on the stored theme preference, so
          // they start once it is read.
          cacheRead(() => this.deps.loadPersistedUIState()).pipe(
            Effect.map(() => {
              if (signal.aborted) return;
              this.deps.setupSystemThemeListener();
              this.deps.setupMobileShellThemeListener();
            }),
          ),
        ],
        { concurrency: "unbounded" },
      );
      yield* Effect.fromResult(userLoad);
      if (signal.aborted) return;

      void this.deps.plugins.onboarding
        .refreshForCurrentPage()
        .catch((error) => {
          if (!signal.aborted) {
            this.deps.services.logger.error(
              "Failed to initialize onboarding plugin",
              { error },
            );
          }
        });
      void this.deps.plugins.highlightAnchoring
        .rerenderHighlightsForCurrentState()
        .catch((error) => {
          if (!signal.aborted) {
            this.deps.services.logger.error(
              "Failed to initialize highlight anchoring plugin",
              { error },
            );
          }
        });

      // loadLibraryResourcesIntoGlobalCache reports a failed load
      // and ends both load states in `error`. When deferring until
      // initial search settles, wait for releaseDeferredBootBundle().
      if (
        shouldDeferBootBundle &&
        !this.deps.isDeferredBootBundleReleased() &&
        this.state.user != null
      ) {
        this.deps.markDeferredLibraryResourcesPending();
      } else {
        if (shouldDeferBootBundle && this.state.user == null) {
          this.deps.releaseDeferredBootBundle();
        }
        void this.deps.loadLibraryResourcesIntoGlobalCache().catch((error) => {
          if (!signal.aborted) {
            this.deps.services.logger.error(
              "Failed to initialize library resources",
              { error },
            );
          }
        });
      }

      yield* cacheRead(() => this.deps.plugins.settings.loadSettings());
      if (signal.aborted) return;

      this.deps.syncMobileThemeToNative(
        this.state.colorTheme,
        this.state.colorThemePreference,
      );
      this.globalUIReady = true;
    });
  }

  /** Runs the first global state load when the Logic initializes. */
  initializeGlobalState = (): Promise<void> => {
    const { signal } = this;
    return runBoundaryEffect(
      failOnThrow(this.refreshEffect({})).pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            if (signal.aborted) return;
            this.deps.reportContentProcessingError(
              error,
              "global-ui-state:initialize",
            );
          }),
        ),
      ),
    );
  };
}
