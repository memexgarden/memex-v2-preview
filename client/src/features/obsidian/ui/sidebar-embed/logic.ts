import { Effect } from "effect";
import { Logic, type TaskState } from "@app/common/features/core/logic/logic";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type {
  MemexHostAuthSessionMessage,
  MemexSidebarHostMessage,
} from "../../utils/sidebar-iframe-bridge";
import type { useUIContext } from "@/features/core/live/ui/context-provider";
import type { ObsidianSidebarEmbedBridgeServiceInterface } from "../../services/types";
export interface ObsidianSidebarLogicDependencies {
  bridgeService: ObsidianSidebarEmbedBridgeServiceInterface;
  context: ReturnType<typeof useUIContext>;
}
export interface ObsidianSidebarLogicState {
  bridgeTheme: "light" | "dark" | null;
  authSessionState: TaskState;
  authSessionError: string | null;
}
export class ObsidianSidebarLogic extends Logic<
  { initialInputs: ObsidianSidebarLogicDependencies },
  ObsidianSidebarLogicState
> {
  private lastAuthFingerprint: string | null = null;
  private pendingAuthUpdate: Promise<void> = Promise.resolve();
  private disconnectBridge: (() => void) | null = null;
  constructor(deps: { initialInputs: ObsidianSidebarLogicDependencies }) {
    super({
      deps,

      initialState: {
        bridgeTheme: null,
        authSessionState: "pristine",
        authSessionError: null,
      },
    });
  }
  protected async onInitialize(): Promise<void> {
    this.connectBridge();
    this.registerCleanup(() => this.disconnectBridge?.());
  }
  protected onInputsChange(previous: ObsidianSidebarLogicDependencies): void {
    if (
      this.disconnectBridge != null &&
      previous.bridgeService !== this.currentInputs.bridgeService
    ) {
      this.connectBridge();
    }
  }
  private connectBridge(): void {
    this.disconnectBridge?.();
    const { bridgeService } = this.currentInputs;
    const restoreOpen = bridgeService.installOpenExternalUrlBridge();
    const stopListening = bridgeService.listenForHostMessages(
      this.applyHostMessage,
    );
    bridgeService.notifyReady();
    this.disconnectBridge = () => {
      this.disconnectBridge = null;
      stopListening();
      restoreOpen();
    };
  }
  private applyHostMessage = (message: MemexSidebarHostMessage): void => {
    const { context } = this.currentInputs;
    switch (message.type) {
      case "memex:host:init":
        this.applyTheme(message.theme);
        return;
      case "memex:host:auth-session": {
        const { bgModules } = context;
        const signal = this.signal;
        this.pendingAuthUpdate = this.pendingAuthUpdate.then(() =>
          this.applyAuthSession({
            session: message.session,
            bgModules,
            signal,
          }),
        );
        return;
      }
      case "memex:host:event":
        if (message.event.type === "themeChanged") {
          this.applyTheme(message.event.theme);
          return;
        }
        if (message.event.type === "openSearchNotes") {
          const notesEvent = message.event;
          context.events.emitDetached({
            type: "sidebarOpen",
            tab: "ask-search",
            queryMode: "search",
            forceOpen: true,
            mode: "sidebar",
          });
          this.currentInputs.bridgeService.scheduleNextFrame(() => {
            context.events.emitDetached({
              type: "openUnifiedSearchNotes",
              contentEntityId: notesEvent.contentEntityId,
              title: notesEvent.title,
            });
          });
        }
        return;
    }
  };

  private async applyAuthSession({
    session,
    bgModules,
    signal,
  }: {
    session: MemexHostAuthSessionMessage["session"];
    bgModules: ObsidianSidebarLogicDependencies["context"]["bgModules"];
    signal: AbortSignal;
  }): Promise<void> {
    const fingerprint = session
      ? `${session.accessToken}:${session.refreshToken}`
      : "__signed-out__";
    if (this.lastAuthFingerprint === fingerprint) {
      return;
    }
    const { auth, errorHandling } = bgModules;
    // Rule W: finish the accepted write even after the sidebar closes.
    const updateAuthSession = Effect.tryPromise({
      try: (): Promise<unknown> =>
        session == null ? auth.signOut() : auth.loginWithToken(session),
      catch: (error) => error,
    }).pipe(
      Effect.andThen(
        Effect.sync(() => {
          this.lastAuthFingerprint = fingerprint;
        }),
      ),
      Effect.tapError((error) =>
        Effect.sync(() => {
          this.lastAuthFingerprint = null;
          errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: {
              context: "Apply Obsidian sidebar session",
              errorClass: "red",
            },
          });
        }),
      ),
      Effect.mapError(
        (error) =>
          new Error("Could not sync the Obsidian sign-in session.", {
            cause: error,
          }),
      ),
      Effect.uninterruptible,
    );
    if (signal.aborted) {
      await runBoundaryEffect(Effect.ignore(updateAuthSession));
    } else {
      await this.executeTask("authSession", () => updateAuthSession);
    }
  }

  private applyTheme(theme: "light" | "dark"): void {
    this.setState({
      bridgeTheme: theme,
    });
    this.currentInputs.context.globalLogic.setColorTheme(theme);
  }
}
