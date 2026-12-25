import type { MemexExtensionCommand } from "@app/common/features/web-extension-api/utils/command-bridge-protocol";
import type { WebExtensionServiceInterface } from "@/features/web-extension-api/types";

/** What the Kindle import bridge needs from the extension. */
export function getImportBridgeDeps(
  webExtension: Pick<
    WebExtensionServiceInterface,
    "hasRuntimeId" | "sendCommandBridgeMessage"
  >,
) {
  return {
    hasRuntimeId: (options: { excludedIds: string[] }) =>
      webExtension.hasRuntimeId(options),
    sendCommandBridgeMessage: (command: MemexExtensionCommand) =>
      webExtension.sendCommandBridgeMessage(command),
  };
}
