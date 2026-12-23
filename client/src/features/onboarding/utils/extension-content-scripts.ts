import type { BackgroundModuleDeps } from "@/features/core/live/background-worker/common";
import { isMemexPage } from "@/features/core/utils/memex-url-utils";

type ContentScriptDeps = Pick<
  BackgroundModuleDeps,
  "webExtAPIs" | "contentScriptRpcClient"
> &
  Pick<BackgroundModuleDeps["services"], "permissions" | "logger">;

function canHostContentScript(url: string): boolean {
  return (
    !url.startsWith("chrome://") &&
    !url.startsWith("about:") &&
    !url.startsWith("edge://") &&
    !url.startsWith("https://chrome.google.com/webstore") &&
    !isMemexPage(url)
  );
}

/** Unloads the content script of each open tab, then injects the new one. */
export async function replaceContentScripts({
  newVersion,
  webExtAPIs,
  contentScriptRpcClient,
  permissions,
  logger,
}: ContentScriptDeps & { newVersion?: string }): Promise<void> {
  const hasPermissions = await permissions.hasScriptingAccess();
  const windows = await webExtAPIs.windows.getAll({ populate: true });
  const tabs = windows.flatMap((win) => win.tabs || []);
  const version = newVersion || webExtAPIs.runtime.getManifest().version;

  await Promise.allSettled(
    tabs.map(async (tab) => {
      const url = tab.url || tab.pendingUrl;
      if (tab.id && url && canHostContentScript(url)) {
        try {
          await contentScriptRpcClient({
            tabId: tab.id,
            timeoutMs: 1000,
            extraRetries: 0,
          }).lifecycle.unload({
            newVersion: version,
            canReinject: hasPermissions,
          });
        } catch (e) {
          // Script might already be invalidated or not present
        }

        if (hasPermissions) {
          try {
            await webExtAPIs.scripting.executeScript({
              target: { tabId: tab.id },
              files: ["content-script.js"],
            });
          } catch (error) {
            logger.error("Failed to reinject content script into tab", {
              tabId: tab.id,
              error,
            });
          }
        }
      }
    }),
  );
}

/** Injects the content script into a tab where it does not answer. */
export async function injectMissingContentScript({
  tabId,
  webExtAPIs,
  contentScriptRpcClient,
  permissions,
  logger,
}: ContentScriptDeps & { tabId: number }): Promise<void> {
  try {
    const [hasPermissions, tab] = await Promise.all([
      permissions.hasScriptingAccess(),
      webExtAPIs.tabs.get(tabId).catch(() => null),
    ]);

    if (!hasPermissions || !tab) {
      return;
    }

    const url = tab.url || tab.pendingUrl;
    if (!url || !canHostContentScript(url)) {
      return;
    }

    try {
      // Allow for occasional startup delays before deciding the script is missing.
      await contentScriptRpcClient({
        tabId,
        timeoutMs: 1500,
        extraRetries: 1,
      }).lifecycle.checkLoaded();
      return; // Script is already loaded and responsive, stop here.
    } catch (e) {
      // If the check fails, we proceed to inject the script.
      // This covers cases where the script is missing, the port is disconnected,
      // or the extension context was invalidated.
    }

    await webExtAPIs.scripting.executeScript({
      target: { tabId },
      files: ["content-script.js"],
    });
  } catch (e) {
    logger.error("Failed to inject content script into tab", {
      tabId,
      error: e,
    });
  }
}
