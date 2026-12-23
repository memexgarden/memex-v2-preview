import { Effect } from "effect";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import { Logic } from "@app/common/features/core/logic/logic";
import type { TaskState } from "@app/common/features/core/logic/logic";
import { runTask } from "@app/common/features/core/logic/logic-task";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import type { AuthServiceInterface } from "@app/common/features/auth/services/types";
import type { MemexWebRuntimeConfig } from "@app/common/features/self-hosting/types";
import type { MemexReleaseRecord } from "@app/common/features/self-hosting/utils/releases";
import { AdminUpdateRequestError } from "../../utils/admin-update-error";
import type { AdminUpdateServiceInterface } from "../../services/types";
export interface SelfHostingUpdateOverlayLogicDependencies {
  auth: Pick<AuthServiceInterface, "refreshIdToken">;
  runtime?: MemexWebRuntimeConfig;
}
export interface SelfHostingUpdateOverlayLogicState {
  visible: boolean;
  release: MemexReleaseRecord | null;
  installedVersion: string | null;
  autoUpdates: boolean;
  refreshState: TaskState;
  refreshError: string | null;
  updateState: TaskState;
  updateError: string | null;
  continueState: TaskState;
  continueError: string | null;
}
type Dependencies = {
  logger: LoggerServiceInterface;
  adminUpdate: AdminUpdateServiceInterface;
  initialInputs: SelfHostingUpdateOverlayLogicDependencies;
};

export class SelfHostingUpdateOverlayLogic extends Logic<
  Dependencies,
  SelfHostingUpdateOverlayLogicState
