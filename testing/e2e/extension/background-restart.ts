import type { Browser } from "@e2e-dev/web";
import {
  CdpConnection,
  cdpSend,
  listTargets,
  readDevToolsEndpoint,
  waitFor,
} from "./cdp.ts";
import type { ExtensionHarness } from "./helpers.ts";

/** Stops the service workers of a browser over one of its tabs. */
export async function stopAllWorkers(devToolsPort: number): Promise<void> {
  const page = (await listTargets(devToolsPort)).find(
    (target) => target.type === "page",
  );
  if (!page) {
    throw new Error("No page target to stop the service worker from");
  }
  const session = await CdpConnection.open(page.webSocketDebuggerUrl);
  try {
    await session.send("ServiceWorker.enable");
    await session.send("ServiceWorker.stopAllWorkers");
  } finally {
    session.close();
  }
}

/**
 * Runs a change that reloads the extension, and restarts only its background
 * worker in place of that reload: Chrome for Testing does not load the
 * extension again (prerequisite). The active tab then shows a page of the
 * extension.
 */
export async function withoutReload({
  browser,
  extension,
  change,
}: {
  browser: Browser;
  extension: ExtensionHarness;
  change: () => Promise<void>;
}): Promise<void> {
  const evaluate = async (expression: string) => {
    const worker = await extension.serviceWorker();
    const { result } = await cdpSend<{ result: { value?: boolean } }>(
      worker.webSocketDebuggerUrl,
      "Runtime.evaluate",
      { expression },
    );
    return result.value;
  };
  await evaluate(
    "chrome.runtime.reload = () => {}; globalThis.memexE2eOldWorker = true",
  );
  await change();
  const endpoint = await readDevToolsEndpoint(extension.namespace.profileDir);
  if (!endpoint) throw new Error("The extension browser is not running");
  await stopAllWorkers(endpoint.port);
  // This page starts the worker again.
  await extension.openOptions(browser, "help");
  await waitFor(
    "a new extension service worker",
    async () =>
      (await evaluate("Boolean(globalThis.memexE2eOldWorker)")) === false
        ? true
        : null,
    30_000,
  );
}
