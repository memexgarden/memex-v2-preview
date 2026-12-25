import type { Browser, BrowserTab, WebApp } from "@e2e-dev/web";
import type { Screen } from "e2e";
import type { TestAccount } from "../fixtures.ts";
import { AppShellPageObject } from "./app-shell-page-object.ts";
import { SignInPageObject } from "./sign-in-page-object.ts";

/** Wide enough for the account menu of the desktop layout. */
const DESKTOP_VIEWPORT = { width: 1280, height: 720 } as const;

/**
 * The app in a second tab. A sign-out in the first tab would close what is
 * open there. From the second tab the account changes while it stays open.
 */
export class SecondTabPageObject {
  readonly #app: WebApp;
  readonly #browser: Browser;
  readonly #screen: Screen;
  #tab: BrowserTab | undefined;

  constructor(app: WebApp, browser: Browser, screen: Screen) {
    this.#app = app;
    this.#browser = browser;
    this.#screen = screen;
  }

  /**
   * Signs out in the tab, which then shows the sign-in page. A later call uses
   * the same tab: `signIn` of the fixtures would sign its account in again in
   * each new one.
   */
  signOut(): Promise<void> {
    return this.#atDesktopWidth(() => this.#signOut());
  }

  switchAccount(account: TestAccount): Promise<void> {
    return this.#atDesktopWidth(async () => {
      await this.#signOut();
      const signInPage = new SignInPageObject(this.#app, this.#screen);
      await signInPage.openEmailLogIn();
      await signInPage.signIn(account);
      await new AppShellPageObject(
        this.#app,
        this.#screen,
      ).accountMenuButton.waitFor({ state: "visible", timeout: 30_000 });
    });
  }

  /** The browser has one size for all tabs, so the first tab gets its own back. */
  async #atDesktopWidth(work: () => Promise<void>): Promise<void> {
    const viewport = await this.#browser.evaluate(() => ({
      width: window.innerWidth,
      height: window.innerHeight,
    }));
    if (this.#tab) await this.#tab.activate();
    else this.#tab = await this.#browser.newTab();
    await this.#browser.setViewport(DESKTOP_VIEWPORT);
    await work();
    await this.#browser.setViewport(viewport);
  }

  async #signOut(): Promise<void> {
    const appShell = new AppShellPageObject(this.#app, this.#screen);
    await appShell.goto();
    await appShell.signOut();
    await new SignInPageObject(this.#app, this.#screen).heading.waitFor({
      state: "visible",
    });
  }
}
