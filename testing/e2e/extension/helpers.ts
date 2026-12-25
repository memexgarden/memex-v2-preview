import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import type { Browser } from "@e2e-dev/web";
import {
  CdpConnection,
  cdpSend,
  closeTarget,
  listTargets,
  readDevToolsEndpoint,
  waitFor,
  type CdpTargetInfo,
} from "./cdp.ts";
import { stopAllWorkers } from "./background-restart.ts";
import { ExtensionRibbonPageObject } from "../page-objects/extension-ribbon-page-object.ts";
import { MEMEX_EXTENSION_ID, type ExtensionNamespace } from "./namespace.ts";

/**
 * The elements with an open shadow root that hold Memex on a website: the
 * in-page UI (sidebar, tooltip, ribbon), and the standby with the same corner
 * trigger, which loads that UI at the first use.
 */
const IN_PAGE_UI_HOST_SELECTOR = "#memex-in-page-ui-host";
const IN_PAGE_STANDBY_HOST_SELECTOR = "#memex-in-page-standby-host";
const IN_PAGE_HOSTS_SELECTOR = `:is(${IN_PAGE_UI_HOST_SELECTOR}, ${IN_PAGE_STANDBY_HOST_SELECTOR})`;

/**
 * The corner trigger. It takes part in the page once the in-page sidebar has
 * loaded, or once the standby knows that the page is not saved. A readiness
 * signal, not a control to use: hovering it swaps it for the action ribbon.
 * (CSS through the open shadow root.)
 */
const IN_PAGE_UI_TRIGGER = '[aria-label="Open Memex actions"]';
const IN_PAGE_UI_READY_SELECTOR = `:is(${IN_PAGE_UI_HOST_SELECTOR} ${IN_PAGE_UI_TRIGGER}, ${IN_PAGE_STANDBY_HOST_SELECTOR} .trigger:not([hidden]) ${IN_PAGE_UI_TRIGGER})`;

/** Longer than the background's content-script check: 1.5 s timeout plus one retry. */
const IN_PAGE_UI_STABLE_MS = 3_500;

/** What the extension's storage keeps of its servers, by their address. */
export interface StoredServers {
  active: string | null;
  versions: Record<string, string>;
  /** The email of the account each stored session belongs to. */
  accounts: Record<string, string>;
  hasPendingSignIn: boolean;
  hasRunningUpdate: boolean;
  /** Whether a finished server update still waits for the page that reports it. */
  hasFinishedUpdate: boolean;
  hasBlockedUpdate: boolean;
}

/** Options page routes (`options.html#<route>`): sign-in, self-hosted servers, help. */
export type OptionsRoute = "auth" | "instances" | "help";

/**
 * What scenarios use to drive the installed extension like a person: its
 * pages, its in-page UI on a real website, and its service worker.
 */
export class ExtensionHarness {
  readonly id = MEMEX_EXTENSION_ID;
  readonly origin = `chrome-extension://${MEMEX_EXTENSION_ID}`;

  constructor(readonly namespace: ExtensionNamespace) {}

  url(path: string): string {
    return `${this.origin}/${path.replace(/^\//, "")}`;
  }

  private async devToolsPort(): Promise<number> {
    const endpoint = await readDevToolsEndpoint(this.namespace.profileDir);
    if (!endpoint) {
      throw new Error(
        `No DevToolsActivePort in ${this.namespace.profileDir}: the extension browser is not running`,
      );
    }
    return endpoint.port;
  }

