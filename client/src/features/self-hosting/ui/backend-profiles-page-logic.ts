import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { TaskState } from "@app/common/features/core/logic/logic";
import { runTask } from "@app/common/features/core/logic/logic-task";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import type {
  MemexBackendProfileStore,
  MemexStoredCompatibility,
} from "@/features/self-hosting/utils/profiles";
import {
  MEMEX_BACKEND_PROFILE_COMMAND,
  type MemexBackendProfileCommand,
} from "../utils/backend-profile-command";
import type { MemexServerUpdatePageStatus } from "../utils/extension/server-update";
import type { ExtUIContextType } from "@/features/core/live/ui/types";

const SERVER_UPDATE_POLL_MS = 3_000;

type ListResponse = {
  ok: boolean;
  error?: string;
  store?: MemexBackendProfileStore;
  compatibility?: Record<string, MemexStoredCompatibility>;
};

type CommandResponse = {
  ok?: boolean;
  error?: string;
  serverUpdate?: MemexServerUpdatePageStatus;
  update?: MemexServerUpdatePageStatus["update"];
};

type Dependencies = {
  bgModules: Pick<ExtUIContextType["bgModules"], "errorHandling">;
};

async function sendCommand(
  command: MemexBackendProfileCommand,
): Promise<CommandResponse> {
  const response = (await chrome.runtime.sendMessage(
    command,
  )) as CommandResponse | null;
  if (!response?.ok) {
    throw new Error(response?.error ?? "The extension did not respond");
  }
  return response;
}

export class BackendProfilesPageLogic extends Logic<
  Dependencies,
  {
    refreshState: TaskState;
    refreshError: string | null;
    store: MemexBackendProfileStore | null;
    compatibility: Record<string, MemexStoredCompatibility>;
    origin: string;
    busy: string | null;
    error: string | null;
    /** The server update of the active profile, from the background. */
    serverUpdate: MemexServerUpdatePageStatus | null;
    serverUpdateLoadState: TaskState;
    serverUpdateLoadError: string | null;
    updateServerState: TaskState;
    updateServerError: string | null;
  }
