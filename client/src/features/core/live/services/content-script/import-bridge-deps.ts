import { Effect } from "effect";
import type { MemexExtensionCommand } from "@app/common/features/web-extension-api/utils/command-bridge-protocol";
import type { WebExtensionServiceInterface } from "@/features/web-extension-api/types";

/** What the Kindle and Substack import bridges need from the extension. */
export function getImportBridgeDeps(
  webExtension: Pick<
    WebExtensionServiceInterface,
    "hasRuntimeId" | "sendCommandBridgeMessage"
  >,
) {
  return {
    hasRuntimeId: (options: { excludedIds: string[] }) =>
      webExtension.hasRuntimeId(options),
    // An accepted import command finishes after its page closes, so it has no signal.
    sendCommandBridgeMessage: (command: MemexExtensionCommand) =>
      Effect.runPromise(webExtension.sendCommandBridgeMessage(command)),
  };
}
