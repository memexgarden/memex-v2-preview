import { Effect } from "effect";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import type { SubstackImportInput } from "../logic/types";
import type { SubstackImportBridgeServiceInterface } from "../services/types";

export async function startSubstackImportFlow(params: {
  bgModules: Pick<
    BackgroundModuleRemoteInterfaces,
    "substackImport" | "errorHandling"
  >;
  bridgeService: SubstackImportBridgeServiceInterface;
  input: SubstackImportInput;
}): Promise<void> {
  try {
    if (params.bridgeService.canUseDirectExtensionRuntime()) {
      const state = await params.bgModules.substackImport.importFromUrl(
        params.input,
      );
      if (state.status === "error") {
        throw new Error(state.lastError ?? "Substack import failed");
      }
      return;
    }
    // An accepted import command finishes after its page closes, so it has no signal.
    await Effect.runPromise(
      params.bridgeService.sendStartImportCommand(params.input),
    );
  } catch (error) {
    params.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context: "substack-import:start-import",
        errorClass: "yellow",
      },
    });
    throw error;
  }
}
