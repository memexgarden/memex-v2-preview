import { Effect } from "effect";
import type { AiProviderConnectionSummary } from "@app/common/features/ai-runtime/types";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import { withRpcSignal } from "@/features/web-extension-rpc/utils/with-rpc-signal";
import { normalizeErrorMessage } from "./auto-tagging-manager-helpers";
import type { AutoTaggingManagerState } from "./auto-tagging-manager-state";

type BgModules = ExtUIContextType["bgModules"];
type GlobalUILogic = ExtUIContextType["globalLogic"];

interface TaskPreferenceDeps<
  Method extends "getTaskPreference" | "updateTaskPreference",
> {
  bgModules: Pick<BgModules, "errorHandling"> & {
    aiExecutions: Pick<BgModules["aiExecutions"], Method>;
  };
}

type ApplyModelPatch = (
  patch: Partial<
    Pick<
      AutoTaggingManagerState,
      "autoTaggingModelPreference" | "modelPreferenceError"
    >
  >,
) => void;

/**
 * Whether an AI prompt can be used. When the provider connections are loaded
 * and none is connected, it asks the user to connect one.
 */
export function requireAiProvider(
  globalLogic: Pick<GlobalUILogic, "showFullScreenOverlay"> & {
    plugins: { settings: Pick<GlobalUILogic["plugins"]["settings"], "state"> };
  },
): boolean {
  const settingsState = globalLogic.plugins.settings.state;
  const hasConnectedAIProvider =
    settingsState.settings?.aiChat.config.aiProviderConnections.some(
      (connection: AiProviderConnectionSummary) =>
        connection.status === "connected",
    ) === true;

  if (
    settingsState.aiProviderConnectionsLoadState === "success" &&
    !hasConnectedAIProvider
  ) {
    globalLogic.showFullScreenOverlay(
      "ai-provider-connection-required",
      {
        title: "Connect your AI subscription to use auto-tagging",
        subtitle:
          "Pick one of the AI subscriptions we support, then add your AI prompt rule.",
      },
      "document-body",
      false,
      true,
      true,
    );
    return false;
  }
  return true;
}

/** Loads the connections and the model lists that are not cached yet. */
export function loadProviderRuntimeModels(
  deps: {
    globalLogic: {
      plugins: {
        settings: Pick<
          GlobalUILogic["plugins"]["settings"],
          "loadMissingProviderRuntimeModels" | "refreshDeferredSettings"
        >;
      };
    };
  },
  params: { signal: AbortSignal; applyPatch: ApplyModelPatch },
): Effect.Effect<void, unknown> {
  const { signal, applyPatch } = params;
  const settings = deps.globalLogic.plugins.settings;
  return Effect.gen(function* () {
    yield* Effect.tryPromise({
      try: () => settings.refreshDeferredSettings(),
      catch: (error) => error,
    });
    if (signal.aborted) return;
    // The settings plugin reports a failed list to the error system.
    yield* Effect.tryPromise({
      try: () => settings.loadMissingProviderRuntimeModels(),
      catch: (error) => error,
    });
  }).pipe(
    Effect.tapError((error) =>
      Effect.sync(() => {
        if (signal.aborted) return;
        applyPatch({
          modelPreferenceError: `Could not load the available models: ${normalizeErrorMessage(error)}`,
        });
      }),
    ),
  );
}

export function loadAutoTaggingModelPreference(
  deps: TaskPreferenceDeps<"getTaskPreference">,
  params: { signal: AbortSignal; applyPatch: ApplyModelPatch },
): Effect.Effect<void, unknown> {
  const { signal, applyPatch } = params;
  return Effect.gen(function* () {
    const preference = yield* Effect.tryPromise({
      try: (readSignal) =>
        withRpcSignal(
          deps.bgModules.aiExecutions,
          readSignal,
        ).getTaskPreference("auto_tagging"),
      catch: (error) => error,
    });
    if (signal.aborted) return;
    applyPatch({ autoTaggingModelPreference: preference ?? null });
  }).pipe(
    Effect.tapError((error) =>
      Effect.sync(() => {
        if (signal.aborted) return;
        deps.bgModules.errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: {
            context: "Auto-tagging model preference load failed",
            errorClass: "red",
          },
        });
        applyPatch({
          modelPreferenceError: `Could not load the auto-tagging model: ${normalizeErrorMessage(error)}`,
        });
      }),
    ),
  );
}

/**
 * Shows the picked model at once, then saves it.
 *
 * Rule W: the save and the report of its failure run to the end after
 * cleanup. The signal only stops the state changes.
 */
export function saveAutoTaggingModel(
  deps: TaskPreferenceDeps<"updateTaskPreference">,
  params: {
    modelId: string;
    previous: AutoTaggingManagerState["autoTaggingModelPreference"];
    signal: AbortSignal;
    applyPatch: ApplyModelPatch;
  },
): Effect.Effect<void, unknown> {
  const { modelId, previous, signal, applyPatch } = params;
  return Effect.uninterruptible(
    Effect.gen(function* () {
      const betaEnabled = previous?.betaEnabled ?? true;
      applyPatch({
        autoTaggingModelPreference: {
          taskKind: "auto_tagging",
          connectionId: null,
          modelId,
          betaEnabled,
          updatedAt: previous?.updatedAt ?? new Date().toISOString(),
        },
      });
      const preference = yield* Effect.tryPromise({
        try: () =>
          deps.bgModules.aiExecutions.updateTaskPreference("auto_tagging", {
            connectionId: null,
            modelId,
            betaEnabled,
          }),
        catch: (error) => error,
      });
      if (signal.aborted) return;
      applyPatch({ autoTaggingModelPreference: preference });
    }).pipe(
      Effect.catch((error) => {
        // oxlint-disable-next-line architecture/logic-signal -- Rule W requires reporting a submitted preference failure after cleanup.
        deps.bgModules.errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: {
            context: "Auto-tagging model preference update failed",
            errorClass: "red",
          },
        });
        if (!signal.aborted) {
          applyPatch({ autoTaggingModelPreference: previous });
        }
        return Effect.fail(
          new Error(
            `Could not change the auto-tagging model: ${normalizeErrorMessage(error)}`,
            { cause: error },
          ),
        );
      }),
    ),
  );
}
