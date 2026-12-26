import { Effect } from "effect";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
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
  private readonly authSessionRequest = new LatestRequest(() => this.signal);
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
      /** Undefined until this page received its account state. */
      authFingerprint: string | null | undefined;
    };
  } = { current: { theme: null, authFingerprint: undefined } };
  /**
   * The account of the session that the host gave to the page. Null means that
   * its profile was not loaded. Undefined means that the page has no session
   * from the host.
   */
  private pageAccountId: string | null | undefined = undefined;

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
    if (
      this.state.initializeHostState === "running" ||
      this.state.syncState === "running"
    ) {
      this.setState({
        initializeHostState:
          this.state.initializeHostState === "running"
            ? "pristine"
            : this.state.initializeHostState,
        syncState:
          this.state.syncState === "running"
            ? "pristine"
            : this.state.syncState,
      });
    }
    const signal = this.signal;
    this.registerCleanup(this.connect());
    this.registerCleanup(
      this.deps.runtime.subscribeState(() => {
        void this.syncRuntimeStateToIframe().catch((error) => {
          if (signal.aborted) {
            return;
          }
          this.deps.runtime.reportSidebarError(
            error,
            "Memex could not update the sidebar.",
          );
        });
      }),
    );
  }

  postHostMessage = (message: MemexSidebarHostMessage) => {
    this.controllerRef.current?.postMessage(message);
  };

  sendInitialHostState = (): Promise<void> =>
    this.runInitialHostState().then(() => undefined);

  private async runInitialHostState(): Promise<boolean> {
    this.runtimeStateRequest.cancel();
    this.authSessionRequest.cancel();
    const signal = this.initialStateRequest.start();
    if (signal.aborted) {
      return false;
    }
    this.setState({
      initializeHostState: "running",
      initializeHostError: null,
    });
    const outcome = await runTask({
      name: "initializeHost",
      signal,
      deps: this.deps,
      task: () => this.sendInitialHostStateEffect(signal),
    });
    if (
      signal.aborted ||
      this.signal.aborted ||
      outcome.kind === "interrupted"
    ) {
      return false;
    }
    if (outcome.kind === "success") {
      this.setState({ initializeHostState: "success" });
      return true;
    }
    const error =
      outcome.kind === "error" ? outcome.error : new Error(outcome.message);
    this.setState({
      initializeHostState: "error",
      initializeHostError: outcome.message,
    });
    throw error;
  }

  private sendInitialHostStateEffect(
    signal: AbortSignal,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      yield* this.deps.runtime.ensureContextEffect(signal);
      if (signal.aborted) return;
      const { user, hasAuthSession, colorTheme } =
        this.deps.runtime.getStateSnapshot();

      this.postHostMessage({
        type: "memex:host:init",
        bridgeVersion: OBSIDIAN_SIDEBAR_BRIDGE_VERSION,
        theme: colorTheme,
        baseUrl: this.deps.runtime.sidebarBaseUrl,
        hostEnvironment: "obsidian",
        featureFlags: FEATURE_FLAGS,
      });
      this.syncStateRef.current = {
        theme: colorTheme,
        authFingerprint: undefined,
      };

      const authSignal = this.authSessionRequest.start();
      const session = yield* this.readAuthSessionEffect(authSignal);
      if (signal.aborted || authSignal.aborted) return;
      const current = this.deps.runtime.getStateSnapshot();
      if (
        current.user?.id !== user?.id ||
        current.hasAuthSession !== hasAuthSession
      )
        return;
      this.sendAuthSession({
        session,
        accountId: user?.id ?? null,
        authFingerprint:
          session != null
            ? `${user?.id ?? ""}:${hasAuthSession === true}`
            : null,
      });
    });
  }

  private readAuthSessionEffect(
    authSignal: AbortSignal,
  ): Effect.Effect<AuthSessionPayload | null | undefined, unknown> {
    if (authSignal.aborted) {
      return Effect.succeed(undefined);
    }
    const superseded = Effect.callback<undefined>((resume) => {
      const onAbort = () => resume(Effect.succeed(undefined));
      authSignal.addEventListener("abort", onAbort, { once: true });
      return Effect.sync(() => {
        authSignal.removeEventListener("abort", onAbort);
      });
    });
    return Effect.raceFirst(
      this.deps.runtime.getAuthSessionEffect(authSignal),
      superseded,
    );
  }

  /**
   * Sends the result of a session read. A failed read (undefined) keeps the
   * page signed in only if its session is for the current account. The unknown
   * fingerprint makes the next state change read again.
   */
  private sendAuthSession({
    session,
    accountId,
    authFingerprint,
  }: {
    session: AuthSessionPayload | null | undefined;
    accountId: string | null;
    authFingerprint: string | null;
  }): void {
    const readFailed = session === undefined;
    if (
      readFailed &&
      (this.pageAccountId === undefined || this.pageAccountId === accountId)
    )
      return;
    this.pageAccountId = session != null ? accountId : undefined;
    this.postHostMessage({
      type: "memex:host:auth-session",
      bridgeVersion: OBSIDIAN_SIDEBAR_BRIDGE_VERSION,
      session: session ?? null,
    });
    this.syncStateRef.current = {
      ...this.syncStateRef.current,
      authFingerprint: readFailed ? undefined : authFingerprint,
    };
  }

  syncRuntimeStateToIframe = async (): Promise<void> => {
    const controller = this.controllerRef.current;
    if (!controller?.ready()) {
      return;
    }

    const signal = this.runtimeStateRequest.start();
    if (signal.aborted) {
      return;
    }
    this.setState({ syncState: "running", syncError: null });
    const outcome = await runTask({
      name: "sync",
      signal,
      deps: this.deps,
      task: () => this.syncRuntimeStateToIframeEffect(signal),
    });
    if (
      signal.aborted ||
      this.signal.aborted ||
      outcome.kind === "interrupted"
    ) {
      return;
    }
    if (outcome.kind === "success") {
      this.setState({ syncState: "success" });
      return;
    }
    const error =
      outcome.kind === "error" ? outcome.error : new Error(outcome.message);
    this.setState({
      syncState: "error",
      syncError: outcome.message,
    });
    throw error;
  };

  private syncRuntimeStateToIframeEffect(
    signal: AbortSignal,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const runtimeState = this.deps.runtime.getStateSnapshot();
      const previousState = this.syncStateRef.current;

      if (previousState.theme !== runtimeState.colorTheme) {
        this.postHostMessage({
          type: "memex:host:event",
          bridgeVersion: OBSIDIAN_SIDEBAR_BRIDGE_VERSION,
          event: {
            type: "themeChanged",
            theme: runtimeState.colorTheme,
          },
        });
        this.syncStateRef.current = {
          ...this.syncStateRef.current,
          theme: runtimeState.colorTheme,
        };
      }

      // The account state is not known yet.
      if (runtimeState.hasAuthSession == null) return;
      const authFingerprint = runtimeState.hasAuthSession
        ? `${runtimeState.user?.id ?? ""}:true`
        : null;
      if (authFingerprint === previousState.authFingerprint) return;

      if (!runtimeState.hasAuthSession) {
        this.authSessionRequest.cancel();
        this.sendAuthSession({
          session: null,
          accountId: runtimeState.user?.id ?? null,
          authFingerprint,
        });
        return;
      }

      const authSignal = this.authSessionRequest.start();
      const session = yield* this.readAuthSessionEffect(authSignal);
      if (signal.aborted || authSignal.aborted) return;
      this.sendAuthSession({
        session,
        accountId: runtimeState.user?.id ?? null,
        authFingerprint,
      });
    });
  }

  private cancelDisplayRequests(): void {
    this.initialStateRequest.cancel();
    this.runtimeStateRequest.cancel();
    this.authSessionRequest.cancel();
  }

  handleIframeLoad = () => {
    if (this.controllerRef.current?.handleIframeLoad()) {
      this.cancelDisplayRequests();
    }
  };

  handleIframeRef = (node: HTMLIFrameElement | null) => {
    const controller = this.controllerRef.current;
    if (this.iframeRef.current === node) {
      return;
    }

    if (controller != null) {
      if (this.iframeRef.current != null) {
        this.cancelDisplayRequests();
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
    const signal = this.signal;
    const controller = this.deps.runtime.sidebarBridge.createConnection({
      iframeOrigin: this.iframeOrigin,
      bridgeVersion: OBSIDIAN_SIDEBAR_BRIDGE_VERSION,
      onReady: () => {
        void this.runInitialHostState()
          .then((completed) => {
            if (
              completed &&
              !signal.aborted &&
              this.controllerRef.current === controller
            ) {
              this.currentInputs.onHostBridgeReady?.(this.postHostMessage);
            }
          })
          .catch((error) => {
            if (signal.aborted || this.controllerRef.current !== controller)
              return;
            this.deps.runtime.reportSidebarError(
              error,
              "Memex could not load the sidebar.",
            );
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
      this.cancelDisplayRequests();
      controller.detach();
      this.controllerRef.current = null;
      this.currentInputs.onHostBridgeClosed?.();
    };
  }
}
