import { Effect } from "effect";
import { MEMEX_EXTENSION_COMMANDS } from "@app/common/features/web-extension-api/utils/command-bridge-protocol";
import {
  KINDLE_IMPORT_PERIOD_SELECTED_MESSAGE_TYPE,
  KINDLE_IMPORT_WINDOW_CONTEXT_MESSAGE_TYPE,
} from "@/features/kindle-import/utils/messages";
import {
  FAILED_START,
  holdWakeEvent,
  holdWakeMessage,
  type BrowserEvent,
  type WakeMessage,
} from "@/features/web-extension-api/utils/wake-event";
import {
  checkPage,
  type WakeAccount,
} from "@/features/web-extension-api/utils/wake-event-checks";

const STALE = "The page or the account changed. Try again.";

const failure = (message: string) => ({ status: "error", message });
const MESSAGE_ANSWERS = {
  ...Object.fromEntries(
    Object.values(MEMEX_EXTENSION_COMMANDS).map((type) => [type, failure]),
  ),
  [KINDLE_IMPORT_PERIOD_SELECTED_MESSAGE_TYPE]: failure,
  [KINDLE_IMPORT_WINDOW_CONTEXT_MESSAGE_TYPE]: () => ({ isPopup: false }),
};

/** The messages of web pages to the modules that load last. */
function holdModuleMessages(
  browser: Pick<typeof chrome, "runtime" | "webNavigation">,
  account: WakeAccount,
): ReadonlyMap<string, WakeMessage> {
  const checkArrival = (
    _message: unknown,
    { tab, frameId, documentId, url }: chrome.runtime.MessageSender,
  ) => {
    const isSameAccount = Effect.sync(account.checkArrival());
    if (tab?.id === undefined) return isSameAccount;
    return checkPage({
      webNavigation: browser.webNavigation,
      tabId: tab.id,
      frameId,
      // A page keeps its document when it changes its own URL.
      ...(documentId ? { documentId } : { url }),
    }).pipe(
      Effect.flatMap((isOpen) =>
        isOpen ? isSameAccount : Effect.succeed(false),
      ),
    );
  };
  return new Map(
    Object.entries(MESSAGE_ANSWERS).map(([type, answer]) => [
      type,
      holdWakeMessage({
        onMessage: browser.runtime.onMessage,
        type,
        checkArrival,
        failedStartAnswer: answer(FAILED_START),
        staleAnswer: answer(STALE),
      }),
    ]),
  );
}

type NavigationDetails = Parameters<
  Parameters<typeof chrome.webNavigation.onCommitted.addListener>[0]
>[0];

/** chrome-types leaves out the way to remove a listener with a filter. */
const asBrowserEvent = (
  event: Pick<typeof chrome.webNavigation.onCommitted, "addListener">,
) => event as unknown as BrowserEvent<[details: NavigationDetails]>;

/** The events that must reach a module even when they start the worker. */
export function holdWakeEvents(browser: typeof chrome, account: WakeAccount) {
  const { webNavigation, tabs } = browser;
  const messages = holdModuleMessages(browser, account);
  const checkTabUrl = (
    tabId: number,
    isWanted: boolean,
    url: string | undefined,
  ) =>
    isWanted && url
      ? checkPage({ webNavigation, tabId, url })
      : Effect.succeed(false);
  return {
    alarm: holdWakeEvent(browser.alarms.onAlarm),
    actionClicked: holdWakeEvent(browser.action.onClicked),
    contextMenuClicked: holdWakeEvent(browser.contextMenus.onClicked),
    updateAvailable: holdWakeEvent(browser.runtime.onUpdateAvailable),
    navigationCommitted: holdWakeEvent(
      asBrowserEvent(webNavigation.onCommitted),
    ),
    historyStateUpdated: holdWakeEvent(
      asBrowserEvent(webNavigation.onHistoryStateUpdated),
      ({ tabId, frameId, documentId, url }) =>
        frameId === 0
          ? checkPage({ webNavigation, tabId, documentId, url })
          : Effect.succeed(false),
    ),
    tabUrlChanged: holdWakeEvent(tabs.onUpdated, (tabId, { url }, tab) =>
      checkTabUrl(tabId, Boolean(url), tab.url),
    ),
    tabLoaded: holdWakeEvent(tabs.onUpdated, (tabId, { status }, tab) =>
      checkTabUrl(tabId, status === "complete", tab.url),
    ),
    messages,
    failStart: () => messages.forEach((held) => held.failStart()),
  };
}

export type WakeEvents = ReturnType<typeof holdWakeEvents>;
