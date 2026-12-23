import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import { hasMemexExtensionInjection } from "@/features/core/utils/has-extension-injection";
import {
  preloadAccountMenu,
  preloadAgentChatView,
  preloadSearchComponent,
} from "@/features/core/live/ui/app-ui-capabilities";
import type {
  AccountMenuVariant,
  useUICapabilities,
} from "@/features/core/live/ui/ui-capabilities";
import type { KindleDashboardImportModule } from "@/features/kindle-import/types";
import { AccountChangedError } from "@/features/core/utils/require-current-account";
import type { getDashboardLoadBenchmark } from "@/features/core/utils/dashboard-load-benchmark";
import { preloadResultCardModulesInBackground } from "@/features/core/live/ui/lazy-ui-modules";
import { scheduleAfterIdle } from "@/features/core/utils/schedule-after-idle";
import type { ColumnType } from "../utils/dashboard-persisted-layout";
import type { DashboardInnerProps } from "../types";
import {
  ensureMemexInstalledMarker,
  getExtensionInjectionObserverTargets,
  mutationsIncludeExtensionInjectionMarker,
} from "../utils/extension-injection-marker";

type KindleImportCapability = ReturnType<
  typeof useUICapabilities
>["kindleImport"];
type PreparedKindleDashboardImport = Awaited<
  ReturnType<KindleDashboardImportModule["prepareDashboardImport"]>
>;

export interface DashboardBootInputs {
  props: DashboardInnerProps;
  userId: string | undefined;
  kindleImport: KindleImportCapability;
  benchmark: ReturnType<typeof getDashboardLoadBenchmark>;
  initialColumns: ColumnType[];
  isSearchActive: boolean;
  /** The account menu this layout can open; null where the dashboard shows none. */
  accountMenuVariant: AccountMenuVariant | null;
}

export interface DashboardBootState {
  hasInstalledExtension: boolean;
  /** True after the first animation frame has painted, so background sidebar hosts can activate without adding a pre-paint commit. */
  hasCompletedFirstFrame: boolean;
  /** The entities of the Kindle import, shown in the search column. */
  kindleImportContentEntitySet: { key?: string; ids: string[] } | undefined;
}

/**
 * Work the dashboard does once it is shown: the Kindle import an auth
 * redirect asked for, extension detection, load timing, and post-first-load
 * preloading of the settings and account menu chunks. The support chat loads
 * only when the person opens it.
 */
export class DashboardBootLogic extends Logic<
  { initialInputs: DashboardBootInputs },
  DashboardBootState
