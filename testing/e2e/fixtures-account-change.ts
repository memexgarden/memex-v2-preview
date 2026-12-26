import type { Browser, WebApp } from "@e2e-dev/web";
import { signIn, signInMobileHost, type TestAccount } from "./fixtures.ts";

/**
 * Signs `first` in and returns the change to `second` in a new tab. There is no
 * sign-out between the two, so the first tab stays open until it learns of the
 * change.
 */
export async function signInWithLaterAccountChange({
  app,
  browser,
  first,
  second,
}: {
  app: WebApp;
  browser: Browser;
  first: TestAccount;
  second: TestAccount;
}): Promise<() => Promise<void>> {
  // This signs in one time. `signIn` signs its account in in each new tab.
  await signInMobileHost(app, browser, first);
  return async () => {
    await signIn(app, browser, second);
    await browser.newTab();
    await app.open("/dashboard");
  };
}