> {
  private refreshRequest = new LatestRequest(() => this.signal);
  private serverUpdateRequest = new LatestRequest(() => this.signal);
  private serverUpdatePollTimer: ReturnType<typeof setTimeout> | undefined;

  setStore = (value: MemexBackendProfileStore | null) => {
    this.setState({ store: value });
  };
  setCompatibility = (value: Record<string, MemexStoredCompatibility>) => {
    this.setState({ compatibility: value });
  };
  setOrigin = (value: string) => {
    this.setState({ origin: value });
  };
  setBusy = (value: string | null) => {
    this.setState({ busy: value });
  };
  setError = (value: string | null) => {
    this.setState({ error: value });
  };

  constructor(deps: Dependencies) {
    super({
      deps,
      initialState: {
        refreshState: "pristine",
        refreshError: null,
        store: null,
        compatibility: {},
        origin: "",
        busy: null,
        error: null,
        serverUpdate: null,
        serverUpdateLoadState: "pristine",
        serverUpdateLoadError: null,
        updateServerState: "pristine",
        updateServerError: null,
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    if (
      this.state.refreshState === "running" ||
      this.state.serverUpdateLoadState === "running"
    ) {
      this.setState({
        ...(this.state.refreshState === "running"
          ? { refreshState: "pristine" }
          : {}),
        ...(this.state.serverUpdateLoadState === "running"
          ? { serverUpdateLoadState: "pristine" }
          : {}),
      });
    }
    this.registerCleanup(() => {
      this.clearServerUpdatePollTimer();
      this.refreshRequest.cancel();
      this.serverUpdateRequest.cancel();
    });
    void this.refresh().catch((caught: unknown) =>
      this.setError(caught instanceof Error ? caught.message : String(caught)),
    );
    void this.loadServerUpdate();
  }

  private clearServerUpdatePollTimer(): void {
    clearTimeout(this.serverUpdatePollTimer);
    this.serverUpdatePollTimer = undefined;
  }

  private captureError(error: unknown, context: string): void {
    this.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: { context, errorClass: "red" },
    });
  }

  loadServerUpdate = (): Promise<void> => {
    this.clearServerUpdatePollTimer();
    const signal = this.serverUpdateRequest.start();
    return runTask({
      task: () => this.readServerUpdateEffect(signal, true),
      signal,
      deps: this.deps,
      name: "serverUpdateLoad",
    }).then(() => undefined);
  };

  private pollServerUpdate(signal: AbortSignal): Promise<void> {
    return runTask({
      task: () => this.readServerUpdateEffect(signal, false),
      signal,
      deps: this.deps,
      name: "serverUpdatePoll",
    }).then(() => undefined);
  }

  private readServerUpdateEffect(
    signal: AbortSignal,
    isInitialLoad: boolean,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      this.clearServerUpdatePollTimer();
      if (isInitialLoad) {
        this.setState({
          serverUpdateLoadState: "running",
          serverUpdateLoadError: null,
        });
      }
      const response = yield* Effect.tryPromise({
        try: () =>
          sendCommand({
            type: MEMEX_BACKEND_PROFILE_COMMAND,
            action: "server-update-status",
          }),
        catch: (error) => error,
      });
      if (signal.aborted || this.signal.aborted) return;
      const serverUpdate = response.serverUpdate ?? null;
      this.setState({
        serverUpdate,
        ...(isInitialLoad ? { serverUpdateLoadState: "success" } : {}),
      });
      if (serverUpdate?.update?.status !== "running") return;
      this.serverUpdatePollTimer = setTimeout(() => {
        this.serverUpdatePollTimer = undefined;
        if (!signal.aborted && !this.signal.aborted) {
          void this.pollServerUpdate(signal);
        }
      }, SERVER_UPDATE_POLL_MS);
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          if (signal.aborted || this.signal.aborted) return;
          this.captureError(error, "self-hosting:server-update-status");
          const current = this.state.serverUpdate;
          this.setState({
            // The page lost track of the update; the error offers a
            // retry instead of a spinner that never ends.
            ...(!isInitialLoad
              ? { serverUpdate: current ? { ...current, update: null } : null }
              : {}),
            serverUpdateLoadState: "error",
            serverUpdateLoadError:
              error instanceof Error ? error.message : String(error),
          });
        }),
      ),
    );
  }

  /** The background sends the request with the admin's session. */
  updateServer = (): Promise<void> =>
    this.executeTask("updateServer", () => this.updateServerEffect());

  private updateServerEffect(): Effect.Effect<void, unknown> {
    const signal = this.signal;
    return Effect.gen({ self: this }, function* () {
      // Rule W: the admin requested a server update, so the request finishes after the page closes.
      const response = yield* Effect.uninterruptible(
        Effect.tryPromise({
          try: () =>
            sendCommand({
              type: MEMEX_BACKEND_PROFILE_COMMAND,
              action: "request-server-update",
            }),
          catch: (error) => error,
        }),
      );
      if (signal.aborted) return;
      const current = this.state.serverUpdate;
      if (current && response.update) {
        this.setState({
          serverUpdate: { ...current, update: response.update },
        });
      }
      const statusSignal = this.serverUpdateRequest.start();
      yield* this.readServerUpdateEffect(statusSignal, false);
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          this.captureError(error, "self-hosting:server-update-request");
        }),
      ),
    );
  }

  runProfileAction = async (key: string, action: () => Promise<void>) => {
    this.clearServerUpdatePollTimer();
    this.serverUpdateRequest.cancel();
    this.setBusy(key);
    this.setError(null);
    try {
      await action();
      if (this.signal.aborted) return;
      await this.refresh();
      if (this.signal.aborted) return;
      void this.loadServerUpdate();
    } catch (caught) {
      if (!this.signal.aborted) {
        this.setError(
          caught instanceof Error ? caught.message : String(caught),
        );
      }
    } finally {
      if (!this.signal.aborted) {
        this.setBusy(null);
      }
    }
  };

  refresh = async (): Promise<void> => {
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
      const response = yield* Effect.tryPromise({
        try: () =>
          chrome.runtime.sendMessage({
            type: MEMEX_BACKEND_PROFILE_COMMAND,
            action: "list",
          } satisfies MemexBackendProfileCommand) as Promise<ListResponse>,
        catch: (error) => error,
      });
      if (signal.aborted || this.signal.aborted) return;
      if (!response?.ok || !response.store) {
        return yield* Effect.fail(
          new Error(response?.error ?? "Could not load backend profiles"),
        );
      }
      this.setStore(response.store);
      this.setCompatibility(response.compatibility ?? {});
      this.setState({ refreshState: "success" });
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          if (signal.aborted || this.signal.aborted) return;
          this.setState({
            refreshState: "error",
            refreshError:
              error instanceof Error ? error.message : String(error),
          });
        }),
      ),
    );
  }
}
