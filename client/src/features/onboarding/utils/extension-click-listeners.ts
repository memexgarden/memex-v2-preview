import type { BackgroundModuleDeps } from "@/features/core/live/background-worker/common";
import {
  createSelectionContextMenus,
  runContextMenuAction,
} from "./context-menu-actions";
import { openFromExtensionAction } from "./extension-action-navigation";

/** Listens for clicks on the toolbar button and in the context menus. */
export function listenForExtensionClicks({
  onboardingUrl,
  webExtAPIs,
  wakeEvents,
  contentScriptRpcClient,
  auth,
}: Pick<
  BackgroundModuleDeps,
  "webExtAPIs" | "wakeEvents" | "contentScriptRpcClient"
> &
  Pick<BackgroundModuleDeps["services"], "auth"> & {
    onboardingUrl: string;
  }): () => void {
  const actionClicked =
    wakeEvents?.actionClicked ?? webExtAPIs.action.onClicked;
  const onActionClicked = (tab: chrome.tabs.Tab) =>
    openFromExtensionAction({
      tab,
      onboardingUrl,
      auth,
      webExtAPIs,
      contentScriptRpcClient,
    });
  actionClicked.addListener(onActionClicked);

  createSelectionContextMenus(webExtAPIs.contextMenus);

  const contextMenuClicked =
    wakeEvents?.contextMenuClicked ?? webExtAPIs.contextMenus.onClicked;
  const onContextMenuClicked = (
    info: chrome.contextMenus.OnClickData,
    tab?: chrome.tabs.Tab,
  ) => {
    if (!tab?.id) {
      return;
    }
    runContextMenuAction({
      info,
      contextMenu: contentScriptRpcClient({ tabId: tab.id }).contextMenu,
    });
  };
  contextMenuClicked.addListener(onContextMenuClicked);

  return () => {
    actionClicked.removeListener(onActionClicked);
    contextMenuClicked.removeListener(onContextMenuClicked);
  };
}
