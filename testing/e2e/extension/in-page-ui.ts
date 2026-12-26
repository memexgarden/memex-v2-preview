import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import type { Browser } from "@e2e-dev/web";

/**
 * The elements with an open shadow root that hold Memex on a website: the
 * in-page UI (sidebar, tooltip, ribbon), and the standby with the same corner
 * trigger, which loads that UI at the first use.
 */
const IN_PAGE_UI_HOST_SELECTOR = "#memex-in-page-ui-host";
const IN_PAGE_STANDBY_HOST_SELECTOR = "#memex-in-page-standby-host";
export const IN_PAGE_HOSTS_SELECTOR = `:is(${IN_PAGE_UI_HOST_SELECTOR}, ${IN_PAGE_STANDBY_HOST_SELECTOR})`;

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

/**
 * Waits until the in-page UI on the open website is ready for a person to use,
 * which takes two signals:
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
export async function waitForInPageUi(
  browser: Browser,
  url: string,
): Promise<void> {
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
