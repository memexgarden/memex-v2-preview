import type { GlobalUIPartDeps } from "./global-ui-host";

type GlobalUITabGuardsControllerDeps = Pick<
  GlobalUIPartDeps,
  "emitSharedEvent" | "getState" | "services" | "setSharedState"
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

  /** Lets the tab unload again on cleanup. */
  cleanUp(): void {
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
        // This is the most reliable way to check if the extension context is still valid
        try {
          this.deps.services.webExtension
            .sendRuntimeMessage({ message: { type: "ping" } })
            .then(() => {})
            .catch((err) => {
              // Only trigger invalidation if the error specifically says the context is gone.
              // Ignore "disconnected port" errors as they just mean the background script is briefly unavailable.
              if (err.message?.includes("Extension context invalidated")) {
                this.deps.setSharedState({
                  extensionInvalidated: true,
                });
              }
            });
        } catch (err) {
          if (
            (err as Error).message?.includes("Extension context invalidated")
          ) {
            this.deps.setSharedState({ extensionInvalidated: true });
          }
        }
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
        message: "Extension context invalidated. Please reload the page.",
      });
      return false;
    }
    return true;
  }

  beginTabBlocking(): void {
    if (this.activeBlockingProcesses === 0) {
      this.deps.services.globalUIBrowser.addBeforeUnloadListener(
        this.handleBeforeUnload,
      );
    }
    this.activeBlockingProcesses++;
  }

  endTabBlocking(): void {
    this.activeBlockingProcesses--;
    if (this.activeBlockingProcesses === 0) {
      this.deps.services.globalUIBrowser.removeBeforeUnloadListener(
        this.handleBeforeUnload,
      );
    }
  }

  withTabBlocking = async <T>(process: () => Promise<T>): Promise<T> => {
    this.beginTabBlocking();
    try {
      return await process();
    } finally {
      this.endTabBlocking();
    }
  };

  runWithTabBlocking = async <T>(process: () => Promise<T>): Promise<T> => {
    return this.withTabBlocking(process);
  };
}
