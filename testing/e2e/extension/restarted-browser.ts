import { cp, rm } from "node:fs/promises";
import { basename } from "node:path";
import { cdpSend, listTargets, waitFor } from "./cdp.ts";
import { extensionChrome } from "./chrome-provider.ts";
import { ExtensionHarness, type OptionsRoute } from "./helpers.ts";
import type { ExtensionNamespace } from "./namespace.ts";

/** Chrome's lock on a profile, which the browser of the test still holds. */
const PROFILE_LOCK = /^(Singleton|DevToolsActivePort)/;

/**
 * The extension after a browser restart. A reload ends the extension in
 * Chrome for Testing until the next browser start, and the e2e engine cannot
 * start its browser again. So a second browser starts on a copy of the
 * profile, and a scenario reads there what the person would see and what the
 * extension stored.
 */
export class RestartedBrowser {
  private constructor(
    readonly extension: ExtensionHarness,
    /** The DevTools address of the first tab. Other tabs can close themselves. */
    private readonly tab: string,
    readonly close: () => Promise<void>,
  ) {}

  /** Call it after `ExtensionHarness.waitForUnload()`. */
  static async start(namespace: ExtensionNamespace): Promise<RestartedBrowser> {
    const restarted: ExtensionNamespace = {
      ...namespace,
      profileMode: "shared",
      profileName: `${namespace.profileName}-restarted`,
      profileDir: `${namespace.profileDir}-restarted`,
    };
    const { profileDir } = restarted;
    await rm(profileDir, { recursive: true, force: true });
    await cp(namespace.profileDir, profileDir, {
      recursive: true,
      filter: (source) => !PROFILE_LOCK.test(basename(source)),
    });
    const chrome = extensionChrome(restarted);
    const run = {
      runId: restarted.profileName,
      targetName: "extension",
      env: process.env,
      signal: new AbortController().signal,
      log: () => {},
    };
    const lease = await chrome.acquire({ ...run, slot: 0, slots: 1 });
    const close = async () => {
      await chrome.release(lease, run);
      await rm(profileDir, { recursive: true, force: true });
    };
    try {
      const { port } = new URL(lease.cdpEndpoint);
      const tab = (await listTargets(Number(port))).find(
        ({ type, url }) => type === "page" && url === "about:blank",
      );
      if (!tab) throw new Error("The restarted browser has no blank tab");
      const extension = new ExtensionHarness(restarted);
      return new RestartedBrowser(extension, tab.webSocketDebuggerUrl, close);
    } catch (error) {
      await close();
      throw error;
    }
  }

  /** Opens a route of the options page and reads the text that it shows. */
  async openOptions(route: OptionsRoute): Promise<() => Promise<string>> {
    const url = this.extension.url(`options.html#${route}`);
    await cdpSend(this.tab, "Page.navigate", { url: "about:blank" });
    await cdpSend(this.tab, "Page.navigate", { url });
    const readText = async () => {
      const { result } = await cdpSend<{ result: { value?: string } }>(
        this.tab,
        "Runtime.evaluate",
        { expression: "document.body.innerText", returnByValue: true },
      );
      return result.value ?? "";
    };
    // The first page after a browser start can take many seconds.
    await waitFor(
      `the options page ${route} of the restarted browser`,
      async () => (await readText()) || null,
      30_000,
    );
    return readText;
  }
}
