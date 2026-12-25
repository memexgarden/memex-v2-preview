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
import { attempt } from "../utils/attempt";
import { parseServerAddress } from "../utils/server-address";
import {
  SERVER_NOT_IN_LIST,
  createServerError,
  nameServerNotInList,
} from "../utils/server-error";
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
  globalLogic: Pick<ExtUIContextType["globalLogic"], "events">;
};

type ServerCommandInput = {
  action: "switch" | "remove" | "begin-pairing" | "check-compatibility";
  profileId: string;
};

const CHANGE_FAILURES = {
  add: "Could not add the Memex server",
  switch: "Could not switch the Memex server",
  remove: "Could not remove the Memex server",
  "begin-pairing": "Could not open the sign-in page of the Memex server",
} as const;

/**
 * Shows the failure in the app after the page closed. The servers belong to
 * the browser and a removal ends the session, so no account check applies.
 */
function showFailedChange(
  { globalLogic }: Pick<Dependencies, "globalLogic">,
  action: keyof typeof CHANGE_FAILURES,
  error: unknown,
): void {
  const reason = error instanceof Error ? error.message : String(error);
  globalLogic.events.emitDetached({
    type: "showError",
    errorCategory: "red",
    message: `${CHANGE_FAILURES[action]}: ${reason}`,
  });
}

/** The background answered with this failure, and it also reports it. */
const REFUSED_BY_BACKGROUND = "REFUSED_BY_BACKGROUND";

const isRefusedByBackground = (error: unknown) =>
  error instanceof Error &&
  "code" in error &&
  error.code === REFUSED_BY_BACKGROUND;

function sendCommand(
  command: MemexBackendProfileCommand,
): Effect.Effect<CommandResponse, unknown> {
  return attempt(
    () =>
      chrome.runtime.sendMessage(command) as Promise<CommandResponse | null>,
  ).pipe(
    Effect.flatMap((response) =>
      response?.ok
        ? Effect.succeed(response)
        : Effect.fail(
            response?.error
              ? createServerError(response.error, {
                  code: REFUSED_BY_BACKGROUND,
                })
              : new Error("The extension did not respond"),
          ),
    ),
  );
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

  private captureError(
    error: unknown,
    context: string,
    errorClass: "red" | "yellow" = "red",
  ): void {
    this.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: { context, errorClass },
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
      const response = yield* sendCommand({
        type: MEMEX_BACKEND_PROFILE_COMMAND,
        action: "server-update-status",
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
        const response = yield* sendCommand({
          type: MEMEX_BACKEND_PROFILE_COMMAND,
          action: "request-server-update",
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

  runCommand = (key: string, command: ServerCommandInput): Promise<void> =>
    this.runProfileAction(key, (signal) =>
      command.action === "check-compatibility"
        ? this.sendProfileCommand(command)
        : this.changeServers({
            action: command.action,
            change: this.sendProfileCommand(command),
            signal,
          }),
    );

  addServer = (): Promise<void> => {
    const { origin } = this.state;
    return this.runProfileAction("add", (signal) =>
      this.addServerEffect(origin, signal),
    );
  };

  /** Only the page still knows a server that another tab removed. */
  private sendProfileCommand(
    command: ServerCommandInput,
  ): Effect.Effect<void, unknown> {
    const server = this.state.store?.profiles.find(
      ({ id }) => id === command.profileId,
    );
    return this.sendServerCommand(command).pipe(
      Effect.mapError((error) =>
        server && error instanceof Error && error.message === SERVER_NOT_IN_LIST
          ? createServerError(
              nameServerNotInList(server.discovery.publicOrigin),
              { code: REFUSED_BY_BACKGROUND },
            )
          : error,
      ),
    );
  }

  private sendServerCommand(
    command: ServerCommandInput | { action: "add"; origin: string },
  ): Effect.Effect<void, unknown> {
    return sendCommand({
      type: MEMEX_BACKEND_PROFILE_COMMAND,
      ...command,
    }).pipe(Effect.asVoid);
  }

  /**
   * Rule W: the user accepted this change, so it finishes and shows its
   * failure after the page closes.
   */
  private changeServers({
    action,
    change,
    signal,
  }: {
    action: keyof typeof CHANGE_FAILURES;
    change: Effect.Effect<void, unknown>;
    signal: AbortSignal;
  }): Effect.Effect<void, unknown> {
    return Effect.uninterruptible(
      change.pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            if (!isRefusedByBackground(error)) {
              this.captureError(error, "self-hosting:change-servers", "yellow");
            }
            if (signal.aborted) showFailedChange(this.deps, action, error);
          }),
        ),
      ),
    );
  }

  private addServerEffect(
    origin: string,
    signal: AbortSignal,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const publicOrigin = yield* Effect.try({
        try: () => parseServerAddress(origin),
        catch: (error) => error,
      });
      const origins = [`${publicOrigin}/*`];
      const wasGranted = yield* attempt(() =>
        chrome.permissions.contains({ origins }),
      );
      // A page that closes after the answer must not keep an access without its server.
      yield* Effect.uninterruptible(
        Effect.gen({ self: this }, function* () {
          const isGranted =
            wasGranted ||
            (yield* attempt(() => chrome.permissions.request({ origins })));
          if (!isGranted) {
            return yield* Effect.fail(
              new Error(
                "Memex needs access to this address to add the server.",
              ),
            );
          }
          const add = this.sendServerCommand({
            action: "add",
            origin: publicOrigin,
          });
          yield* this.changeServers({
            action: "add",
            signal,
            change: wasGranted
              ? add
              : add.pipe(
                  Effect.tapError(() =>
                    attempt(() => chrome.permissions.remove({ origins })).pipe(
                      Effect.ignore,
                    ),
                  ),
                ),
          });
          this.setOrigin("");
        }),
      );
    });
  }

  private runProfileAction(
    key: string,
    action: (signal: AbortSignal) => Effect.Effect<void, unknown>,
  ): Promise<void> {
    const signal = this.signal;
    return runTask({
      task: () => this.runProfileActionEffect({ key, action, signal }),
      signal,
      deps: this.deps,
      name: "profileAction",
    }).then(() => undefined);
  }

  private runProfileActionEffect({
    key,
    action,
    signal,
  }: {
    key: string;
    action: (signal: AbortSignal) => Effect.Effect<void, unknown>;
    signal: AbortSignal;
  }): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      this.stopServerUpdateRead();
      this.setBusy(key);
      this.setError(null);
      yield* action(signal);
      if (signal.aborted) return;
      yield* this.refreshEffect(this.refreshRequest.start());
    }).pipe(
      Effect.tapError((caught) =>
        Effect.suspend(() => {
          if (signal.aborted) return Effect.void;
          this.setError(
            caught instanceof Error ? caught.message : String(caught),
          );
          // Another tab can have changed the list, so the page may be behind.
          return isRefusedByBackground(caught)
            ? this.refreshEffect(this.refreshRequest.start()).pipe(
                Effect.ignore,
              )
            : Effect.void;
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
          new Error(response?.error ?? "Could not load the Memex servers"),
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
