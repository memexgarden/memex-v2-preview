import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import { setupInstalledExtensionSelfUninstallBridge } from "@/features/settings/utils/extension-uninstall-bridge";
import { ExtensionUninstallBridgeService } from "@/features/settings/services/extension-uninstall-bridge-service";
import { setupExtensionCommandContentBridge } from "@/features/web-extension-api/utils/content-script-command-bridge";
import { createRpcClient } from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { WebExtensionRpcTransport } from "@/features/web-extension-rpc/utils/transports/web-extension";

/** Connects a Memex page to the extension. Returns the function that disconnects it. */
export function mountMemexPageBridges(
  logger: LoggerServiceInterface,
): () => void {
  const rpcTransport = new WebExtensionRpcTransport({
    enableFatalRuntimeChannelCircuitBreaker: true,
    onError: (error) => {
      logger.error("Memex page bridge RPC failed", { error });
    },
  });
  const bgModules =
    createRpcClient<BackgroundModuleRemoteInterfaces>(rpcTransport);
  const cleanupCommandBridge = setupExtensionCommandContentBridge({
    runtime: chrome.runtime,
    onError: (error) => {
      void Promise.resolve(
        bgModules.errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: {
            context: "cs-command-bridge-origin-check",
            errorClass: "yellow",
          },
        }),
      ).catch(() => undefined);
    },
  });
  const cleanupInstalledExtensionSelfUninstallBridge =
    setupInstalledExtensionSelfUninstallBridge({
      bgModules,
      bridgeService: new ExtensionUninstallBridgeService({ window }),
    });

  return () => {
    cleanupCommandBridge();
    cleanupInstalledExtensionSelfUninstallBridge();
    rpcTransport.destroy();
  };
}