  /**
   * Waits until the extension's MV3 service worker is registered and
   * answers. Chrome stops an idle worker after about 30 s; any extension
   * event (opening one of its pages, a content-script message) wakes it, so
   * call this after such an action when a scenario needs the background.
   */
  async serviceWorker(timeoutMs = 30_000): Promise<CdpTargetInfo> {
    const port = await this.devToolsPort();
    const worker = await waitFor(
      "the extension service worker",
      async () =>
        (await listTargets(port)).find(
          (target) =>
            target.type === "service_worker" &&
            target.url === this.url("background.js"),
        ),
      timeoutMs,
    );
    // The target is listed before the worker's script context runs; on a
    // loaded machine the first evaluation can come back without a value.
    const answer = await waitFor(
      "the extension service worker to run its script",
      async () =>
        (
          await cdpSend<{ result: { value?: string } }>(
            worker.webSocketDebuggerUrl,
            "Runtime.evaluate",
            {
              expression: "chrome.runtime.id",
              returnByValue: true,
            },
          )
        ).result.value,
      timeoutMs,
    );
    if (answer !== this.id) {
      throw new Error(
        `The service worker answered ${answer}, expected ${this.id}`,
      );
    }
    return worker;
  }

  /** Count only reads observed in the extension worker, excluding fixture traffic. */
  async observePageReads() {
    const worker = await this.serviceWorker();
    const session = await CdpConnection.open(worker.webSocketDebuggerUrl);
    const counts = { status: 0, personal: 0, shared: 0 };
    session.onRequest((url) => {
      const path = new URL(url).pathname;
      if (path.endsWith("/rpc/get_personal_page_status")) counts.status++;
      if (path.endsWith("/rpc/get_current_user_page_annotations_grouped"))
        counts.personal++;
      if (path.endsWith("/rpc/get_social_page_annotations")) counts.shared++;
    });
    await session.send("Network.enable");
    return { counts, close: () => session.close() };
  }

  /**
   * Shows an extension page (`chrome-extension://<id>/<path>`) in the active
   * tab, as a person typing its address would. `browser.goto` refuses
   * non-http schemes, so the navigation goes over the tab's own DevTools
   * target; everything after it (screen queries, `expect`) works as usual.
   */
  async openPage(browser: Browser, path: string): Promise<void> {
    const url = this.url(path);
    const tab = await this.blankTab(browser);
    await cdpSend(tab.webSocketDebuggerUrl, "Page.navigate", { url });
    await browser.waitForURL(url);
  }

  /**
   * Makes the active tab fail each read of one file of the extension, as a
   * broken install would (prerequisite for the failure cases). It lasts, also
   * over navigations of the tab, until `restore()`.
   */
  async failExtensionFile(
    browser: Browser,
    path: string,
  ): Promise<{ restore(): void }> {
    const tab = await this.blankTab(browser);
    const session = await CdpConnection.open(tab.webSocketDebuggerUrl);
    session.onEvent<{ requestId: string }>(
      "Fetch.requestPaused",
      ({ requestId }) =>
        void session.send("Fetch.failRequest", {
          requestId,
          errorReason: "Failed",
        }),
    );
    await session.send("Fetch.enable", {
      patterns: [{ urlPattern: this.url(path) }],
    });
    return { restore: () => session.close() };
  }

  /** Empties the active tab and finds its DevTools target by a unique title. */
  private async blankTab(browser: Browser): Promise<CdpTargetInfo> {
    await browser.goto("about:blank");
    const marker = `memex-e2e-tab-${randomUUID()}`;
    await browser.evaluate((title: string) => {
      document.title = title;
      return true;
    }, marker);
    const port = await this.devToolsPort();
    return waitFor(
      "the active tab",
      async () =>
        (await listTargets(port)).find(
          (target) => target.type === "page" && target.title === marker,
        ),
      10_000,
    );
  }

  /**
   * Stops the extension's MV3 service worker, as Chrome does to an idle
   * worker (prerequisite for "Memex keeps working after the worker stops").
   * Goes over a page target's DevTools session (`ServiceWorker.stopAllWorkers`)
   * and waits until the worker is gone; the next extension event starts it again.
   */
  async stopServiceWorker(): Promise<void> {
    const port = await this.devToolsPort();
    await stopAllWorkers(port);
    const backgroundUrl = this.url("background.js");
    await waitFor(
      "the extension service worker to stop",
      async () =>
        (await listTargets(port)).some(
          (target) =>
            target.type === "service_worker" && target.url === backgroundUrl,
        )
          ? null
          : true,
      15_000,
    );
  }

