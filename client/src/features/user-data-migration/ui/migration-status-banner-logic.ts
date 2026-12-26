import { Effect } from "effect";
import { withRpcSignal } from "@/features/web-extension-rpc/utils/with-rpc-signal";
import { Logic } from "@app/common/features/core/logic/logic";
import type { TaskState } from "@app/common/features/core/logic/logic";
import { runTask } from "@app/common/features/core/logic/logic-task";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import type { SelfServeMigrationStatus } from "@app/common/features/user-data-migration/types";
import type { AuthBackgroundRemoteInterface } from "@/features/auth/logic/types";
import {
  clearV1MigrationStarted,
  markV1MigrationStarted,
} from "../utils/local-storage";

const STATUS_POLL_INTERVAL_MS = 15_000;

export interface MigrationStatusBannerLogicDeps {
  auth: AuthBackgroundRemoteInterface;
  onVisibilityChange: (visible: boolean) => void;
}

export interface MigrationStatusBannerLogicState {
  status: SelfServeMigrationStatus | null;
  refreshState: TaskState;
  refreshError: string | null;
  dismissState: TaskState;
  dismissError: string | null;
}

export class MigrationStatusBannerLogic extends Logic<
  Pick<MigrationStatusBannerLogicDeps, "auth"> & {
    initialInputs: Pick<MigrationStatusBannerLogicDeps, "onVisibilityChange">;
  },
  MigrationStatusBannerLogicState
> {
  private pollInterval: number | null = null;
  private connected = false;
  private dismissedRunId: string | null = null;
  private refreshRequest = new LatestRequest(this.signal);

  constructor(
    deps: Pick<MigrationStatusBannerLogicDeps, "auth"> & {
      initialInputs: Pick<MigrationStatusBannerLogicDeps, "onVisibilityChange">;
    },
  ) {
    super({
      deps,
      initialState: {
        status: null,
        refreshState: "pristine",
        refreshError: null,
        dismissState: "pristine",
        dismissError: null,
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    this.connect();
    await this.refresh().catch(() => undefined);
  }

  private connect(): void {
    this.refreshRequest = new LatestRequest(this.signal);
    this.connected = true;
    window.addEventListener("focus", this.handleWindowFocus);
  }

  private disconnect(): void {
    this.refreshRequest.cancel();
    window.removeEventListener("focus", this.handleWindowFocus);
    this.stopPolling();
    if (this.connected) {
      this.connected = false;
      this.currentInputs.onVisibilityChange(false);
    }
  }

  protected async onCleanup(): Promise<void> {
    this.disconnect();
  }

  private handleWindowFocus = (): void => {
    void this.refresh().catch(() => undefined);
  };

  private stopPolling(): void {
    if (this.pollInterval != null) {
      window.clearInterval(this.pollInterval);
      this.pollInterval = null;
    }
  }

  private syncPolling(status: SelfServeMigrationStatus | null): void {
    const shouldPoll =
      status?.status === "queued" ||
      status?.status === "running" ||
      status?.status === "finalizing";
    if (!shouldPoll) {
      this.stopPolling();
      return;
    }
    if (this.pollInterval == null) {
      this.pollInterval = window.setInterval(() => {
        void this.refresh().catch(() => undefined);
      }, STATUS_POLL_INTERVAL_MS);
    }
  }

  refresh = async (): Promise<void> => {
    if (!this.connected) {
      return;
    }
    const signal = this.refreshRequest.start();
    const outcome = await runTask({
      task: () => this.refreshEffect(signal),
      signal,
      deps: this.deps,
      name: "refresh",
    });
    if (outcome.kind === "error") {
      throw outcome.error;
    }
  };

  private refreshEffect(signal: AbortSignal): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      this.setState({ refreshState: "running", refreshError: null });
      const result = yield* Effect.tryPromise({
        try: (readSignal) =>
          withRpcSignal(
            this.deps.auth,
            readSignal,
          ).getSelfServeMigrationStatus(),
        catch: (error) => error,
      });
      if (signal.aborted || !this.connected) {
        return;
      }
      yield* Effect.try({
        try: () => {
          const status =
            "status" in result
              ? (result.status as SelfServeMigrationStatus | null)
              : null;
          const visible =
            status != null &&
            status.dismissedAt == null &&
            status.runId !== this.dismissedRunId;
          if (!visible) {
            clearV1MigrationStarted();
          } else {
            markV1MigrationStarted(status);
          }
          this.setState({
            status: visible ? status : null,
            refreshState: "success",
          });
          this.currentInputs.onVisibilityChange(visible);
          this.syncPolling(visible ? status : null);
        },
        catch: (error) => error,
      });
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          if (signal.aborted || !this.connected) return;
          this.setState({
            refreshState: "error",
            refreshError:
              error instanceof Error ? error.message : String(error),
          });
        }),
      ),
    );
  }

  dismiss = async (): Promise<void> => {
    if (
      this.state.status?.status !== "completed" ||
      this.state.dismissState === "running"
    ) {
      return;
    }
    const { runId } = this.state.status;
    let failure: { error: unknown } | undefined;
    await this.executeTask("dismiss", () =>
      // Rule W: the user dismissed the banner, so the write finishes after unmount.
      Effect.uninterruptible(
        Effect.gen({ self: this }, function* () {
          yield* Effect.tryPromise({
            try: () => this.deps.auth.dismissSelfServeMigration(),
            catch: (error) => error,
          });
          // A refresh in flight may belong to the next migration. Only
          // suppress a late answer about the run that was dismissed.
          this.dismissedRunId = runId;
          if (this.state.status?.runId !== runId) return;
          clearV1MigrationStarted();
          this.setState({ status: null });
          // A cleanup already hid the banner and stopped the poll. After a
          // restart, `this.signal` is new, so the banner still hides.
          if (this.signal.aborted) return;
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: after a restart during dismiss, the live signal is active so the banner still hides.
          this.currentInputs.onVisibilityChange(false);
          this.stopPolling();
        }).pipe(
          Effect.tapError((error) =>
            Effect.sync(() => {
              failure = { error };
            }),
          ),
        ),
      ),
    );
    if (failure) throw failure.error;
  };
}
