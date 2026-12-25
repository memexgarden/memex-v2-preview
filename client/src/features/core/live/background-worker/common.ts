import type { OffscreenDocumentServiceInterface } from "@/features/offscreen-runtime/types";
import type { ContentScriptRemoteInterface } from "@/features/core/live/content-script/types";
import type { OptionsScriptRemoteInterface } from "@/features/core/live/options-script/types";
import type { RemoteClient } from "@/features/web-extension-rpc/utils/web-extension-rpc";
import type { BackgroundServices } from "@/features/core/live/services/background/types";
import type { StorageModules } from "@/features/core/live/storage/types";
import type { RemotelyCallableInterface } from "@/features/core/utils/rpc/types";
import type { ComposerServiceInterface } from "@/features/chatgpt-composer/types";
import type { ErrorHandlingServiceInterface } from "@/features/error-handling/services/types";
import type { OnboardingBackgroundRemoteInterface } from "@/features/onboarding/logic/types";
import type { PageInteractionsBackgroundRemoteInterface } from "@/features/page-interactions/logic/types";
import type { WakeEvents } from "@/features/core/live/background-worker/wake-events";
import { isOnboardingContentType } from "@app/common/features/core/utils/onboarding/onboarding-content-types";

export type { RemotelyCallableInterface as BackgroundModuleRemoteInterface };

export interface BackgroundModuleDeps {
  webExtAPIs: typeof chrome;
  /** Only the extension's service worker stops and starts again. */
  wakeEvents?: WakeEvents;
  services: BackgroundServices;
  storage: StorageModules;
  contentScriptRpcClient: RemoteClient<ContentScriptRemoteInterface>;
  optionsScriptRpcClient: RemoteClient<OptionsScriptRemoteInterface>;
  disableExtensionAuthSync?: boolean;
  composerService?: ComposerServiceInterface;
  offscreenDocuments?: OffscreenDocumentServiceInterface;
}

/**
 * Only the extension's MV3 service worker has no `window`. Every other runtime
 * replaces `globalThis.chrome` with a mock, so comparing `webExtAPIs` with it
 * does not tell them apart.
 */
export const isExtensionServiceWorker = typeof window === "undefined";

/**
 * Saving onboarding content moves an in-progress onboarding path forward. The
 * listener lives here, not in the onboarding module, so that module loads on
 * the first such save instead of at boot.
 */
export function trackOnboardingContentSaves(params: {
  pageInteractions: Pick<PageInteractionsBackgroundRemoteInterface, "events">;
  onboarding: Pick<OnboardingBackgroundRemoteInterface, "trackContentSaved">;
  errorHandling: Pick<ErrorHandlingServiceInterface, "captureError">;
}): void {
  params.pageInteractions.events.listen((event) => {
    if (event.type !== "entityCreated" && event.type !== "entityUpdated") {
      return;
    }
    if (!isOnboardingContentType(event.entity.type)) return;
    void params.onboarding
      .trackContentSaved({ contentType: event.entity.type })
      .catch((error) => {
        params.errorHandling.captureError(error, {
          context: "onboarding:track-content-saved",
          errorClass: "yellow",
        });
      });
  });
}