  /** What the extension's storage keeps of its servers: evidence only, never a token. */
  async storedServers(): Promise<StoredServers> {
    const worker = await this.serviceWorker();
    const { result } = await cdpSend<{ result: { value?: StoredServers } }>(
      worker.webSocketDebuggerUrl,
      "Runtime.evaluate",
      {
        expression: `chrome.storage.local.get(null).then((items) => {
          const store = items["memex-self-hosting:backend-profiles:v1"];
          const origin = ({ discovery }) => discovery.publicOrigin;
          const profiles = store?.profiles ?? [];
          const active = profiles.find(({ id }) => id === store.activeProfileId);
          const sessions = Object.entries(items).filter(([key]) =>
            key.startsWith("memex-auth:"));
          return {
            active: active ? origin(active) : null,
            versions: Object.fromEntries(profiles.map((profile) =>
              [origin(profile), profile.discovery.serverVersion])),
            accounts: Object.fromEntries(sessions.map(([key, session]) =>
              [key.split(":").slice(2).join(":"),
                JSON.parse(session).user.email])),
            hasPendingSignIn: "memex-self-hosting:pending-pairing:v1" in items,
            hasRunningUpdate: "memex-self-hosting:server-update:v1" in items,
            hasFinishedUpdate:
              "memex-self-hosting:server-update-completed:v1" in items,
            hasBlockedUpdate: "memex-self-hosting:blocked-update:v1" in items,
          };
        })`,
        awaitPromise: true,
        returnByValue: true,
      },
    );
    if (!result.value) {
      throw new Error("The extension storage did not answer");
    }
    return result.value;
  }

  /** For the extension's own reload: this browser does not load it again. */
  async waitForUnload(): Promise<void> {
    const port = await this.devToolsPort();
    await waitFor(
      "the extension to unload",
      async () =>
        (await listTargets(port)).some((target) =>
          target.url.startsWith(this.origin),
        )
          ? null
          : true,
      30_000,
    );
  }

  /**
   * Tells the extension that Chrome has an update of it (prerequisite: an
   * unpacked extension never gets one).
   */
  async announceExtensionUpdate(): Promise<void> {
    const worker = await this.serviceWorker();
    await cdpSend(worker.webSocketDebuggerUrl, "Runtime.evaluate", {
      expression:
        "chrome.runtime.onUpdateAvailable.dispatch({ version: '9999.1.1' })",
    });
  }

  /** Clears the cookies and storage of a website, as a person can in Chrome's settings. */
  async clearSiteData(browser: Browser, origin: string): Promise<void> {
    const tab = await this.blankTab(browser);
    await cdpSend(tab.webSocketDebuggerUrl, "Storage.clearDataForOrigin", {
      origin,
      storageTypes: "all",
    });
  }

  async clickToolbarButton(browser: Browser): Promise<void> {
    const url = await browser.url();
    const endpoint = await readDevToolsEndpoint(this.namespace.profileDir);
    if (!endpoint) {
      throw new Error("The extension browser is not running");
    }
    const session = await CdpConnection.open(endpoint.browserWebSocketUrl);
    try {
      const { targetInfos } = await session.send<{
        targetInfos: { targetId: string; url: string }[];
      }>("Target.getTargets", { filter: [{ type: "tab" }] });
      const tab = targetInfos.find((target) => target.url === url);
      if (!tab) {
        throw new Error(`No browser tab shows ${url}`);
      }
      const { targetId } = tab;
      // Chrome gives the click the active tab, which can be another one.
      await session.send("Target.activateTarget", { targetId });
      await session.send("Extensions.triggerAction", { id: this.id, targetId });
    } finally {
      session.close();
    }
  }

