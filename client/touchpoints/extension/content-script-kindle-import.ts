import { Effect } from "effect";
import { cacheRead, runCacheRead } from "@/features/core/utils/cache-read";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import type { ContentScriptGlobalUILogic } from "@/features/global-ui-state/ui/content-script-global-ui-logic";
import { setupKindleImportLoginCompleteDetector } from "@/features/kindle-import/utils/login-complete-detector";
import { setupKindleImportNotebookDomRpc } from "@/features/kindle-import/utils/notebook-dom-rpc";
import { getKindleSyncNotice } from "@/features/kindle-import/utils/kindle-held-highlights";
import { KINDLE_IMPORT_WINDOW_CONTEXT_MESSAGE_TYPE } from "@/features/kindle-import/utils/messages";
import { isKindleMarketplaceDomain } from "@/features/kindle-import/services/kindle-import-http-service";
import type { ContentScriptServices } from "@/features/core/live/services/content-script/types";
import {
  createFeatureFlagAccessContext,
  isFeatureFlagEnabled,
  type FeatureFlagAccessUser,
} from "@app/common/features/core/utils/settings/feature-flag-access";
import {
  KINDLE_IMPORT_FEATURE_FLAG_ID,
  type FeatureFlagSettingsConfig,
} from "@app/common/features/feature-flags/types";
import type { RuntimeConfig } from "@app/common/features/core/utils/runtime-config";

function getKindleImportLoginOverlayDisplayMode(params: {
  isPopupWindow: boolean;
}): "onboarding" | "popup" {
  return params.isPopupWindow ? "popup" : "onboarding";
}

export function isReadAmazonPage(
  location: Location = window.location,
): boolean {
  return (
    location.hostname.startsWith("read.") &&
    isKindleMarketplaceDomain(location.hostname.replace(/^read\./, ""))
  );
}

function marketplaceDomainFromReadAmazonPage(
  location: Location = window.location,
): string | undefined {
  if (!location.hostname.startsWith("read.")) {
    return undefined;
  }

  return location.hostname.replace(/^read\./, "");
}

function isKindleImportFeatureEnabled(params: {
  featureFlagConfig?: FeatureFlagSettingsConfig | null;
  runtimeConfig: RuntimeConfig;
  user?: FeatureFlagAccessUser | null;
}): boolean {
  return isFeatureFlagEnabled({
    flagId: KINDLE_IMPORT_FEATURE_FLAG_ID,
    config: params.featureFlagConfig,
    context: createFeatureFlagAccessContext({
      user: params.user,
      runtimeConfig: params.runtimeConfig,
    }),
  });
}

async function isCurrentChromeWindowPopup(): Promise<boolean> {
  if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) {
    return false;
  }

  return new Promise((resolve) => {
    const sendRuntimeMessage = chrome.runtime.sendMessage as (
      message: unknown,
      callback: (response?: { isPopup?: boolean }) => void,
    ) => void;

    sendRuntimeMessage(
      { type: KINDLE_IMPORT_WINDOW_CONTEXT_MESSAGE_TYPE },
      (response?: { isPopup?: boolean }) => {
        if (chrome.runtime.lastError) {
          resolve(false);
          return;
        }

        resolve(response?.isPopup === true);
      },
    );
  });
}

function resolveInitialKindleImportPopupOverlay(): {
  displayMode: "popup";
  lastSyncAt: null;
  marketplaceDomain?: string;
} | null {
  if (!isReadAmazonPage()) {
    return null;
  }

  return {
    displayMode: "popup",
    lastSyncAt: null,
    marketplaceDomain: marketplaceDomainFromReadAmazonPage(),
  };
}

export async function setupKindleImportInContentScript(params: {
  globalLogic: ContentScriptGlobalUILogic;
  runtimeConfig: RuntimeConfig;
  webExtension: ContentScriptServices["webExtension"];
  kindleImport: BackgroundModuleRemoteInterfaces["kindleImport"];
  isDisposed: () => boolean;
  addCleanup: (cleanup: () => void | Promise<void>) => void;
}): Promise<void> {
  const {
    globalLogic,
    runtimeConfig,
    webExtension,
    kindleImport,
    isDisposed,
    addCleanup,
  } = params;
  const canUseKindleImport = isKindleImportFeatureEnabled({
    featureFlagConfig:
      globalLogic.plugins.settings.state.settings?.featureFlags.config,
    runtimeConfig,
    user: globalLogic.state.user,
  });

  if (!canUseKindleImport) {
    return;
  }

  addCleanup(setupKindleImportNotebookDomRpc(webExtension));

  const isKindleImportPopupWindow = await isCurrentChromeWindowPopup();
  if (isDisposed()) return;
  const initialKindleImportPopupOverlay = isKindleImportPopupWindow
    ? resolveInitialKindleImportPopupOverlay()
    : null;
  if (initialKindleImportPopupOverlay) {
    globalLogic.showKindleImportLoginComplete(initialKindleImportPopupOverlay);
  }
  const closed = new AbortController();
  addCleanup(() => closed.abort());
  const displayMode = getKindleImportLoginOverlayDisplayMode({
    isPopupWindow: isKindleImportPopupWindow,
  });
  const showLoginComplete = (marketplaceDomain?: string) =>
    Effect.gen(function* () {
      // Without a status the page shows the state before the first sync.
      const settings = yield* cacheRead(() => kindleImport.getStatus()).pipe(
        Effect.map((status) => status.settings),
        Effect.catch(() => Effect.succeed(null)),
      );
      const lastSyncAt = settings?.lastSyncAt ?? null;
      // The first sync has no time yet while a highlight has no book.
      const hasSynced = lastSyncAt || settings?.status === "success";
      if (hasSynced && displayMode !== "popup") {
        globalLogic.showKindleImportNotebookSyncButton({
          marketplaceDomain,
          lastSyncAt,
          notice: getKindleSyncNotice(settings),
          status: settings?.status,
          syncsPerDay: settings?.syncsPerDay ?? 4,
        });
        return;
      }
      globalLogic.showKindleImportLoginComplete({
        displayMode,
        marketplaceDomain,
        lastSyncAt,
      });
    });
  addCleanup(
    setupKindleImportLoginCompleteDetector({
      onLoginComplete: ({ marketplaceDomain }) => {
        void runCacheRead(
          showLoginComplete(marketplaceDomain),
          closed.signal,
        ).catch((error) => {
          if (!closed.signal.aborted) throw error;
        });
      },
    }),
  );
}
