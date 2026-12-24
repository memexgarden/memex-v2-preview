import { Effect } from "effect";
import { AccountChangedError } from "@/features/core/utils/require-current-account";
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

const call = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: (error) => error });

const isOnboardingEntryTab = (tab: { url?: string; pendingUrl?: string }) =>
  isExtensionOnboardingEntryUrl(tab.url ?? tab.pendingUrl ?? "");

/** After a sign-in in the extension, the open onboarding tabs continue. */
export function handoffOnboardingTabsAfterSignIn(
  context: OnboardingTabsContext & Pick<AuthOperationContext, "errorHandling">,
): Effect.Effect<void, unknown> {
  const { extensionBrowser, errorHandling, sessionLink } = context;
  return Effect.gen(function* () {
    if (
      !extensionBrowser.hasTabs() ||
      !extensionBrowser.hasTabMethod("query") ||
      !extensionBrowser.hasTabMethod("update") ||
      sessionLink.isOnboardingHandoffInProgress
    ) {
      return;
    }
    const openTabs = yield* call(() => extensionBrowser.queryTabs());
    const onboardingTabs = openTabs.filter((tab) => {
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
    yield* Effect.gen(function* () {
      const { url } = yield* resolveOnboardingHandoff(context);
      const [primaryTab, ...extraTabs] = onboardingTabs;
      const primaryTabId = primaryTab?.id;
      if (primaryTabId != null) {
        yield* call(() => extensionBrowser.updateTab(primaryTabId, { url }));
      }
      if (extensionBrowser.hasTabMethod("remove")) {
        yield* closeTabs(
          extensionBrowser,
          extraTabs.map((tab) => tab.id),
        );
      }
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          // The next account continues its own onboarding.
          if (error instanceof AccountChangedError) return;
          errorHandling.captureError(error, {
            context: "Extension onboarding tab handoff after sign-in",
            errorClass: "yellow",
          });
        }),
      ),
      Effect.ensuring(endHandoff(sessionLink)),
    );
  });
}

const endHandoff = (sessionLink: OnboardingTabsContext["sessionLink"]) =>
  Effect.sync(() => {
    sessionLink.isOnboardingHandoffInProgress = false;
  });

/** A tab that the user closed already needs no report. */
function closeTabs(
  extensionBrowser: OnboardingTabsContext["extensionBrowser"],
  tabIds: Iterable<number | undefined>,
): Effect.Effect<void> {
  return Effect.promise(() =>
    Promise.allSettled(
      [...tabIds]
        .filter((tabId) => tabId != null)
        .map((tabId) => extensionBrowser.removeTab(tabId)),
    ),
  );
}

function focusWindow(
  extensionBrowser: OnboardingTabsContext["extensionBrowser"],
  windowId: number | undefined,
): Effect.Effect<void> {
  if (windowId == null || !extensionBrowser.hasWindowUpdate()) {
    return Effect.void;
  }
  return Effect.ignore(
    call(() => extensionBrowser.updateWindow(windowId, { focused: true })),
  );
}

/** After a sign-in through the web app, onboarding continues in one tab. */
export function activateExistingGetStartedTab(
  context: OnboardingTabsContext,
  params: {
    sourceTabId: number | null;
    sourceTabUrl: string | null;
  },
): Effect.Effect<void, unknown> {
  const { extensionBrowser, logger, sessionLink } = context;
  return Effect.gen(function* () {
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
      const sourceTab = yield* call(() =>
        extensionBrowser.getTab(sourceTabId),
      ).pipe(Effect.catch(() => Effect.succeed(null)));
      if (!sourceTab) return;
      sourceTabUrl = sourceTab.url ?? sourceTab.pendingUrl ?? sourceTabUrl;
    }
    if (
      !sourceTabUrl ||
      (!isMemexPage(sourceTabUrl) && !isMemexGetStartedPage(sourceTabUrl))
    ) {
      return;
    }
    const openTabs = yield* call(() => extensionBrowser.queryTabs());
    const getStartedTabs = openTabs.filter((tab) => {
      const tabUrl = tab.url ?? tab.pendingUrl;
      return (
        tab.id != null &&
        typeof tabUrl === "string" &&
        isMemexGetStartedPage(tabUrl)
      );
    });
    const isOnboardingSource = isExtensionOnboardingEntryUrl(sourceTabUrl);
    const extensionOnboardingRequested =
      isOnboardingSource || getStartedTabs.some(isOnboardingEntryTab);
    if (
      !extensionOnboardingRequested ||
      sessionLink.isOnboardingHandoffInProgress
    ) {
      return;
    }
    sessionLink.isOnboardingHandoffInProgress = true;
    yield* Effect.gen(function* () {
      const { url, keepGetStartedTab } =
        yield* resolveOnboardingHandoff(context);
      if (keepGetStartedTab) {
        const getStartedTab =
          getStartedTabs.find((tab) => tab.id === sourceTabId) ??
          getStartedTabs.find(isOnboardingEntryTab) ??
          getStartedTabs[0];
        const targetTabId = getStartedTab?.id ?? sourceTabId;
        if (extensionBrowser.hasTabMethod("update")) {
          const isOpen = getStartedTab && isOnboardingEntryTab(getStartedTab);
          yield* call(() =>
            extensionBrowser.updateTab(targetTabId, {
              active: true,
              ...(isOpen ? {} : { url }),
            }),
          );
          yield* focusWindow(extensionBrowser, getStartedTab?.windowId);
        }
        if (targetTabId !== sourceTabId && isOnboardingSource) {
          yield* closeTabs(extensionBrowser, [sourceTabId]);
        }
        return;
      }
      if (!extensionBrowser.hasTabMethod("create")) return;
      const onboardingTab = yield* call(() =>
        extensionBrowser.createTab({ url, active: true }),
      );
      yield* focusWindow(extensionBrowser, onboardingTab.windowId);
      yield* closeTabs(
        extensionBrowser,
        new Set([
          ...getStartedTabs.filter(isOnboardingEntryTab).map((tab) => tab.id),
          ...(isOnboardingSource ? [sourceTabId] : []),
        ]),
      );
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          // The next account continues its own onboarding.
          if (error instanceof AccountChangedError) return;
          logger.error(
            "Failed to open onboarding handoff tab after auth sync",
            {
              error,
            },
          );
        }),
      ),
      Effect.ensuring(endHandoff(sessionLink)),
    );
  });
}