  /**
   * Cuts the extension background's network, as a lost connection would
   * (prerequisite for the offline cases; the action under test still goes
   * through the UI). Emulation lasts while the returned session is open:
   * `restore()` brings the connection back. A restarted worker is online
   * again, like after a real reconnect.
   */
  async cutBackgroundNetwork(): Promise<{ restore(): Promise<void> }> {
    const worker = await this.serviceWorker();
    const session = await CdpConnection.open(worker.webSocketDebuggerUrl);
    await session.send("Network.enable");
    await session.send("Network.emulateNetworkConditions", {
      offline: true,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    });
    return {
      async restore() {
        try {
          await session.send("Network.emulateNetworkConditions", {
            offline: false,
            latency: 0,
            downloadThroughput: -1,
            uploadThroughput: -1,
          });
        } catch {
          // The worker stopped since: its new instance is online.
        } finally {
          session.close();
        }
      },
    };
  }

  /**
   * Unloads the extension under the open tabs, as an update does
   * (prerequisite for the update notice). Chrome for Testing does not load it
   * again, so nothing of the extension runs until the next browser start.
   */
  async unloadFromOpenTabs(): Promise<void> {
    const { webSocketDebuggerUrl } = await this.serviceWorker();
    // The delay lets the worker answer before it ends.
    await cdpSend(webSocketDebuggerUrl, "Runtime.evaluate", {
      expression: "setTimeout(() => chrome.runtime.reload(), 100)",
    });
    const port = await this.devToolsPort();
    await waitFor(
      "the extension to unload",
      async () =>
        (await listTargets(port)).some(
          (target) => target.webSocketDebuggerUrl === webSocketDebuggerUrl,
        )
          ? null
          : true,
      15_000,
    );
  }

  /**
   * Tells the open tabs about an update, as the background does before an
   * update without access to the site (prerequisite for the update notice).
   * The extension keeps running.
   */
  async announceUpdateToOpenTabs(): Promise<void> {
    const worker = await this.serviceWorker();
    const { exceptionDetails } = await cdpSend<{ exceptionDetails?: unknown }>(
      worker.webSocketDebuggerUrl,
      "Runtime.evaluate",
      {
        expression: `
          chrome.tabs.query({ url: "https://*/*" }).then((tabs) =>
            Promise.all(tabs.map((tab) =>
              contentScriptRpcClient({ tabId: tab.id }).lifecycle.unload({
                newVersion: "4.0.999",
                canReinject: false,
              }))))`,
        awaitPromise: true,
        returnByValue: true,
      },
    );
    if (exceptionDetails) {
      throw new Error("The open tabs did not take the update message");
    }
  }

  /**
   * Makes Chrome refuse each window that the extension opens (prerequisite
   * for the failure case), until `restore()`.
   */
  async refuseNewWindows(): Promise<{ restore(): Promise<void> }> {
    const worker = await this.serviceWorker();
    const session = await CdpConnection.open(worker.webSocketDebuggerUrl);
    await session.send("Runtime.evaluate", {
      expression: `
        globalThis.memexE2eCreateWindow = chrome.windows.create;
        chrome.windows.create = async () => {
          throw new Error("Chrome refused the window");
        };`,
    });
    return {
      async restore() {
        await session.send("Runtime.evaluate", {
          expression: "chrome.windows.create = globalThis.memexE2eCreateWindow",
        });
        session.close();
      },
    };
  }

  /**
   * The addresses of every open tab of the browser, including tabs the
   * extension opened on its own (on install, after a sign-in), which the
   * engine's `browser.tabs()` lists only once it has seen them load.
   */
  async openTabUrls(): Promise<string[]> {
    const port = await this.devToolsPort();
    return (await listTargets(port))
      .filter((target) => target.type === "page")
      .map((target) => target.url);
  }

