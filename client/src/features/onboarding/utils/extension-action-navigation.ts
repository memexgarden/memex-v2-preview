import { Effect } from "effect";
import type { BackgroundModuleDeps } from "@/features/core/live/background-worker/common";
import {
  isMemexGetStartedPage,
  isMemexUrl,
  getMemexUrl,
} from "@/features/core/utils/memex-url-utils";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { buildSharedExternalUrlPath } from "@app/common/features/core/utils/content/shared-link-url";
import { detectContentType } from "@app/common/features/core/utils/content/content-entity-utils";
import { EXTENSION_ONBOARDING_QUERY_PARAM } from "@app/common/features/core/utils/onboarding/extension-onboarding-progress";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";

const call = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: (error) => error });

export function setupExtensionInstallAuthNavigation({
  webExtAPIs,
  logger,
}: {
  webExtAPIs: typeof chrome;
  logger: LoggerServiceInterface;
}): void {
  webExtAPIs.runtime.onInstalled.addListener((details) => {
    if (details.reason !== "install") {
      return;
    }

    void runBoundaryEffect(openExtensionOnboarding(webExtAPIs)).catch(
      (error) => {
        logger.error("Failed to open extension onboarding", { error });
      },
    );
  });
}

function openExtensionOnboarding(
  webExtAPIs: typeof chrome,
): Effect.Effect<void, unknown> {
  const { tabs } = webExtAPIs;
  // The auth page syncs the web login into the extension; the auth background then hands off to the tutorial.
  const onboardingUrl = getMemexUrl(
    `/auth?${EXTENSION_ONBOARDING_QUERY_PARAM}=1`,
  );
  return Effect.gen(function* () {
    const existingTabs = yield* call(() => tabs.query({}));
    const getStartedTabId = existingTabs.find((tab) => {
      const tabUrl = tab.url ?? tab.pendingUrl;
      return (
        tab.id != null &&
        typeof tabUrl === "string" &&
        isMemexGetStartedPage(tabUrl)
      );
    })?.id;
    const page = { url: onboardingUrl, active: true };
    yield* call(() =>
      getStartedTabId != null
        ? tabs.update(getStartedTabId, page)
        : tabs.create(page),
    );
  });
}

function resolvePdfSourceUrlFromTabUrl(tabUrl: string): string | null {
  const trimmedUrl = tabUrl.trim();
  if (!trimmedUrl) {
    return null;
  }

  if (detectContentType(trimmedUrl) === "pdf") {
    return trimmedUrl;
  }

  try {
    const parsedUrl = new URL(trimmedUrl);
    const pathname = parsedUrl.pathname.toLowerCase();

    if (parsedUrl.hostname.toLowerCase() === "arxiv.org") {
      if (pathname.startsWith("/pdf/")) {
        return trimmedUrl;
      }
    }

    const embeddedPdfSrc =
      parsedUrl.protocol === "chrome-extension:"
        ? parsedUrl.searchParams.get("src")
        : null;
    if (embeddedPdfSrc?.trim()) {
      const decodedPdfSrc = decodeURIComponent(embeddedPdfSrc.trim());
      return resolvePdfSourceUrlFromTabUrl(decodedPdfSrc);
    }
  } catch {
    return null;
  }

  return null;
}

function resolvePdfViewerRedirectUrlForAction(params: {
  tabUrl?: string;
}): string | null {
  const trimmedUrl = params.tabUrl?.trim();
  if (!trimmedUrl) {
    return null;
  }

  const pdfSourceUrl = resolvePdfSourceUrlFromTabUrl(trimmedUrl);
  if (!pdfSourceUrl) {
    return null;
  }

  try {
    const parsedUrl = new URL(pdfSourceUrl);
    if (
      isMemexUrl(pdfSourceUrl) &&
      parsedUrl.pathname.replace(/\/$/, "") === "/read"
    ) {
      return null;
    }
  } catch {
    return null;
  }

  return getMemexUrl(
    buildSharedExternalUrlPath({ url: pdfSourceUrl, mode: "notes" }),
  );
}

/** Handles a click on the extension button in the browser toolbar. */
export function openFromExtensionAction({
  tab,
  onboardingUrl,
  auth,
  webExtAPIs,
  contentScriptRpcClient,
}: {
  tab: chrome.tabs.Tab;
  onboardingUrl: string;
  auth: Pick<BackgroundModuleDeps["services"]["auth"], "getCurrentUser">;
} & Pick<
  BackgroundModuleDeps,
  "webExtAPIs" | "contentScriptRpcClient"
>): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const user = yield* call(() => auth.getCurrentUser());
    if (!user) {
      yield* call(() => webExtAPIs.tabs.create({ url: onboardingUrl }));
      return;
    }

    const tabId = tab.id;
    if (!tabId) {
      return;
    }

    const viewerRedirectUrl = resolvePdfViewerRedirectUrlForAction({
      tabUrl: tab.url ?? tab.pendingUrl,
    });
    if (viewerRedirectUrl) {
      yield* call(() =>
        webExtAPIs.tabs.update(tabId, { url: viewerRedirectUrl }),
      );
      return;
    }

    // The content script can be not ready, or the tab not accessible.
    yield* call(() =>
      contentScriptRpcClient({ tabId }).ui.toggleSidebar({ forceOpen: true }),
    ).pipe(Effect.ignore);
  });
}