> {
  private hasStartedKindleImport = false;
  private hasPreloadedSettingsUI = false;
  private hasScheduledResultCardPreload = false;
  private readonly resultCardPreload = new AbortController();
  private cancelSettingsPreloadIdle: (() => void) | null = null;

  constructor(deps: { initialInputs: DashboardBootInputs }) {
    super({
      deps,
      initialState: {
        hasInstalledExtension: hasMemexExtensionInjection(),
        hasCompletedFirstFrame: false,
        kindleImportContentEntitySet: undefined,
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    if (!this.currentInputs.initialColumns.includes("search")) {
      this.currentInputs.props.globalLogic.releaseDeferredBootBundle();
    }
    this.markFirstFrame();
    this.startKindleAuthIntentImport();
    this.watchExtensionInstall();
  }

  protected onInputsChange(previous: DashboardBootInputs): void {
    const inputs = this.currentInputs;
    if (inputs.isSearchActive) {
      this.resultCardPreload.abort();
    }
    if (
      previous.userId !== inputs.userId ||
      previous.kindleImport !== inputs.kindleImport
    ) {
      this.startKindleAuthIntentImport();
    }
    if (previous.userId !== inputs.userId) {
      this.scheduleSettingsPreloadIfReady();
      this.scheduleResultCardPreloadIfNoSearch();
    }
    // After the idle preload, a layout change shows the other menu version.
    if (
      previous.accountMenuVariant !== inputs.accountMenuVariant &&
      this.hasPreloadedSettingsUI
    ) {
      this.preloadShownAccountMenu();
    }
  }

  protected async onCleanup(): Promise<void> {
    this.resultCardPreload.abort();
    this.currentInputs.props.globalLogic.releaseDeferredBootBundle();
    this.cancelSettingsPreloadIdle?.();
    this.cancelSettingsPreloadIdle = null;
  }

  private markFirstFrame(): void {
    const benchmark = this.currentInputs.benchmark;
    benchmark?.mark("dashboard:component-mounted");
    const initialColumns = this.currentInputs.initialColumns;
    const surfacePreloads: Promise<unknown>[] = [];
    if (initialColumns.includes("search")) {
      surfacePreloads.push(preloadSearchComponent().catch(() => {}));
    }
    if (initialColumns.includes("agent-chat")) {
      surfacePreloads.push(
        import(".")
          .then((m) => m.preloadDashboardAIChatRouteSurface())
          .catch(() => {}),
        preloadAgentChatView().catch(() => {}),
      );
    }
    let isCancelled = false;
    let frameId: number | null = null;
    let readyTimer: ReturnType<typeof setTimeout> | null = null;
    let readyFrameId: number | null = null;
    let didMarkFirstFrame = false;
    const scheduleReadyPost = () => {
      if (isCancelled) return;
      readyFrameId = window.requestAnimationFrame(() => {
        readyFrameId = null;
        readyTimer = setTimeout(() => {
          readyTimer = null;
          if (!isCancelled) {
            this.currentInputs.props.uiCapabilities.dashboard.postWebViewReady();
          }
        }, 0);
      });
    };
    frameId = window.requestAnimationFrame(() => {
      frameId = null;
      didMarkFirstFrame = true;
      benchmark?.mark("dashboard:first-frame");
      benchmark?.flush("dashboard-first-frame");
      this.setState({ hasCompletedFirstFrame: true });
      this.scheduleSettingsPreloadIfReady();
      this.scheduleResultCardPreloadIfNoSearch();
    });
    void Promise.all(surfacePreloads).then(() => {
      if (isCancelled) return;
      if (didMarkFirstFrame) {
        scheduleReadyPost();
      } else {
        readyFrameId = window.requestAnimationFrame(() => {
          readyFrameId = null;
          readyTimer = setTimeout(() => {
            readyTimer = null;
            if (!isCancelled) {
              this.currentInputs.props.uiCapabilities.dashboard.postWebViewReady();
            }
          }, 0);
        });
      }
    });
    this.registerCleanup(() => {
      isCancelled = true;
      if (frameId != null) {
        window.cancelAnimationFrame(frameId);
        frameId = null;
      }
      if (readyFrameId != null) {
        window.cancelAnimationFrame(readyFrameId);
        readyFrameId = null;
      }
      if (readyTimer != null) {
        clearTimeout(readyTimer);
        readyTimer = null;
      }
    });
  }

  private scheduleResultCardPreloadIfNoSearch(): void {
    const { props, initialColumns, isSearchActive, userId } =
      this.currentInputs;
    if (
      this.hasScheduledResultCardPreload ||
      !this.state.hasCompletedFirstFrame ||
      initialColumns.includes("search") ||
      isSearchActive ||
      props.shouldStartActionBarOnly ||
      userId == null ||
      this.resultCardPreload.signal.aborted
    ) {
      return;
    }
    this.hasScheduledResultCardPreload = true;
    void preloadResultCardModulesInBackground({
      signal: this.resultCardPreload.signal,
      deviceInfo: props.deviceInfo,
      onError: (error, context) =>
        props.bgModules.errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: { context, errorClass: "yellow" },
        }),
    });
  }

  /** Warms the settings shell and account menu chunks at the post-first-load idle stage so opening them avoids a cold network fetch. */
  private scheduleSettingsPreloadIfReady(): void {
    if (
      this.hasPreloadedSettingsUI ||
      this.cancelSettingsPreloadIdle != null ||
      !this.state.hasCompletedFirstFrame ||
      this.currentInputs.userId == null
    ) {
      return;
    }
    this.cancelSettingsPreloadIdle = scheduleAfterIdle(() => {
      this.cancelSettingsPreloadIdle = null;
      if (this.signal.aborted || this.currentInputs.userId == null) {
        return;
      }
      this.hasPreloadedSettingsUI = true;
      const { bgModules, uiCapabilities } = this.currentInputs.props;
      uiCapabilities.dashboard.preloadSettings(bgModules.errorHandling);
      this.preloadShownAccountMenu();
    });
  }

  /** A failed load shows in the menu, which captures it and offers a retry. */
  private preloadShownAccountMenu(): void {
    const variant = this.currentInputs.accountMenuVariant;
    if (variant != null) void preloadAccountMenu(variant);
  }

  private startKindleAuthIntentImport(): void {
    const { props, kindleImport } = this.currentInputs;
    if (
      this.hasStartedKindleImport ||
      typeof window === "undefined" ||
      !kindleImport.isAuthIntent(window.location.search) ||
      props.globalLogic.state.user?.id == null
    ) {
      return;
    }
    this.hasStartedKindleImport = true;
    const emit = (errorCategory: "red" | "yellow", message: string) => {
      props.events.emitDetached({
        type: "showError",
        errorCategory,
        message,
      });
    };
    const markImportEntities = (
      dashboardImport: KindleDashboardImportModule,
      preparedImport: PreparedKindleDashboardImport,
      params: {
        state?: "saving" | "error";
        error?: string;
      },
    ) => {
      props.globalLogic.addContentEntitiesToCache(
        dashboardImport.updateDashboardImportContentEntitySaveState({
          contentEntitiesById: props.globalLogic.state.contentEntities,
          importContentEntityIds: preparedImport.importContentEntityIds,
          state: params.state,
          error: params.error,
        }),
      );
    };
    void Effect.runPromise(
      this.runKindleAuthIntentImport({
        markImportEntities,
        emit,
      }),
    );
  }

  /**
   * Saves the Kindle import stored before the auth redirect, for the account
   * that is signed in at the start.
   */
  private runKindleAuthIntentImport(ctx: {
    markImportEntities: (
      dashboardImport: KindleDashboardImportModule,
      preparedImport: PreparedKindleDashboardImport,
      params: { state?: "saving" | "error"; error?: string },
    ) => void;
    emit: (errorCategory: "red" | "yellow", message: string) => void;
  }): Effect.Effect<void> {
    const { props, kindleImport } = this.currentInputs;
    const { markImportEntities, emit } = ctx;
    const signal = this.signal;
    const { bgModules, globalLogic } = props;
    const importStateStorage = bgModules.kindleClippingsTool;
    const userId = globalLogic.state.user?.id;
    const isSameAccount = () => globalLogic.state.user?.id === userId;
    const request = <A>(run: () => Promise<A>) =>
      Effect.tryPromise({ try: run, catch: (error) => error });
    const capture = (error: unknown, context: string) =>
      bgModules.errorHandling.events.emitDetached({
        type: "captureError",
        error,
        options: { context, errorClass: "yellow" },
      });
    let markFailed: ((message: string) => void) | undefined;

    return Effect.gen({ self: this }, function* () {
      const storedImport = yield* request(() =>
        importStateStorage.getLastImportState(),
      );
      if (!storedImport || signal.aborted) return;
      // The import code loads only when an import runs.
      const dashboardImport = yield* request(() =>
        kindleImport.loadDashboardImport(),
      );
      if (signal.aborted) return;
      const preparedImport = yield* request(() =>
        dashboardImport.prepareDashboardImport(storedImport),
      );
      if (signal.aborted) return;
      if (!isSameAccount())
        return yield* Effect.fail(new AccountChangedError());
      markFailed = (message) =>
        markImportEntities(dashboardImport, preparedImport, {
          state: "error",
          error: message,
        });
      globalLogic.addContentEntitiesAndReferencesToCache({
        entities: preparedImport.contentEntities,
        referencesByContentEntityId: preparedImport.referencesByContentEntityId,
      });
      this.setState({
        kindleImportContentEntitySet: {
          key: preparedImport.key,
          ids: preparedImport.displayContentEntityIds,
        },
      });
      const skippedBooksMessage = dashboardImport.formatSkippedBooksMessage(
        preparedImport.skippedBooks,
      );
      if (skippedBooksMessage) emit("yellow", skippedBooksMessage);

      yield* request(() =>
        globalLogic.runWithTabBlocking(() =>
          dashboardImport.savePreparedDashboardImport({
            importData: preparedImport,
            cloudFunctions: {
              callFunction: (_name, input) =>
                bgModules.pageInteractions.saveContentEntityBatch({
                  ...input,
                  expectedUserId: userId,
                }),
            },
            contentLookup: {
              getContentEntities: ({ contentIds }) =>
                bgModules.pageInteractions.getContentEntities({ contentIds }),
            },
          }),
        ),
      );
      if (signal.aborted) return;
      if (isSameAccount())
        markImportEntities(dashboardImport, preparedImport, {});
      yield* request(() =>
        importStateStorage.saveLastManualImportStartedAt(
          storedImport.manualImportStartedAt ?? storedImport.savedAt,
        ),
      );
      yield* request(() => importStateStorage.deleteLastImportState()).pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            capture(error, "kindle-import:delete-saved-import-state");
            if (signal.aborted) return;
            emit(
              "yellow",
              "Kindle clippings were saved. The pending import could not be cleared.",
            );
          }),
        ),
      );
    }).pipe(
      Effect.catchDefect((defect) => Effect.fail(defect)),
      Effect.catch((error) =>
        Effect.sync(() => {
          capture(error, "kindle-import:saved-clippings-import");
          const message =
            error instanceof Error
              ? error.message
              : "Failed to save Kindle import.";
          if (!signal.aborted && isSameAccount()) markFailed?.(message);
          emit("red", message);
        }),
      ),
    );
  }

  private watchExtensionInstall(): void {
    let observer: MutationObserver | null = null;
    const syncExtensionInstallState = () => {
      const nextValue = hasMemexExtensionInjection();
      this.setState({ hasInstalledExtension: nextValue });
      if (nextValue) {
        observer?.disconnect();
        observer = null;
      }
      return nextValue;
    };
    if (
      this.currentInputs.props.services.webExtension.hasRuntimeId({
        excludedIds: ["memex-mock-extension-id"],
      })
    ) {
      ensureMemexInstalledMarker();
    }
    if (
      syncExtensionInstallState() ||
      typeof MutationObserver === "undefined"
    ) {
      return;
    }
    observer = new MutationObserver((mutations) => {
      if (mutationsIncludeExtensionInjectionMarker(mutations)) {
        syncExtensionInstallState();
      }
    });
    for (const target of getExtensionInjectionObserverTargets()) {
      observer.observe(target, {
        childList: true,
      });
    }
    this.registerCleanup(() => {
      observer?.disconnect();
      observer = null;
    });
  }
}
