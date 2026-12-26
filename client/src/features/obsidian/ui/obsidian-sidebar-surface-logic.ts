import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { TaskState } from "@app/common/features/core/logic/logic";
import { runTask } from "@app/common/features/core/logic/logic-task";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import type { ObsidianRuntime } from "../../../../touchpoints/obsidian/runtime";
import type { ObsidianSidebarSurfaceProps } from "../../../../touchpoints/obsidian/sidebar-surface";
import type { ObsidianSidebarBridgeConnection } from "../types";
import {
  OBSIDIAN_SIDEBAR_BRIDGE_VERSION,
  getObsidianSidebarEmbedUrl,
  type MemexSidebarHostMessage,
} from "@/features/obsidian/utils/sidebar-iframe-bridge";

const FEATURE_FLAGS = {
  localMarkdownRendering: true,
  localEditorDropHandling: true,
  localInlineSearchRendering: false,
} as const;

type ObsidianSidebarSurfaceInputs = Pick<
  ObsidianSidebarSurfaceProps,
  | "onHostBridgeReady"
  | "onHostBridgeClosed"
  | "startLoginFlow"
  | "openExternalUrl"
>;

type ObsidianSidebarSurfaceDeps = { runtime: ObsidianRuntime } & {
  initialInputs: ObsidianSidebarSurfaceInputs;
};

export class ObsidianSidebarSurfaceLogic extends Logic<
  ObsidianSidebarSurfaceDeps,
  {
    initializeHostState: TaskState;
    initializeHostError: string | null;
    syncState: TaskState;
    syncError: string | null;
  }
