import type { Device } from "@e2e-dev/mobile";
import type { Locator, Screen } from "e2e";
import { appId, platform } from "../../mobile/fixtures.ts";

const SAFARI = "com.apple.mobilesafari";
const CHROME = "com.android.chrome";
const ANDROID_SHARE_SHEET = "com.android.intentresolver";

/**
 * The device's own browser (Safari on iOS, Chrome on Android) and its system
 * share sheet, used the way a person shares a page into Memex.
 */
export class BrowserSharePageObject {
  readonly #screen: Screen;
  readonly #device: Device;
  #pageUrl = "";

  constructor(screen: Screen, device: Device) {
    this.#screen = screen;
    this.#device = device;
  }

  get browserApp(): string {
    return platform === "ios" ? SAFARI : CHROME;
  }

  /** Opens the page in the browser; the session then observes the browser. */
  async openPage(url: string): Promise<void> {
    this.#pageUrl = url;
    await this.#device.openApp(this.browserApp);
    await this.#device.openLink(url, { app: this.browserApp });
  }

  /** The share sheet's "Memex" target. */
  get memexTarget(): Locator {
    return this.#screen.getByText("Memex", { exact: true });
  }

  /**
   * Opens the page in the browser, shares it to Memex through the browser's
   * own share menu, and observes the app again, which the share opened.
   */
  async sharePage(url: string): Promise<void> {
    await this.openPage(url);
    await this.shareToMemex();
    await this.#device.openApp(appId);
  }

  /** Browser menu → Share → Memex. */
  async shareToMemex(): Promise<void> {
    if (platform === "ios") {
      await this.#openIosShareSheetWithTarget();
      await this.#tapIosShareTarget();
      return;
    }
    // Other Memex builds on the device (a dev client, the store app) list
    // their own "Memex" targets, so try each until the build under test
    // is the app the share opened.
    for (let index = 0; ; index++) {
      await this.#openChromeShareSheet();
      const targets = this.memexTarget;
      await targets.first().waitFor({ state: "visible", timeout: 15_000 });
      const count = await targets.count();
      if (index >= count) {
        throw new Error(`No "Memex" share target opened ${appId}.`);
      }
      await targets.nth(index).tap();
      const opened = await this.#appAfterShare();
      if (opened === appId) return;
      await this.#device.openApp(CHROME);
    }
  }

  /** The app the share sheet handed over to, read until it is no longer the sheet or the browser (15 s). */
  async #appAfterShare(): Promise<string | undefined> {
    const deadline = Date.now() + 15_000;
    let current: string | undefined;
    do {
      current = (await this.#device.foregroundApp()).bundleId;
      if (current !== CHROME && current !== ANDROID_SHARE_SHEET) return current;
    } while (Date.now() < deadline);
    return current;
  }

