import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import { setupInstalledExtensionSelfUninstallBridge } from "@/features/settings/utils/extension-uninstall-bridge";
import { setupSelfHostedPairingContentBridge } from "@/features/self-hosting/utils/extension/pairing-content-bridge";
import { ExtensionUninstallBridgeService } from "@/features/settings/services/extension-uninstall-bridge-service";
import { setupExtensionCommandContentBridge } from "@/features/web-extension-api/utils/content-script-command-bridge";
import { createRpcClient } from "@/features/web-extension-rpc/utils/web-extension-rpc";
import {
  isFatalRpcRuntimeChannelError,
  WebExtensionRpcTransport,
} from "@/features/web-extension-rpc/utils/transports/web-extension";
import { formatRpcErrorContext } from "./content-script-error-reports";

function serializePageBridgeError(error: unknown): unknown {
  if (!(error instanceof Error)) {
    return String(error);
  }
  const serialized: {
    name: string;
    message: string;
    code?: string;
    errorCode?: string;
    status?: number;
  } = {
    name: error.name,
    message: error.message,
  };
  if ("code" in error && typeof error.code === "string") {
    serialized.code = error.code;
  }
  if ("errorCode" in error && typeof error.errorCode === "string") {
    serialized.errorCode = error.errorCode;
  }
  if ("status" in error && typeof error.status === "number") {
    serialized.status = error.status;
  }
  return serialized;
}

/** Tells a Memex page that the extension is there. */
export function addInstalledMarker(): void {
  if (document.getElementById("memex-installed")) return;
  const element = document.createElement("div");
  element.id = "memex-installed";
  element.style.display = "none";
  document.body?.appendChild(element);
}

/** Connects a Memex page to the extension. Returns the function that disconnects it. */
export function mountMemexPageBridges(
  logger: LoggerServiceInterface,
): () => void {
  let isDisposed = false;
  const reportErrorToBackground = (params: {
    error: unknown;
    context: string;
    errorClass: "red" | "yellow";
  }) => {
    if (
      isDisposed ||
      isFatalRpcRuntimeChannelError(params.error) ||
      rpcTransport.isFatalRuntimeChannelCircuitOpen()
    ) {
      return;
    }
    bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      // Chrome serializes an Error as an empty object.
      error: serializePageBridgeError(params.error),
      options: {
        context: params.context,
        errorClass: params.errorClass,
      },
    });
  };
  const rpcTransport = new WebExtensionRpcTransport({
    enableFatalRuntimeChannelCircuitBreaker: true,
    onError: (error, { moduleName, methodName, event }) => {
      logger.error("Memex page bridge RPC failed", { error });
      if (moduleName === "errorHandling") {
        return;
      }
      reportErrorToBackground({
        error,
        context: formatRpcErrorContext({
          prefix: "cs-page-bridge-rpc-failure:",
          moduleName,
          methodName,
          event,
        }),
        errorClass: "red",
      });
    },
  });
  const bgModules =
    createRpcClient<BackgroundModuleRemoteInterfaces>(rpcTransport);
  const cleanupCommandBridge = setupExtensionCommandContentBridge({
    runtime: chrome.runtime,
    onError: (error) => {
      reportErrorToBackground({
        error,
        context: "cs-command-bridge-origin-check",
        errorClass: "yellow",
      });
    },
  });
  const cleanupInstalledExtensionSelfUninstallBridge =
    setupInstalledExtensionSelfUninstallBridge({
      bgModules,
      bridgeService: new ExtensionUninstallBridgeService({ window }),
    });
  const cleanupPairingBridge = setupSelfHostedPairingContentBridge();

  return () => {
    isDisposed = true;
    cleanupCommandBridge();
    cleanupInstalledExtensionSelfUninstallBridge();
    cleanupPairingBridge();
    rpcTransport.destroy();
  };
}