> {
  private readonly initialStateRequest = new LatestRequest(() => this.signal);
  private readonly runtimeStateRequest = new LatestRequest(() => this.signal);
  readonly embedUrl = getObsidianSidebarEmbedUrl(
    this.deps.runtime.sidebarBaseUrl,
  );
  private readonly iframeOrigin = new URL(this.embedUrl).origin;
  private readonly iframeRef: { current: HTMLIFrameElement | null } = {
    current: null,
  };
  private readonly controllerRef: {
    current: ObsidianSidebarBridgeConnection | null;
  } = { current: null };
  private readonly syncStateRef: {
    current: {
      theme: "light" | "dark" | null;
      authFingerprint: string | null;
    };
  } = { current: { theme: null, authFingerprint: null } };

  constructor(deps: ObsidianSidebarSurfaceDeps) {
    super({
      deps,
      initialState: {
        initializeHostState: "pristine",
        initializeHostError: null,
        syncState: "pristine",
        syncError: null,
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    if (this.state.initializeHostState === "running") {
      this.setState({
        initializeHostState: "pristine",
        initializeHostError: null,
      });
    }
    if (this.state.syncState === "running") {
      this.setState({ syncState: "pristine", syncError: null });
    }
    void runTask({
      name: "warmContext",
      signal: this.signal,
      deps: this.taskDeps(),
      task: () =>
        Effect.tryPromise({
          try: () => this.deps.runtime.ensureContext(),
          catch: (error) => error,
        }).pipe(Effect.asVoid),
    });
    this.registerCleanup(this.connect());
    this.registerCleanup(
      this.deps.runtime.subscribeState(() => {
        this.scheduleRuntimeStateSync();
      }),
    );
  }

  postHostMessage = (message: MemexSidebarHostMessage) => {
    this.controllerRef.current?.postMessage(message);
  };

  private taskDeps() {
    return { services: { logger: this.deps.runtime.logger } };
  }

  private scheduleRuntimeStateSync(): void {
    if (!this.controllerRef.current?.ready()) {
      return;
    }
    const signal = this.runtimeStateRequest.start();
    void runTask({
      name: "sync",
      signal,
      deps: this.taskDeps(),
      task: () => this.syncRuntimeStateToIframeEffect(signal),
    });
  }

  private sendInitialHostStateEffect(
    signal: AbortSignal,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      this.setState({
        initializeHostState: "running",
        initializeHostError: null,
      });
      yield* Effect.tryPromise({
        try: () => this.deps.runtime.ensureContext(),
        catch: (error) => error,
      });
      if (signal.aborted) return;
      const runtimeState = yield* Effect.try({
        try: () => this.deps.runtime.getStateSnapshot(),
        catch: (error) => error,
      });

      yield* Effect.try({
        try: () =>
          this.postHostMessage({
            type: "memex:host:init",
            bridgeVersion: OBSIDIAN_SIDEBAR_BRIDGE_VERSION,
            theme: runtimeState.colorTheme,
            baseUrl: this.deps.runtime.sidebarBaseUrl,
            hostEnvironment: "obsidian",
            featureFlags: FEATURE_FLAGS,
          }),
        catch: (error) => error,
      });
      if (signal.aborted) return;

      const session = yield* Effect.tryPromise({
        try: () => this.deps.runtime.getAuthSession(),
        catch: (error) => error,
      });
      if (signal.aborted) return;

      yield* Effect.try({
        try: () =>
          this.postHostMessage({
            type: "memex:host:auth-session",
            bridgeVersion: OBSIDIAN_SIDEBAR_BRIDGE_VERSION,
            session,
          }),
        catch: (error) => error,
      });

      this.syncStateRef.current = {
        theme: runtimeState.colorTheme,
        authFingerprint:
          session != null
            ? `${runtimeState.user?.id ?? ""}:${runtimeState.hasAuthSession === true}`
            : null,
      };
      this.setState({ initializeHostState: "success" });
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          if (signal.aborted) return;
          this.setState({
            initializeHostState: "error",
            initializeHostError:
              error instanceof Error ? error.message : String(error),
          });
        }),
      ),
    );
  }

  private handleHostBridgeReadyEffect(
    controller: ObsidianSidebarBridgeConnection,
    signal: AbortSignal,
  ): Effect.Effect<void> {
    return this.sendInitialHostStateEffect(signal).pipe(
      Effect.andThen(
        Effect.try({
          try: () => {
            if (!signal.aborted && this.controllerRef.current === controller) {
              this.currentInputs.onHostBridgeReady?.(this.postHostMessage);
            }
          },
          catch: (error) => error,
        }),
      ),
      Effect.catch((error) =>
        Effect.sync(() => {
          if (signal.aborted || this.controllerRef.current !== controller) {
            return;
          }
          this.deps.runtime.logger.warn(
            "[Memex Obsidian] Failed to initialize hosted dashboard state",
            { error },
          );
        }),
      ),
    );
  }

  private syncRuntimeStateToIframeEffect(
    signal: AbortSignal,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const controller = this.controllerRef.current;
      if (!controller?.ready()) {
        return;
      }

      this.setState({ syncState: "running", syncError: null });
      const runtimeState = yield* Effect.try({
        try: () => this.deps.runtime.getStateSnapshot(),
        catch: (error) => error,
      });
      const previousState = this.syncStateRef.current;

      if (previousState.theme !== runtimeState.colorTheme) {
        yield* Effect.try({
          try: () =>
            this.postHostMessage({
              type: "memex:host:event",
              bridgeVersion: OBSIDIAN_SIDEBAR_BRIDGE_VERSION,
              event: {
                type: "themeChanged",
                theme: runtimeState.colorTheme,
              },
            }),
          catch: (error) => error,
        });
      }

      const authFingerprint =
        runtimeState.hasAuthSession === true
          ? `${runtimeState.user?.id ?? ""}:true`
          : null;

      if (authFingerprint !== previousState.authFingerprint) {
        if (signal.aborted) return;
        const session =
          runtimeState.hasAuthSession === true
            ? yield* Effect.tryPromise({
                try: () => this.deps.runtime.getAuthSession(),
                catch: (error) => error,
              })
            : null;
        if (signal.aborted) return;
        yield* Effect.try({
          try: () =>
            this.postHostMessage({
              type: "memex:host:auth-session",
              bridgeVersion: OBSIDIAN_SIDEBAR_BRIDGE_VERSION,
              session,
            }),
          catch: (error) => error,
        });
      }

      this.syncStateRef.current = {
        theme: runtimeState.colorTheme,
        authFingerprint,
      };
      this.setState({ syncState: "success" });
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          if (signal.aborted) return;
          this.setState({
            syncState: "error",
            syncError: error instanceof Error ? error.message : String(error),
          });
        }),
      ),
    );
  }

  handleIframeLoad = () => {
    this.controllerRef.current?.handleIframeLoad();
  };

  handleIframeRef = (node: HTMLIFrameElement | null) => {
    const controller = this.controllerRef.current;
    if (this.iframeRef.current === node) {
      return;
    }

    if (controller != null) {
      if (this.iframeRef.current != null) {
        controller.detach();
      }
      if (node != null) {
        controller.attach(node);
      }
    }

    this.iframeRef.current = node;
  };

  /** Starts the iframe bridge; the callbacks are read when they are needed. */
  private connect(): () => void {
    const controller = this.deps.runtime.sidebarBridge.createConnection({
      iframeOrigin: this.iframeOrigin,
      bridgeVersion: OBSIDIAN_SIDEBAR_BRIDGE_VERSION,
      onReady: () => {
        const signal = this.initialStateRequest.start();
        void runTask({
          name: "initializeHost",
          signal,
          deps: this.taskDeps(),
          task: () => this.handleHostBridgeReadyEffect(controller, signal),
        });
      },
      onBridgeVersionMismatch: (message) => {
        this.deps.runtime.logger.warn(
          "[Memex Obsidian] Hosted dashboard bridge version mismatch",
          {
            expectedVersion: OBSIDIAN_SIDEBAR_BRIDGE_VERSION,
            receivedVersion: message.bridgeVersion,
          },
        );
      },
      onReadyTimeout: () => {
        this.deps.runtime.logger.warn(
          "[Memex Obsidian] Hosted dashboard did not finish loading before the bridge timeout.",
        );
      },
      onRequestAuth: () => {
        void this.currentInputs.startLoginFlow();
      },
      onOpenExternalUrl: (url) => {
        void this.currentInputs.openExternalUrl(url);
      },
      onNativeAction: (message) => {
        this.deps.runtime.logger.warn(
          "[Memex Obsidian] Unsupported iframe native action",
          { action: message.action },
        );
      },
      onTelemetry: (message) => {
        this.deps.runtime.logger.warn(
          "[Memex Obsidian] Hosted dashboard telemetry",
          { name: message.name, payload: message.payload },
        );
      },
    });

    this.controllerRef.current = controller;
    if (this.iframeRef.current != null) {
      controller.attach(this.iframeRef.current);
    }

    return () => {
      this.initialStateRequest.cancel();
      this.runtimeStateRequest.cancel();
      controller.detach();
      this.controllerRef.current = null;
      this.currentInputs.onHostBridgeClosed?.();
    };
  }
}
