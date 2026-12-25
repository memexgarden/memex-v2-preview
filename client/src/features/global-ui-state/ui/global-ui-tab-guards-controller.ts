import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import { runTask } from "@app/common/features/core/logic/logic-task";
import { INVALIDATED_EXTENSION_MESSAGE } from "@/features/web-extension-api/utils/invalidated-extension-message";
import type { GlobalUIPartDeps } from "./global-ui-host";

type GlobalUITabGuardsControllerDeps = Pick<
  GlobalUIPartDeps,
  "emitSharedEvent" | "getState" | "getSignal" | "services" | "setSharedState"
>;

/**
 * Guards the tab while work runs: it blocks the tab unload during a save,
 * and it detects an extension context that the browser invalidated.
 */
export class GlobalUITabGuardsController {
  constructor(private readonly deps: GlobalUITabGuardsControllerDeps) {}

  private get state() {
    return this.deps.getState();
  }

  private activeBlockingProcesses = 0;
  private ping?: { owner: AbortSignal; request: LatestRequest };

  /** Lets the tab unload again on cleanup. */
  cleanUp(): void {
    this.ping?.request.cancel();
    this.ping = undefined;
    this.deps.services.globalUIBrowser.removeBeforeUnloadListener(
      this.handleBeforeUnload,
    );
  }

  handleBeforeUnload = (e: BeforeUnloadEvent) => {
    if (this.activeBlockingProcesses > 0) {
      e.preventDefault();
      e.returnValue = "";
      return "";
    }
  };

  checkExtensionValidity = (): boolean => {
    if (this.state.extensionInvalidated) {
      return true;
    }

    let isInvalidated = false;
    try {
      if (
        !this.deps.services.webExtension.isRuntimeMessagingAvailable() ||
        !this.deps.services.webExtension.hasRuntimeId()
      ) {
        isInvalidated = true;
      } else {
        const owner = this.deps.getSignal();
        if (this.ping?.owner !== owner) {
          this.ping = { owner, request: new LatestRequest(owner) };
        }
        const signal = this.ping.request.start();
        // Chrome cannot cancel sendMessage. Only the current ping can invalidate the tab.
        void runTask({
          name: "pingExtension",
          deps: this.deps,
          signal,
          task: () =>
            Effect.tryPromise({
              try: () =>
                this.deps.services.webExtension.sendRuntimeMessage({
                  message: { type: "ping" },
                }),
              catch: (error) => error,
            }).pipe(Effect.asVoid),
        }).then((outcome) => {
          // A disconnected port can also mean the background worker is asleep.
          if (
            !signal.aborted &&
            outcome.kind === "error" &&
            outcome.message.includes("Extension context invalidated")
          ) {
            this.deps.setSharedState({ extensionInvalidated: true });
          }
        });
      }
    } catch (e) {
      if (
        e instanceof Error &&
        e.message?.includes("Extension context invalidated")
      ) {
        isInvalidated = true;
      }
    }

    if (isInvalidated) {
      this.deps.setSharedState({ extensionInvalidated: true });
      return true;
    }

    return false;
  };

  ensureValidContext(): boolean {
    if (this.checkExtensionValidity()) {
      this.deps.emitSharedEvent({
        type: "showError",
        errorCategory: "yellow",
        message: INVALIDATED_EXTENSION_MESSAGE,
      });
      return false;
    }
    return true;
  }

  /** The returned function lets the tab close again. */
  holdTab(): () => void {
    if (this.activeBlockingProcesses === 0) {
      this.deps.services.globalUIBrowser.addBeforeUnloadListener(
        this.handleBeforeUnload,
      );
    }
    this.activeBlockingProcesses++;
    let isHeld = true;
    return () => {
      if (!isHeld) return;
      isHeld = false;
      this.activeBlockingProcesses--;
      if (this.activeBlockingProcesses === 0) {
        this.deps.services.globalUIBrowser.removeBeforeUnloadListener(
          this.handleBeforeUnload,
        );
      }
    };
  }

  withTabBlockingEffect = <A, E>(
    work: Effect.Effect<A, E>,
  ): Effect.Effect<A, E> => this.withReleasableTab(() => work);

  /** The work can let the tab close before it ends. */
  withReleasableTab = <A, E>(
    work: (release: () => void) => Effect.Effect<A, E>,
  ): Effect.Effect<A, E> =>
    Effect.acquireUseRelease(
      Effect.sync(() => this.holdTab()),
      work,
      (release) => Effect.sync(release),
    );

  /** The Promise form for the plugins and pages that use the global Logic. */
  runWithTabBlocking = <T>(process: () => Promise<T>): Promise<T> =>
    runBoundaryEffect(
      this.withTabBlockingEffect(
        Effect.tryPromise({ try: process, catch: (error) => error }),
      ),
    );
}