  async #openChromeShareSheet(): Promise<void> {
    // Its name changes ("Customize and control Google Chrome", "Update
    // available. More options"); its resource id does not.
    await this.#screen.getByTestId("com.android.chrome:id/menu_button").tap();
    await this.#screen.getByText("Share…").tap();
    // Android puts apps that were never shared to further down, so on a new
    // device the person has to pull the sheet up to see Memex.
    await this.#waitForAndroidShareSheet();
    // Android names the sheet as the app in front before it is drawn, and a
    // swipe in that moment still scrolls the browser's page.
    await this.#screen
      .getByTestId("android:id/content_preview_container")
      .waitFor({ state: "visible", timeout: 15_000 });
    await this.#screen.scrollUntilVisible(this.memexTarget.first(), {
      timeout: 15_000,
    });
  }

  /** Without the sheet in front, a swipe would scroll the browser's page. */
  async #waitForAndroidShareSheet(): Promise<void> {
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      const { bundleId } = await this.#device.foregroundApp();
      if (bundleId === ANDROID_SHARE_SHEET) return;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error("Chrome's Share… did not open the Android share sheet.");
  }

  /**
   * Two faults of the device tool can stop this in Safari, and a restart of
   * Safari ends both, so share the page again then:
   * - After one slow read of a long page, the tool reads Safari through a
   *   fallback for up to two minutes, which sees no apps in the share sheet.
   * - A tap on Page Menu that arrives as a long press opens Reader instead.
   */
  async #openIosShareSheetWithTarget(): Promise<void> {
    for (let attempt = 1; attempt < 3; attempt += 1) {
      try {
        await this.#openIosShareSheet();
        await this.memexTarget.waitFor({ state: "visible", timeout: 10_000 });
        return;
      } catch {
        await this.#device.openApp(SAFARI, { relaunch: true });
        await this.#device.openLink(this.#pageUrl, { app: SAFARI });
      }
    }
    // The last attempt reports its own failure.
    await this.#openIosShareSheet();
  }

  async #openIosShareSheet(): Promise<void> {
    // On a fresh iOS 26 simulator, Safari's first open shows a popover
    // ("View Bookmarks, Share Menu and Open Tabs", in US English with a comma
    // before "and") that hides the toolbar.
    const tipClose = this.#device
      .locator("role=window")
      .filter({ hasText: /View Bookmarks, Share Menu,? and Open Tabs/ })
      .getByRole("button", { name: "Close", exact: true });
    // On iOS 26 Share lives under "More" ("Page Menu" opens PageFormatMenu
    // without Share); on iOS 27 there is no "More" button and Share lives
    // under "Page Menu".
    const moreButton = this.#screen.getByRole("button", {
      name: "More",
      exact: true,
    });
    const pageMenuButton = this.#screen.getByRole("button", {
      name: "Page Menu",
      exact: true,
    });
    await moreButton.or(pageMenuButton).or(tipClose).first().waitFor({
      state: "visible",
      timeout: 15_000,
    });
    if (await tipClose.isVisible()) {
      await tipClose.tap();
      await moreButton.or(pageMenuButton).first().waitFor({
        state: "visible",
        timeout: 15_000,
      });
    }
    if (await moreButton.last().isVisible()) {
      await moreButton.last().tap();
    } else {
      await pageMenuButton.last().tap();
    }
    const shareButton = this.#device
      .locator("role=collection")
      .filter({
        has: this.#screen.getByRole("button", {
          name: "Add to Bookmarks",
          exact: true,
        }),
      })
      .getByRole("button", { name: "Share", exact: true });
    await shareButton.waitFor({ state: "visible", timeout: 10_000 });
    await shareButton.tap();
  }

  /**
   * iOS renders the share sheet in a remote view whose XCTest frames start at
   * (0,0) instead of screen coordinates, so a plain tap on the cell lands on
   * the page behind the sheet. Read the hosting container's screen frame and
   * translate the cell's center into screen coordinates.
   */
  async #tapIosShareTarget(): Promise<void> {
    await this.memexTarget.waitFor({ state: "visible", timeout: 15_000 });
    const memexCell = this.#device.locator('role=cell label="Memex"');
    const cell = await memexCell.boundingBox();
    // The activity list holding the target spans the whole remote sheet.
    const sheet = await this.#device
      .locator("role=collection")
      .filter({ has: memexCell })
      .boundingBox();
    if (!cell || !sheet) {
      throw new Error(
        "The share sheet reported no frames for its Memex target.",
      );
    }
    const container = await this.#iosShareSheetContainerFrame(memexCell, sheet);
    const offsetX = container.x - sheet.x;
    const offsetY = container.y - sheet.y;
    await this.#screen.tapAt({
      x: offsetX + cell.x + cell.width / 2,
      y: offsetY + cell.y + cell.height / 2,
    });
    await this.#waitForIosShareHandover();
  }

  /**
   * Finds the host-side container of the remote share sheet: an ancestor
   * container with the same dimensions as `sheet` whose origin is in screen
   * coordinates rather than the remote view's (0,0).
   */
  async #iosShareSheetContainerFrame(
    memexCell: Locator,
    sheet: { x: number; y: number; width: number; height: number },
  ): Promise<{ x: number; y: number; width: number; height: number }> {
    const ancestors = await this.#device
      .locator("role=other")
      .filter({ has: memexCell })
      .all();
    for (const ancestor of ancestors) {
      const box = await ancestor.boundingBox();
      if (
        box &&
        Math.abs(box.width - sheet.width) < 1 &&
        Math.abs(box.height - sheet.height) < 1 &&
        (Math.abs(box.x - sheet.x) >= 1 || Math.abs(box.y - sheet.y) >= 1)
      ) {
        return box;
      }
    }
    throw new Error(
      "The share sheet reported no screen-space host container for its Memex target.",
    );
  }

  /**
   * Waits until Safari leaves the foreground after tapping Memex in the share
   * sheet, so `openApp(appId)` does not foreground Memex before the share
   * extension finishes opening the deep link.
   */
  async #waitForIosShareHandover(): Promise<void> {
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      const state = await this.#device.unstable_raw.client.command.appState({});
      if (
        state.platform === "ios" &&
        state.source === "runner" &&
        state.state !== undefined &&
        state.state !== "runningForeground"
      ) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error(
      "Safari stayed in the foreground after tapping the Memex share target.",
    );
  }
}
