import { Effect } from "effect";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import { Logic } from "@app/common/features/core/logic/logic";
import type { TaskState } from "@app/common/features/core/logic/logic";
import { toastManager } from "@/features/core/ui/coss/toast";
import { forceKindleImportSyncEffect } from "../start-login-flow";
import type { KindleLoginCompleteOverlayProps } from "./login-complete-overlay";

const DEFAULT_SYNCS_PER_DAY = 24;

export interface LoginCompleteOverlayLogicState {
  syncsPerDay: number;
  isFrequencySelectOpen: boolean;
  loadStatusState: TaskState;
  loadStatusError: string | null;
  startSyncState: TaskState;
  startSyncError: string | null;
}

export class LoginCompleteOverlayLogic extends Logic<
  Pick<
    KindleLoginCompleteOverlayProps & { browserWindow: Window },
    "bgModules" | "browserWindow"
  > & {
    services: { logger: LoggerServiceInterface };
    initialInputs: Omit<
      KindleLoginCompleteOverlayProps & { browserWindow: Window },
      "bgModules" | "browserWindow"
    >;
  },
  LoginCompleteOverlayLogicState
> {
  constructor(
    deps: Pick<
      KindleLoginCompleteOverlayProps & { browserWindow: Window },
      "bgModules" | "browserWindow"
    > & {
      services: { logger: LoggerServiceInterface };
      initialInputs: Omit<
        KindleLoginCompleteOverlayProps & { browserWindow: Window },
        "bgModules" | "browserWindow"
      >;
    },
  ) {
    super({
      deps,
      initialState: {
        syncsPerDay: DEFAULT_SYNCS_PER_DAY,
        isFrequencySelectOpen: false,
        loadStatusState: "pristine",
        loadStatusError: null,
        startSyncState: "pristine",
        startSyncError: null,
      },
    });
  }

  protected onInitialize(): Promise<void> {
    const { signal } = this;
    return this.executeTask("loadStatus", () =>
      Effect.tryPromise({
        try: () => this.deps.bgModules.kindleImport.getStatus(),
        catch: (error) => error,
      }).pipe(
        Effect.flatMap(({ settings }) =>
          Effect.sync(() =>
            this.setState({
              syncsPerDay: settings?.syncsPerDay ?? DEFAULT_SYNCS_PER_DAY,
            }),
          ),
        ),
        Effect.tapError((error) =>
          Effect.sync(() => {
            if (signal.aborted) return;
            this.deps.bgModules.errorHandling.events.emitDetached({
              type: "captureError",
              error,
              options: {
                context: "kindle-import:load-sync-status",
                errorClass: "yellow",
              },
            });
            this.deps.services.logger.error(
              "Failed to load Kindle sync status",
              { error },
            );
          }),
        ),
      ),
    );
  }

  setFrequencySelectOpen = (isFrequencySelectOpen: boolean): void => {
    this.setState({ isFrequencySelectOpen });
  };

  closeFrequencySelect = (): void => this.setFrequencySelectOpen(false);

  /** Opening goes through this Logic; closing goes to the overlay, which may refuse it. */
  handleFrequencySelectOpenChange = <Details>(
    open: boolean,
    details: Details,
    overlay: { onOpenChange(open: boolean, details: Details): void },
  ): void => {
    if (open) this.setFrequencySelectOpen(true);
    else overlay.onOpenChange(open, details);
  };

  selectSyncsPerDay = (value: string | number | null): void => {
    if (value !== null) {
      this.setSyncsPerDay(Number(value));
    }
  };

  setSyncsPerDay = (syncsPerDay: number): void => {
    this.setState({ syncsPerDay });
  };

  startFirstSync = (): void => {
    if (this.state.startSyncState === "running") return;
    const signal = this.signal;
    const {
      displayMode = "onboarding",
      marketplaceDomain,
      bridgeService,
      onClose,
      onFirstSyncStarted,
    } = this.currentInputs;
    const { syncsPerDay } = this.state;
    void this.executeTask("startSync", () =>
      Effect.gen({ self: this }, function* () {
        if (displayMode !== "popup") onClose();
        yield* Effect.tryPromise({
          try: () =>
            this.deps.bgModules.kindleImport.updateSettings({
              enabled: true,
              marketplaceDomain,
              resume: true,
              syncsPerDay,
            }),
          catch: (error) => error,
        });
        if (displayMode !== "popup")
          yield* Effect.try({
            // oxlint-disable-next-line architecture/logic-signal -- Rule W: the overlay closes before the owner records the submitted sync.
            try: () => onFirstSyncStarted?.({ marketplaceDomain, syncsPerDay }),
            catch: (error) => error,
          });
        yield* forceKindleImportSyncEffect({
          bgModules: this.deps.bgModules,
          bridgeService,
          marketplaceDomain,
        });
        if (!signal.aborted && displayMode === "popup")
          this.deps.browserWindow.close();
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => this.reportFirstSyncFailure(error, displayMode)),
        ),
        Effect.uninterruptible,
      ),
    );
  };

  private reportFirstSyncFailure(
    error: unknown,
    displayMode: KindleLoginCompleteOverlayProps["displayMode"],
  ): void {
    this.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context: "kindle-import:start-first-sync",
        errorClass: "yellow",
      },
    });
    if (displayMode !== "popup") {
      toastManager.add({
        title: "Could not start the first Kindle sync",
        description: error instanceof Error ? error.message : undefined,
        type: "error",
      });
    }
    this.deps.services.logger.error("First Kindle sync could not be started", {
      error,
    });
  }
}
