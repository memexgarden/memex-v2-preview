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

  /** Ends the current read and its poll, so the page has one status reader. */
  private stopServerUpdateRead(): void {
    this.clearServerUpdatePollTimer();
    this.serverUpdateRequest.cancel();
    if (this.state.serverUpdateLoadState === "running") {
      this.setState({ serverUpdateLoadState: "pristine" });
    }
  }

  private captureError(error: unknown, context: string): void {
    this.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: { context, errorClass: "red" },
    });
  }

  loadServerUpdate = (): Promise<void> => {
    this.stopServerUpdateRead();
    const signal = this.serverUpdateRequest.start();
    return runTask({
      task: () => this.loadServerUpdateEffect(signal),
      signal,
      deps: this.deps,
      name: "serverUpdateLoad",
    }).then(() => undefined);
  };

  private loadServerUpdateEffect(
    signal: AbortSignal,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      this.setState({
        serverUpdateLoadState: "running",
        serverUpdateLoadError: null,
      });
      yield* this.readServerUpdateEffect(signal);
      if (signal.aborted) return;
      this.setState({ serverUpdateLoadState: "success" });
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => this.showServerUpdateReadError(error, signal)),
      ),
    );
  }

  private pollServerUpdate(signal: AbortSignal): Promise<void> {
    return runTask({
      task: () =>
        this.readServerUpdateEffect(signal).pipe(
          Effect.tapError((error) =>
            Effect.sync(() => {
              if (signal.aborted) return;
              const current = this.state.serverUpdate;
              // The page lost track of the update; the error offers a
              // retry instead of a spinner that never ends.
              this.setState({
                serverUpdate: current ? { ...current, update: null } : null,
              });
              this.showServerUpdateReadError(error, signal);
            }),
          ),
        ),
      signal,
      deps: this.deps,
      name: "serverUpdatePoll",
    }).then(() => undefined);
  }

  private showServerUpdateReadError(error: unknown, signal: AbortSignal): void {
    if (signal.aborted) return;
    this.captureError(error, "self-hosting:server-update-status");
    this.setState({
      serverUpdateLoadState: "error",
      serverUpdateLoadError:
        error instanceof Error ? error.message : String(error),
    });
  }

  private readServerUpdateEffect(
    signal: AbortSignal,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const response = yield* Effect.tryPromise({
        try: () =>
          sendCommand({
            type: MEMEX_BACKEND_PROFILE_COMMAND,
            action: "server-update-status",
          }),
        catch: (error) => error,
      });
      if (signal.aborted) return;
      const serverUpdate = response.serverUpdate ?? null;
      this.setState({ serverUpdate });
      if (serverUpdate?.update?.status !== "running") return;
      this.serverUpdatePollTimer = setTimeout(
        () => void this.pollServerUpdate(signal),
        SERVER_UPDATE_POLL_MS,
      );
    });
  }

  /** The background sends the request with the admin's session. */
  updateServer = (): Promise<void> =>
    this.executeTask("updateServer", () => this.updateServerEffect());

  private updateServerEffect(): Effect.Effect<void, unknown> {
    const signal = this.signal;
    const profileId = this.state.store?.activeProfileId;
    // Rule W: the admin requested a server update, so the request finishes and
    // reports its failure after the page closes.
    return Effect.uninterruptible(
      Effect.gen({ self: this }, function* () {
        const response = yield* Effect.tryPromise({
          try: () =>
            sendCommand({
              type: MEMEX_BACKEND_PROFILE_COMMAND,
              action: "request-server-update",
            }),
          catch: (error) => error,
        });
        // A profile action reads the status itself when it ends.
        if (
          signal.aborted ||
          this.state.busy !== null ||
          this.state.store?.activeProfileId !== profileId
        ) {
          return;
        }
        const current = this.state.serverUpdate;
        if (current && response.update) {
          this.setState({
            serverUpdate: { ...current, update: response.update },
          });
        }
        this.stopServerUpdateRead();
        const statusSignal = this.serverUpdateRequest.start();
        yield* this.readServerUpdateEffect(statusSignal).pipe(
          Effect.catch((error) =>
            statusSignal.aborted ? Effect.void : Effect.fail(error),
          ),
        );
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() =>
            this.captureError(error, "self-hosting:server-update-request"),
          ),
        ),
      ),
    );
  }

  runProfileAction = (
    key: string,
    action: () => Promise<void>,
  ): Promise<void> => {
    const signal = this.signal;
    return runTask({
      task: () => this.runProfileActionEffect({ key, action, signal }),
      signal,
      deps: this.deps,
      name: "profileAction",
    }).then(() => undefined);
  };

  private runProfileActionEffect({
    key,
    action,
    signal,
  }: {
    key: string;
    action: () => Promise<void>;
    signal: AbortSignal;
  }): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      this.stopServerUpdateRead();
      this.setBusy(key);
      this.setError(null);
      yield* Effect.tryPromise({ try: action, catch: (error) => error });
      if (signal.aborted) return;
      yield* this.refreshEffect(this.refreshRequest.start());
    }).pipe(
      Effect.tapError((caught) =>
        Effect.sync(() => {
          if (signal.aborted) return;
          this.setError(
            caught instanceof Error ? caught.message : String(caught),
          );
        }),
      ),
      Effect.ensuring(
        Effect.sync(() => {
          if (signal.aborted) return;
          this.setBusy(null);
          void this.loadServerUpdate();
        }),
      ),
    );
  }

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
      if (signal.aborted) return;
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
          if (signal.aborted) return;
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
