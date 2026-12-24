import { cp, rm } from "node:fs/promises";
import { basename } from "node:path";
import { chromium, type Locator, type Page } from "playwright";
import { ExtensionServersPageObject } from "../page-objects/extension-servers-page-object.ts";
import { extensionChrome } from "./chrome-provider.ts";
import { ExtensionHarness } from "./helpers.ts";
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
    private readonly page: Page,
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
      const browser = await chromium.connectOverCDP(lease.cdpEndpoint);
      // The extension's own tabs can close themselves.
      const page = browser
        .contexts()[0]
        ?.pages()
        .find((tab) => tab.url() === "about:blank");
      if (!page) throw new Error("The restarted browser has no blank tab");
      return new RestartedBrowser(new ExtensionHarness(restarted), page, close);
    } catch (error) {
      await close();
      throw error;
    }
  }

  async openServers(): Promise<ExtensionServersPageObject<Locator>> {
    const url = this.extension.url("options.html#instances");
    // The same address again would only move within the open page.
    await this.page.goto("about:blank");
    await this.page.goto(url);
    const servers = new ExtensionServersPageObject<Locator>(this.page);
    await servers.heading.waitFor();
    return servers;
  }
}