> {
  private ready = false;
  private refreshRequest = new LatestRequest(this.signal);
  constructor(deps: Dependencies) {
    super({
      deps,
      initialState: {
        visible: false,
        release: null,
        installedVersion: null,
        autoUpdates: false,
        refreshState: "pristine",
        refreshError: null,
        updateState: "pristine",
        updateError: null,
        continueState: "pristine",
        continueError: null,
      },
    });
  }
  protected async onInitialize(): Promise<void> {
    this.refreshRequest = new LatestRequest(this.signal);
    this.ready = true;
    this.registerCleanup(() => {
      this.ready = false;
      this.refreshRequest.cancel();
    });
    await this.refreshUpdatePrompt();
  }

  private refreshUpdatePrompt(): Promise<void> {
    const signal = this.refreshRequest.start();
    const runtime = this.currentInputs.runtime;
    if (!runtime) return Promise.resolve();
    const publicOrigin = runtime.publicOrigin;
    return runTask({
      task: () => this.refreshUpdatePromptEffect(publicOrigin, signal),
      signal,
      deps: this.deps,
      name: "refresh",
    }).then(() => undefined);
  }

  private refreshUpdatePromptEffect(
    publicOrigin: string,
    signal: AbortSignal,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      if (signal.aborted) return;
      this.setState({
        refreshState: "running",
        refreshError: null,
      });
      const accessToken = yield* this.accessTokenEffect();
      if (signal.aborted) return;
      const prompt = yield* Effect.tryPromise({
        try: (requestSignal) =>
          this.deps.adminUpdate.check({
            publicOrigin,
            accessToken,
            signal: requestSignal,
          }),
        catch: (error) => error,
      });
      if (signal.aborted) return;
      yield* Effect.try({
        try: () =>
          this.setState({
            visible:
              prompt.state.updateAvailable &&
              prompt.release != null &&
              !prompt.dismissed,
            release: prompt.release,
            installedVersion: prompt.state.installedVersion,
            autoUpdates: prompt.preferences.autoUpdates,
            updateError: null,
            continueError: null,
            refreshState: "success",
          }),
        catch: (error) => error,
      });
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          if (signal.aborted) return;
          if (
            error instanceof AdminUpdateRequestError &&
            (error.statusCode === 401 || error.statusCode === 403)
          ) {
            this.setState({ refreshState: "success" });
            return;
          }
          this.deps.logger.error("Memex update prompt check failed", {
            error,
          });
          this.setState({
            refreshState: "error",
            refreshError:
              error instanceof Error ? error.message : String(error),
          });
        }),
      ),
    );
  }

  protected onInputsChange(
    previous: SelfHostingUpdateOverlayLogicDependencies,
  ): void {
    if (
      this.ready &&
      (previous.runtime?.instanceId !==
        this.currentInputs.runtime?.instanceId ||
        previous.runtime?.publicOrigin !==
          this.currentInputs.runtime?.publicOrigin)
    ) {
      // A choice must not send the release of one instance to another one.
      this.setState({
        visible: false,
        release: null,
        installedVersion: null,
        refreshState: "pristine",
        refreshError: null,
        updateError: null,
        continueError: null,
      });
      void this.refreshUpdatePrompt();
    }
  }

  setAutoUpdates = (autoUpdates: boolean): void => {
    this.setState({
      autoUpdates,
    });
  };

  updateNow = (): Promise<void> => {
    if (
      !this.state.release ||
      this.state.updateState === "running" ||
      this.state.continueState === "running"
    ) {
      return Promise.resolve();
    }
    const autoUpdates = this.state.autoUpdates;
    this.setState({
      continueError: null,
    });
    return this.executeTask("update", () => this.updateNowEffect(autoUpdates));
  };

  private updateNowEffect(autoUpdates: boolean): Effect.Effect<void, unknown> {
    const publicOrigin = this.currentInputs.runtime?.publicOrigin;
    // Rule W: the user made this choice and asked for this update, so both finish after the overlay closes.
    return Effect.uninterruptible(
      Effect.gen({ self: this }, function* () {
        if (!publicOrigin) {
          return yield* Effect.fail(
            new Error("Self-hosted runtime configuration is missing"),
          );
        }
        const accessToken = yield* this.accessTokenEffect();
        yield* Effect.tryPromise({
          try: () =>
            this.deps.adminUpdate.saveChoice({
              publicOrigin,
              accessToken,
              choice: {
                autoUpdates,
                dismissedVersion: null,
              },
            }),
          catch: (error) => error,
        });
        yield* Effect.tryPromise({
          try: () =>
            this.deps.adminUpdate.requestUpdate({
              publicOrigin,
              accessToken,
            }),
          catch: (error) => error,
        });
        this.hidePrompt(publicOrigin);
      }),
    );
  }

  continueWithout = (): Promise<void> => {
    const release = this.state.release;
    if (
      !release ||
      this.state.updateState === "running" ||
      this.state.continueState === "running"
    ) {
      return Promise.resolve();
    }
    const autoUpdates = this.state.autoUpdates;
    this.setState({
      updateError: null,
    });
    return this.executeTask("continue", () =>
      this.continueWithoutEffect(autoUpdates, release.version),
    );
  };

  private continueWithoutEffect(
    autoUpdates: boolean,
    dismissedVersion: string,
  ): Effect.Effect<void, unknown> {
    const publicOrigin = this.currentInputs.runtime?.publicOrigin;
    // Rule W: the user made this choice, so the save finishes after the overlay closes.
    return Effect.uninterruptible(
      Effect.gen({ self: this }, function* () {
        if (!publicOrigin) {
          return yield* Effect.fail(
            new Error("Self-hosted runtime configuration is missing"),
          );
        }
        const accessToken = yield* this.accessTokenEffect();
        yield* Effect.tryPromise({
          try: () =>
            this.deps.adminUpdate.saveChoice({
              publicOrigin,
              accessToken,
              choice: {
                autoUpdates,
                dismissedVersion,
              },
            }),
          catch: (error) => error,
        });
        this.hidePrompt(publicOrigin);
      }),
    );
  }

  /** The prompt of another instance stays open when an earlier choice ends. */
  private hidePrompt(publicOrigin: string): void {
    if (this.currentInputs.runtime?.publicOrigin === publicOrigin) {
      this.setState({ visible: false });
    }
  }

  private accessTokenEffect(): Effect.Effect<string, unknown> {
    return Effect.tryPromise({
      try: async () =>
        (await this.currentInputs.auth.refreshIdToken()).accessToken,
      catch: (error) => error,
    });
  }
}
