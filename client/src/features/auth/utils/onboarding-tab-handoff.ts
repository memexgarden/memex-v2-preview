import {
  isMemexGetStartedPage,
  isMemexPage,
} from "@/features/core/utils/memex-url-utils";
import type { HydrationContext } from "./hydrate-current-user";
import {
  isExtensionOnboardingEntryUrl,
  resolveOnboardingHandoff,
} from "./onboarding-handoff-target";
import type { AuthOperationContext } from "./operation-context";

type OnboardingTabsContext = HydrationContext & {
  sessionLink: Pick<
    AuthOperationContext["sessionLink"],
    "isOnboardingHandoffInProgress"
  >;
};

/** After a sign-in in the extension, the open onboarding tabs continue. */
export async function handoffOnboardingTabsAfterSignIn(
  context: OnboardingTabsContext & Pick<AuthOperationContext, "errorHandling">,
): Promise<void> {
  const { extensionBrowser, errorHandling, sessionLink } = context;
  if (
    !extensionBrowser.hasTabs() ||
    !extensionBrowser.hasTabMethod("query") ||
    !extensionBrowser.hasTabMethod("update") ||
    sessionLink.isOnboardingHandoffInProgress
  ) {
    return;
  }
  const onboardingTabs = (await extensionBrowser.queryTabs()).filter((tab) => {
    const tabUrl = tab.url ?? tab.pendingUrl;
    return (
      tab.id != null &&
      typeof tabUrl === "string" &&
      (isMemexPage(tabUrl) || isMemexGetStartedPage(tabUrl)) &&
      isExtensionOnboardingEntryUrl(tabUrl)
    );
  });
  if (onboardingTabs.length === 0) {
    return;
  }
  sessionLink.isOnboardingHandoffInProgress = true;
  try {
    const handoff = await resolveOnboardingHandoff(context);
    if (!handoff.url) {
      return;
    }
    const [primaryTab, ...extraTabs] = onboardingTabs;
    if (primaryTab?.id != null) {
      await extensionBrowser.updateTab(primaryTab.id, {
        url: handoff.url,
      });
    }
    if (extensionBrowser.hasTabMethod("remove") && extraTabs.length > 0) {
      await Promise.allSettled(
        extraTabs
          .filter((tab): tab is typeof tab & { id: number } => tab.id != null)
          .map((tab) => extensionBrowser.removeTab(tab.id)),
      );
    }
  } catch (error) {
    errorHandling.captureError(error, {
      context: "Extension onboarding tab handoff after sign-in",
      errorClass: "yellow",
    });
  } finally {
    sessionLink.isOnboardingHandoffInProgress = false;
  }
}

/** After a sign-in through the web app, onboarding continues in one tab. */
export async function activateExistingGetStartedTab(
  context: OnboardingTabsContext,
  params: {
    sourceTabId: number | null;
    sourceTabUrl: string | null;
  },
): Promise<void> {
  const { extensionBrowser, logger, sessionLink } = context;
  const sourceTabId = params.sourceTabId;
  if (
    sourceTabId == null ||
    !extensionBrowser.hasTabs() ||
    !extensionBrowser.hasTabMethod("query") ||
    !extensionBrowser.hasTabMethod("remove")
  ) {
    return;
  }
  let sourceTabUrl = params.sourceTabUrl;
  if (extensionBrowser.hasTabMethod("get")) {
    let sourceTab: {
      url?: string;
      pendingUrl?: string;
    } | null = null;
    try {
      sourceTab = await extensionBrowser.getTab(sourceTabId);
    } catch {
      return;
    }
    sourceTabUrl = sourceTab?.url ?? sourceTab?.pendingUrl ?? sourceTabUrl;
  }
  if (
    !sourceTabUrl ||
    (!isMemexPage(sourceTabUrl) && !isMemexGetStartedPage(sourceTabUrl))
  ) {
    return;
  }
  const getStartedTabs = (await extensionBrowser.queryTabs()).filter((tab) => {
    const tabUrl = tab.url ?? tab.pendingUrl;
    return (
      tab.id != null &&
      typeof tabUrl === "string" &&
      isMemexGetStartedPage(tabUrl)
    );
  });
  const extensionOnboardingRequested =
    isExtensionOnboardingEntryUrl(sourceTabUrl) ||
    getStartedTabs.some((tab) =>
      isExtensionOnboardingEntryUrl(tab.url ?? tab.pendingUrl ?? ""),
    );
  if (
    !extensionOnboardingRequested ||
    sessionLink.isOnboardingHandoffInProgress
  ) {
    return;
  }
  sessionLink.isOnboardingHandoffInProgress = true;
  try {
    const handoff = await resolveOnboardingHandoff(context);
    if (!handoff.url) {
      return;
    }
    if (handoff.keepGetStartedTab) {
      const getStartedTab =
        getStartedTabs.find((tab) => tab.id === sourceTabId) ??
        getStartedTabs.find((tab) =>
          isExtensionOnboardingEntryUrl(tab.url ?? tab.pendingUrl ?? ""),
        ) ??
        getStartedTabs[0];
      const targetTabId = getStartedTab?.id ?? sourceTabId;
      if (extensionBrowser.hasTabMethod("update")) {
        await extensionBrowser.updateTab(targetTabId, {
          active: true,
          ...(getStartedTab != null &&
          isExtensionOnboardingEntryUrl(
            getStartedTab.url ?? getStartedTab.pendingUrl ?? "",
          )
            ? {}
            : {
                url: handoff.url,
              }),
        });
        if (
          getStartedTab?.windowId != null &&
          extensionBrowser.hasWindowUpdate()
        ) {
          await extensionBrowser
            .updateWindow(getStartedTab.windowId, {
              focused: true,
            })
            .catch(() => {});
        }
      }
      const tabsToClose =
        targetTabId === sourceTabId ||
        !isExtensionOnboardingEntryUrl(sourceTabUrl)
          ? []
          : [sourceTabId];
      await Promise.allSettled(
        tabsToClose.map((tabId) => extensionBrowser.removeTab(tabId)),
      );
      return;
    }
    if (!extensionBrowser.hasTabMethod("create")) {
      return;
    }
    const onboardingTab = await extensionBrowser.createTab({
      url: handoff.url,
      active: true,
    });
    if (onboardingTab.windowId != null && extensionBrowser.hasWindowUpdate()) {
      await extensionBrowser
        .updateWindow(onboardingTab.windowId, {
          focused: true,
        })
        .catch(() => {});
    }
    const tabsToClose = new Set<number>();
    for (const tab of getStartedTabs) {
      if (
        tab.id != null &&
        isExtensionOnboardingEntryUrl(tab.url ?? tab.pendingUrl ?? "")
      ) {
        tabsToClose.add(tab.id);
      }
    }
    if (isExtensionOnboardingEntryUrl(sourceTabUrl)) {
      tabsToClose.add(sourceTabId);
    }
    await Promise.allSettled(
      [...tabsToClose].map((tabId) => extensionBrowser.removeTab(tabId)),
    );
  } catch (error) {
    logger.error("Failed to open onboarding handoff tab after auth sync", {
      error,
    });
  } finally {
    sessionLink.isOnboardingHandoffInProgress = false;
  }
}
