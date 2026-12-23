import { Effect } from "effect";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import type { KindleImportBridgeServiceInterface } from "../services/types";

export const KINDLE_IMPORT_DEFAULT_SYNCS_PER_DAY = 4;

type KindleImportFlowBgModules = Pick<
  BackgroundModuleRemoteInterfaces,
  "kindleImport" | "errorHandling"
>;

export async function startKindleImportLoginFlow(params: {
  bgModules: KindleImportFlowBgModules;
  bridgeService: KindleImportBridgeServiceInterface;
  marketplaceDomain?: string;
  syncsPerDay?: number;
}): Promise<void> {
  const syncsPerDay = params.syncsPerDay ?? KINDLE_IMPORT_DEFAULT_SYNCS_PER_DAY;

  if (params.bridgeService.canUseDirectExtensionRuntime()) {
    await params.bgModules.kindleImport.startLoginFlow({
      marketplaceDomain: params.marketplaceDomain,
      syncsPerDay,
    });
    return;
  }

  try {
    // An accepted import command finishes after its page closes, so it has no signal.
    await Effect.runPromise(
      params.bridgeService.sendStartLoginCommand({
        marketplaceDomain: params.marketplaceDomain,
        syncsPerDay,
      }),
    );
  } catch (error) {
    captureBridgeError(params.bgModules, error, "kindle-import:start-login");
    throw error;
  }
}

export async function forceKindleImportSync(params: {
  bgModules: KindleImportFlowBgModules;
  bridgeService: KindleImportBridgeServiceInterface;
  marketplaceDomain?: string;
}): Promise<void> {
  if (params.bridgeService.canUseDirectExtensionRuntime()) {
    await params.bgModules.kindleImport.manualSync({
      marketplaceDomain: params.marketplaceDomain,
    });
    return;
  }

  try {
    // An accepted import command finishes after its page closes, so it has no signal.
    await Effect.runPromise(
      params.bridgeService.sendForceSyncCommand({
        marketplaceDomain: params.marketplaceDomain,
      }),
    );
  } catch (error) {
    captureBridgeError(params.bgModules, error, "kindle-import:force-sync");
    throw error;
  }
}

function captureBridgeError(
  bgModules: KindleImportFlowBgModules,
  error: unknown,
  context: string,
): void {
  bgModules.errorHandling.events.emitDetached({
    type: "captureError",
    error,
    options: { context, errorClass: "yellow" },
  });
}
