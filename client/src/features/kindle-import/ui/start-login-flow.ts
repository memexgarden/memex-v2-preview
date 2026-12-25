import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import type { KindleImportBridgeServiceInterface } from "../services/types";
import { getKindleSyncNotice } from "../utils/kindle-held-highlights";

export const KINDLE_IMPORT_DEFAULT_SYNCS_PER_DAY = 4;

type KindleImportFlowBgModules = Pick<
  BackgroundModuleRemoteInterfaces,
  "kindleImport" | "errorHandling"
>;

/** Runs one import command, in this extension or over the bridge of the page. */
function runImportCommand<Output>(params: {
  bgModules: KindleImportFlowBgModules;
  bridgeService: KindleImportBridgeServiceInterface;
  context: string;
  runInExtension: () => Promise<Output>;
  sendToBridge: () => Effect.Effect<Output, unknown>;
}): Effect.Effect<Output, unknown> {
  return Effect.suspend(() =>
    params.bridgeService.canUseDirectExtensionRuntime()
      ? Effect.tryPromise({
          try: params.runInExtension,
          catch: (error) => error,
        })
      : params
          .sendToBridge()
          .pipe(
            Effect.tapError((error) =>
              Effect.sync(() =>
                captureBridgeError(params.bgModules, error, params.context),
              ),
            ),
          ),
  ).pipe(
    // An accepted import command finishes after its page closes.
    Effect.uninterruptible,
  );
}

export function startKindleImportLoginFlow(params: {
  bgModules: KindleImportFlowBgModules;
  bridgeService: KindleImportBridgeServiceInterface;
  marketplaceDomain?: string;
  syncsPerDay?: number;
}): Promise<void> {
  const input = {
    marketplaceDomain: params.marketplaceDomain,
    syncsPerDay: params.syncsPerDay ?? KINDLE_IMPORT_DEFAULT_SYNCS_PER_DAY,
  };
  return runBoundaryEffect(
    runImportCommand({
      ...params,
      context: "kindle-import:start-login",
      runInExtension: async () => {
        await params.bgModules.kindleImport.startLoginFlow(input);
      },
      sendToBridge: () => params.bridgeService.sendStartLoginCommand(input),
    }),
  );
}

type ForceSyncParams = {
  bgModules: KindleImportFlowBgModules;
  bridgeService: KindleImportBridgeServiceInterface;
  marketplaceDomain?: string;
};

/** Gives the message of a sync that saved only a part of the highlights. */
export function forceKindleImportSyncEffect(
  params: ForceSyncParams,
): Effect.Effect<string | undefined, unknown> {
  const input = { marketplaceDomain: params.marketplaceDomain };
  return runImportCommand({
    ...params,
    context: "kindle-import:force-sync",
    runInExtension: async () => {
      const { settings } =
        await params.bgModules.kindleImport.manualSync(input);
      return getKindleSyncNotice(settings) ?? undefined;
    },
    sendToBridge: () => params.bridgeService.sendForceSyncCommand(input),
  });
}

/** The form for the interface capabilities, which answer with a Promise. */
export function forceKindleImportSync(
  params: ForceSyncParams,
): Promise<string | undefined> {
  return runBoundaryEffect(forceKindleImportSyncEffect(params));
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
