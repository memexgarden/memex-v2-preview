import { Effect } from "effect";
import { Logic, type TaskState } from "@app/common/features/core/logic/logic";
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
import { isAccountChangedError } from "@/features/core/utils/require-current-account";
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

function getImportErrorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "Failed to save Kindle import.";
}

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
  kindleAuthIntentImportState: TaskState;
  kindleAuthIntentImportError: string | null;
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
        kindleAuthIntentImportState: "pristine",
        kindleAuthIntentImportError: null,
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
    void this.executeTask("kindleAuthIntentImport", () =>
      this.kindleAuthIntentImportEffect(),
    );
  }

  /**
   * Saves the Kindle import stored before the auth redirect. Closing the
   * dashboard stops the reads. A submitted save finishes and is recorded.
   */
  private kindleAuthIntentImportEffect(): Effect.Effect<void, unknown> {
    const signal = this.signal;
    const { props, kindleImport } = this.currentInputs;
    const { bgModules, events, globalLogic } = props;
    const importStateStorage = bgModules.kindleClippingsTool;
    const userId = globalLogic.state.user?.id;
    // The import belongs to this account. Another account must not see it.
    const isSameAccount = () => globalLogic.state.user?.id === userId;
    const request = <A>(run: () => Promise<A>) =>
      Effect.tryPromise({ try: run, catch: (error) => error });
    const attempt = <A>(run: () => A) =>
      Effect.try({ try: run, catch: (error) => error });
    const emitMessage = (errorCategory: "red" | "yellow", message: string) =>
      events.emitDetached({ type: "showError", errorCategory, message });
    const capture = (error: unknown, context: string) =>
      bgModules.errorHandling.events.emitDetached({
        type: "captureError",
        error,
        options: { context, errorClass: "yellow" },
      });
    const reportFailure = (context: string) =>
      Effect.tapError((error: unknown) =>
        Effect.sync(() => {
          capture(error, context);
          // The import stopped between its steps, and the person must know it.
          if (isSameAccount() || isAccountChangedError(error))
            emitMessage("red", getImportErrorMessage(error));
        }),
      );

    return Effect.gen({ self: this }, function* () {
      const storedImport = yield* request(() =>
        importStateStorage.getLastImportState(),
      ).pipe(reportFailure("Failed to read the stored Kindle import"));
      if (!storedImport || signal.aborted || !isSameAccount()) return;
      const dashboardImport = yield* request(() =>
        kindleImport.loadDashboardImport(),
      ).pipe(reportFailure("Failed to load the Kindle import"));
      if (signal.aborted || !isSameAccount()) return;
      const preparedImport = yield* request(() =>
        dashboardImport.prepareDashboardImport(storedImport),
      ).pipe(reportFailure("Failed to prepare the Kindle import"));
      if (signal.aborted || !isSameAccount()) return;

      const markImportEntities = (failure?: string) => {
        if (!isSameAccount()) return;
        globalLogic.addContentEntitiesToCache(
          dashboardImport.updateDashboardImportContentEntitySaveState({
            contentEntitiesById: globalLogic.state.contentEntities,
            importContentEntityIds: preparedImport.importContentEntityIds,
            ...(failure === undefined
              ? {}
              : { state: "error" as const, error: failure }),
          }),
        );
      };
      const save = Effect.gen({ self: this }, function* () {
        const skippedBooksMessage = yield* attempt(() => {
          globalLogic.addContentEntitiesAndReferencesToCache({
            entities: preparedImport.contentEntities,
            referencesByContentEntityId:
              preparedImport.referencesByContentEntityId,
          });
          return dashboardImport.formatSkippedBooksMessage(
            preparedImport.skippedBooks,
          );
        });
        this.setState({
          kindleImportContentEntitySet: {
            key: preparedImport.key,
            ids: preparedImport.displayContentEntityIds,
          },
        });
        if (skippedBooksMessage) emitMessage("yellow", skippedBooksMessage);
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
        yield* attempt(() => markImportEntities());
        yield* request(() =>
          importStateStorage.saveLastManualImportStartedAt(
            storedImport.manualImportStartedAt ?? storedImport.savedAt,
          ),
        );
      }).pipe(
        reportFailure("Failed to save the Kindle import"),
        Effect.tapError((error) =>
          attempt(() => markImportEntities(getImportErrorMessage(error))),
        ),
      );
      const clearStoredImport = request(() =>
        importStateStorage.deleteLastImportState(),
      ).pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            capture(error, "kindle-import:delete-saved-import-state");
            if (isSameAccount())
              emitMessage(
                "yellow",
                "Kindle clippings were saved. The pending import could not be cleared.",
              );
          }),
        ),
      );
      yield* save.pipe(
        Effect.andThen(clearStoredImport),
        Effect.uninterruptible,
      );
    });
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
