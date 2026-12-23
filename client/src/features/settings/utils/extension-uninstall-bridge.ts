import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import type { ExtensionUninstallBridgeServiceInterface } from "../services/types";
export function requestInstalledExtensionSelfUninstall(params: {
  bridgeService: ExtensionUninstallBridgeServiceInterface;
  timeoutMs?: number;
}): Promise<void> {
  return params.bridgeService.requestSelfUninstall({
    timeoutMs: params.timeoutMs,
  });
}
export function setupInstalledExtensionSelfUninstallBridge(params: {
  bgModules: BackgroundModuleRemoteInterfaces;
  bridgeService: ExtensionUninstallBridgeServiceInterface;
}): () => void {
  return params.bridgeService.setupSelfUninstallBridge(() =>
    params.bgModules.settings.uninstallSelf(),
  );
}
