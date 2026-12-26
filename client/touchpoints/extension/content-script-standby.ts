import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import type {
  InPageStandbyHandoff,
  InPageRpcErrorHandler,
} from "@/features/in-page-ui/types";
import { InPageStandbyLogic } from "@/features/in-page-ui/ui/standby/in-page-standby-logic";
import { StandbyRpcTransport } from "@/features/in-page-ui/ui/standby/standby-rpc-transport";
import { StandbyView } from "@/features/in-page-ui/ui/standby/standby-view";
import { SorensenKeyboardShortcutsService } from "@/features/keyboard-shortcuts/services/sorensen-keyboard-shortcuts-service";
import {
  rebindSettingsShortcuts,
  unbindSettingsShortcuts,
} from "@/features/settings/utils/settings-shortcut-bindings";
import { createRpcClient } from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { isFatalRpcRuntimeChannelError } from "@/features/web-extension-rpc/utils/transports/web-extension";
import { formatRpcErrorContext } from "./content-script-error-reports";

/** A new version of the extension runs in this tab. */
const STANDBY_REPLACED_EVENT = "memex-in-page-standby-replaced";

const isExtensionConnected = () => Boolean(chrome.runtime?.id);

/**
 * Lets the page wait for the in-page UI until it needs it. Returns the
 * function that takes the standby off the page.
 */
export function startInPageStandby({
  logger,
  startUi,
  onResumed,
  onRemoved,
}: {
  logger: LoggerServiceInterface;
  startUi(handoff: InPageStandbyHandoff): Promise<void>;
  /** The UI failed to start, and the standby waits for the next use. */
  onResumed(): void;
  onRemoved(): void;
}): () => void {
  let handleRpcError: InPageRpcErrorHandler = (error, context) => {
    if (isFatalRpcRuntimeChannelError(error)) return;
    reportError(error, {
      context: formatRpcErrorContext({ prefix: "cs-rpc-failure:", ...context }),
      errorClass: "red",
    });
  };
  const transport = new StandbyRpcTransport({
    enableFatalRuntimeChannelCircuitBreaker: true,
    onError: (error, context) => handleRpcError(error, context),
  });
  const bgModules =
    createRpcClient<BackgroundModuleRemoteInterfaces>(transport);
  const reportError = (
    error: unknown,
    options: { context: string; errorClass: "red" | "yellow" },
  ) => {
    logger.error("The in-page standby failed", { error, ...options });
    if (transport.isFatalRuntimeChannelCircuitOpen()) return;
    bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options,
    });
  };

  // A tab can still hold the standby of the version before an update.
  document.dispatchEvent(new Event(STANDBY_REPLACED_EVENT));
  const removeIfOutdated = () => {
    if (!isExtensionConnected()) remove();
  };
  document.addEventListener(STANDBY_REPLACED_EVENT, removeIfOutdated);

  const view = new StandbyView(
    window,
    chrome.runtime.getURL("/public/files/icons/memexLogo.svg"),
  );
  const stop = () => {
    document.removeEventListener(STANDBY_REPLACED_EVENT, removeIfOutdated);
    void logic.cleanup();
  };
  const remove = () => {
    stop();
    view.remove();
    onRemoved();
  };
  const logic = new InPageStandbyLogic({
    pageWindow: window,
    transport,
    bgModules,
    setRpcErrorHandler: (handler) => {
      handleRpcError = handler;
    },
    keyboardShortcuts: new SorensenKeyboardShortcutsService({ document }),
    shortcutBindings: {
      rebind: rebindSettingsShortcuts,
      unbind: unbindSettingsShortcuts,
    },
    trigger: view,
    isExtensionConnected,
    startUi: async (handoff) => {
      const standbyErrorHandler = handleRpcError;
      try {
        await startUi(handoff);
      } catch (error) {
        if (!logic.state.isUiReady) {
          handleRpcError = standbyErrorHandler;
          onResumed();
        }
        reportError(error, { context: "cs-load-ui", errorClass: "red" });
        throw error;
      }
    },
    remove,
  });
  view.connect(logic);
  // After the view, which has to see that the UI is ready.
  logic.subscribe(() => {
    if (logic.state.isUiReady) stop();
  });
  void logic
    .initialize()
    .catch((error) =>
      reportError(error, { context: "cs-standby", errorClass: "red" }),
    );
  return remove;
}
