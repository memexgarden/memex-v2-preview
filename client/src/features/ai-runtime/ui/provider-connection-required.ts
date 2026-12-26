import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { waitForAbort } from "@/features/core/utils/cache-read";
import { trackAccount } from "@/features/core/utils/track-account";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import {
  hasConnectedAIProvider,
  type AISubscriptionSetupCheckResult,
} from "../types";

const CHECK_FAILED_MESSAGE =
  "Could not check your AI connection. Try again in a moment.";

type AISubscriptionSetupGlobalLogic = Pick<
  ExtUIContextType["globalLogic"],
  "plugins" | "showFullScreenOverlay"
> &
  Partial<Pick<ExtUIContextType["globalLogic"], "state" | "subscribe">>;

/**
 * The page can open a chat before its first load, for example from the address
 * of that chat. The connections load only after the settings load of the
 * account, which is the last step of the page load.
 */
function waitForSettingsLoad(
  globalLogic: AISubscriptionSetupGlobalLogic,
): Effect.Effect<void> {
  const settingsPlugin = globalLogic.plugins.settings;
  const isWaiting = () => {
    const loadState = globalLogic.state?.loadState;
    return (
      loadState === "pristine" ||
      loadState === "running" ||
      settingsPlugin.state.settingsLoadState === "running"
    );
  };
  return Effect.callback<void>((resume) => {
    if (!globalLogic.subscribe || !isWaiting()) {
      resume(Effect.void);
      return;
    }
    const check = () => {
      if (isWaiting()) return;
      stop();
      resume(Effect.void);
    };
    const unsubscribeGlobal = globalLogic.subscribe(check);
    const unsubscribeSettings = settingsPlugin.subscribe(check);
    const stop = () => {
      unsubscribeGlobal();
      unsubscribeSettings();
    };
    return Effect.sync(stop);
  });
}

/** Ends without a failure when the caller stops waiting. */
function loadProviderConnections(
  globalLogic: AISubscriptionSetupGlobalLogic,
  signal: AbortSignal | undefined,
): Effect.Effect<void, unknown> {
  const load = waitForSettingsLoad(globalLogic).pipe(
    Effect.andThen(
      Effect.tryPromise({
        try: () => globalLogic.plugins.settings.refreshDeferredSettings(),
        catch: (error) => error,
      }),
    ),
  );
  return signal ? Effect.raceFirst(waitForAbort(signal), load) : load;
}

/**
 * Checks whether an AI provider is connected and opens the AI subscription
 * setup (a bottom sheet on the phone dashboard) when none is connected.
 * Waits for the initial global settings load and deferred provider-connection
 * refresh before deciding, and returns a structured result so callers can
 * render persistent inline errors and capture uncaptured failures.
 */
export function checkAISubscriptionSetupIfMissing(
  globalLogic: AISubscriptionSetupGlobalLogic,
  options?: {
    signal?: AbortSignal;
    emitErrorToast?: Pick<ExtUIContextType["events"], "emitDetached">;
  },
): Promise<AISubscriptionSetupCheckResult> {
  return runBoundaryEffect(checkSubscriptionSetupEffect(globalLogic, options));
}

function checkSubscriptionSetupEffect(
  globalLogic: AISubscriptionSetupGlobalLogic,
  options?: Parameters<typeof checkAISubscriptionSetupIfMissing>[1],
): Effect.Effect<AISubscriptionSetupCheckResult, unknown> {
  return Effect.gen(function* () {
    const settingsPlugin = globalLogic.plugins.settings;
    if (
      settingsPlugin.state.settingsLoadState !== "success" ||
      settingsPlugin.state.aiProviderConnectionsLoadState !== "success"
    ) {
      const isSameAccount = trackAccount(() => globalLogic.state ?? {});
      yield* loadProviderConnections(globalLogic, options?.signal);
      // The check of an account that left must not report to the next one.
      if (options?.signal?.aborted || !isSameAccount()) {
        return {
          status: "error",
          message: CHECK_FAILED_MESSAGE,
          error: new Error("AI connection check aborted"),
          alreadyCaptured: true,
        };
      }
    }
    const {
      settingsLoadState,
      settingsLoadError,
      aiProviderConnectionsLoadState,
      aiProviderConnectionsLoadError,
      settings,
    } = settingsPlugin.state;
    if (
      settingsLoadState !== "success" ||
      aiProviderConnectionsLoadState !== "success"
    ) {
      const detail =
        aiProviderConnectionsLoadError ??
        settingsLoadError ??
        globalLogic.state?.loadError ??
        null;
      options?.emitErrorToast?.emitDetached({
        type: "showError",
        errorCategory: "red",
        message: CHECK_FAILED_MESSAGE,
      });
      return {
        status: "error",
        message: CHECK_FAILED_MESSAGE,
        error: new Error(
          detail ??
            `AI connection check incomplete (settingsLoadState=${settingsLoadState}, aiProviderConnectionsLoadState=${aiProviderConnectionsLoadState})`,
        ),
        // SettingsGlobalLogicPlugin reports aiProviderConnectionsLoadState === 'error'
        // to the error system in captureSettingsRefreshError.
        alreadyCaptured: aiProviderConnectionsLoadState === "error",
      };
    }
    if (hasConnectedAIProvider(settings?.aiChat.config.aiProviderConnections)) {
      return { status: "connected" };
    }
    globalLogic.showFullScreenOverlay(
      "ai-subscription-setup",
      undefined,
      "document-body",
      false,
      true,
      true,
    );
    return { status: "setup-shown" };
  });
}

/**
 * Shows the AI subscription setup (a bottom sheet on the phone dashboard)
 * when no AI provider is connected. Loads the connections first when the
 * dashboard has not loaded them yet; when they cannot be loaded, shows that
 * error instead. True when the setup or the error was shown.
 */
export async function showAISubscriptionSetupIfMissing(
  globalLogic: AISubscriptionSetupGlobalLogic,
  events: Pick<ExtUIContextType["events"], "emitDetached">,
): Promise<boolean> {
  const result = await checkAISubscriptionSetupIfMissing(globalLogic, {
    emitErrorToast: events,
  });
  return result.status !== "connected";
}