  /**
   * Closes the sign-in tab that the extension opens on install. It would tell
   * the extension about each sign-in on the web too. It can be closed already:
   * the browser starts with one blank tab only. Set the routes of a test first,
   * because a route fails on a tab that closes.
   */
  async closeOnboardingTab(): Promise<void> {
    const port = await this.devToolsPort();
    const url = `${this.namespace.serverOrigin}/auth?extensionOnboarding=1`;
    const tab = await waitFor(
      "the onboarding tab",
      async () => (await listTargets(port)).find((page) => page.url === url),
      5_000,
    ).catch(() => null);
    if (!tab) return;
    await closeTarget(port, tab.id);
    await waitFor(
      "the onboarding tab to close",
      async () => !(await this.openTabUrls()).includes(url) || null,
      5_000,
    );
  }

  /** Opens the extension's options page on one of its routes. */
  async openOptions(browser: Browser, route: OptionsRoute): Promise<void> {
    await this.openPage(browser, `options.html#${route}`);
  }

  /**
   * Opens a real website and waits until the extension's in-page UI is
   * ready for a person to use, which takes two signals:
   *
   * 1. The corner trigger ("Open Memex actions") is there: the one of the
   *    sidebar once its load state is `success`, or the one of the standby
   *    on a page that nobody saved. The first use then loads the sidebar.
   * 2. The mount is stable. On a tab update the background asks the
   *    content script `lifecycle.checkLoaded` (1.5 s timeout, one retry);
   *    when the script is still starting, the check fails and the
   *    background injects it again, which replaces the whole in-page UI and
   *    drops a sidebar opened in between. So the same host element must
   *    survive longer than that check window.
   */
  async openWebsite(browser: Browser, url: string): Promise<void> {
    await browser.goto(url);
    const deadline = Date.now() + 45_000;
    while (Date.now() < deadline) {
      await browser
        .locator(IN_PAGE_UI_READY_SELECTOR)
        .waitFor({ state: "attached", timeout: 30_000 });
      // A JS property on the host (no DOM change the extension could see).
      const mark = randomUUID();
      const marked = await browser.evaluate(
        ({ selector, mark }: { selector: string; mark: string }) => {
          const host = document.querySelector(selector);
          if (!host) return false;
          Reflect.set(host, "__memexE2eMount", mark);
          return true;
        },
        { selector: IN_PAGE_HOSTS_SELECTOR, mark },
      );
      if (!marked) continue;
      await sleep(IN_PAGE_UI_STABLE_MS);
      const stable = await browser.evaluate(
        ({
          selector,
          trigger,
          mark,
        }: {
          selector: string;
          trigger: string;
          mark: string;
        }) => {
          const host = document.querySelector(selector);
          return (
            host !== null &&
            Reflect.get(host, "__memexE2eMount") === mark &&
            host.shadowRoot?.querySelector(trigger) != null
          );
        },
        {
          selector: IN_PAGE_HOSTS_SELECTOR,
          trigger: IN_PAGE_UI_TRIGGER,
          mark,
        },
      );
      if (stable) return;
    }
    throw new Error(
      `The extension's in-page UI on ${url} did not settle within 45 s`,
    );
  }

  /**
   * The one way across the in-page UI boundary: a locator on the content
   * script's shadow host. Every query on it (`getByRole`, `getByLabel`,
   * `getByText`) runs inside the open shadow root, and never matches the
   * host page's own controls:
   *
   *     await extension.inPage(browser).getByRole('button', 'Save').tap()
   */
  inPage(browser: Browser) {
    return browser.locator(IN_PAGE_HOSTS_SELECTOR);
  }
}

export async function openRibbon(
  browser: Browser,
  extension: ExtensionHarness,
) {
  const ribbon = new ExtensionRibbonPageObject(
    extension.inPage(browser),
    browser,
  );
  await ribbon.reveal();
  await ribbon.open();
  return ribbon;
}
