import { Effect } from "effect";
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

const call = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: (error) => error });

function injectContentScript(webExtAPIs: typeof chrome, tabId: number) {
  return call(() =>
    webExtAPIs.scripting.executeScript({
      target: { tabId },
      files: ["content-script.js"],
    }),
  );
}

/** Unloads the content script of each open tab, then injects the new one. */
export function replaceContentScripts({
  newVersion,
  webExtAPIs,
  contentScriptRpcClient,
  permissions,
  logger,
}: ContentScriptDeps & { newVersion?: string }): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const hasPermissions = yield* call(() => permissions.hasScriptingAccess());
    const windows = yield* call(() =>
      webExtAPIs.windows.getAll({ populate: true }),
    );
    const tabs = windows.flatMap((win) => win.tabs || []);
    const version = newVersion || webExtAPIs.runtime.getManifest().version;

    const replaceInTab = Effect.fnUntraced(function* (tab: chrome.tabs.Tab) {
      const tabId = tab.id;
      const url = tab.url || tab.pendingUrl;
      if (!tabId || !url || !canHostContentScript(url)) return;
      // The script can be invalid already or not present.
      yield* call(() =>
        contentScriptRpcClient({
          tabId,
          timeoutMs: 1000,
          extraRetries: 0,
        }).lifecycle.unload({
          newVersion: version,
          canReinject: hasPermissions,
        }),
      ).pipe(Effect.ignore);
      if (!hasPermissions) return;
      yield* injectContentScript(webExtAPIs, tabId).pipe(
        Effect.catch((error) =>
          Effect.sync(() =>
            logger.error("Failed to reinject content script into tab", {
              tabId,
              error,
            }),
          ),
        ),
      );
    });
    // Each tab gets its script, whatever happens in another tab.
    yield* Effect.forEach(tabs, (tab) => Effect.exit(replaceInTab(tab)), {
      concurrency: "unbounded",
      discard: true,
    });
  });
}

/** Injects the content script into a tab where it does not answer. */
export function injectMissingContentScript({
  tabId,
  webExtAPIs,
  contentScriptRpcClient,
  permissions,
  logger,
}: ContentScriptDeps & { tabId: number }): Effect.Effect<void> {
  return Effect.gen(function* () {
    const [hasPermissions, tab] = yield* Effect.all(
      [
        call(() => permissions.hasScriptingAccess()),
        call(() => webExtAPIs.tabs.get(tabId)).pipe(
          Effect.orElseSucceed(() => null),
        ),
      ],
      { concurrency: "unbounded" },
    );
    const url = tab?.url || tab?.pendingUrl;
    if (!hasPermissions || !url || !canHostContentScript(url)) return;

    // Allow for occasional startup delays before deciding the script is missing.
    // A failed check covers a missing script, a disconnected port and an
    // invalidated extension context.
    const isLoaded = yield* call(() =>
      contentScriptRpcClient({
        tabId,
        timeoutMs: 1500,
        extraRetries: 1,
      }).lifecycle.checkLoaded(),
    ).pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    );
    if (!isLoaded) yield* injectContentScript(webExtAPIs, tabId);
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() =>
        logger.error("Failed to inject content script into tab", {
          tabId,
          error,
        }),
      ),
    ),
  );
}
