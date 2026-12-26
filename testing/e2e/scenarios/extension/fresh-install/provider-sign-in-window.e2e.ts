import type { Browser } from "@e2e-dev/web";
import { expect, type Screen } from "e2e";
import {
  createExtensionTestAccount,
  test,
} from "../../../extension/fixtures.ts";
import type { ExtensionHarness } from "../../../extension/helpers.ts";
import {
  delaySignInLink,
  showLocalProviderPage,
} from "../../../extension/provider-sign-in-fixtures.ts";
import { ExtensionSignInPageObject } from "../../../page-objects/extension-sign-in-page-object.ts";
import { ProviderPageObject } from "../../../page-objects/provider-page-object.ts";
import { SignInPageObject } from "../../../page-objects/sign-in-page-object.ts";

const CLOSED =
  "The sign-in did not finish. Finish it in its window, or try again.";

async function openSignInPage(
  browser: Browser,
  screen: Screen,
  extension: ExtensionHarness,
) {
  await extension.openOptions(browser, "auth");
  const signIn = new ExtensionSignInPageObject(screen);
  await expect(signIn.heading).toBeVisible();
  const page = browser.tabs().find((tab) => tab.isActive());
  return { signIn, page: page! };
}

test("a person signs the extension in with a provider in a window of the web app", async ({
  browser,
  screen,
  extension,
  evidence,
}) => {
  // The page stays open after the sign-in of a new account.
  const account = await createExtensionTestAccount(extension.namespace);
  await showLocalProviderPage({
    browser,
    namespace: extension.namespace,
    account,
  });
  const { signIn, page } = await openSignInPage(browser, screen, extension);

  const window = await browser.waitForPopup(() =>
    signIn.continueWithProvider.tap(),
  );
  const provider = new ProviderPageObject(screen);
  await expect(provider.heading).toBeVisible();
  await page.activate();
  await evidence.capture("waiting-for-window", signIn.heading, {
    layout: true,
  });
  await window.activate();
  await provider.allow.tap();

  // The window closes, and the page of the extension takes the new account.
  await expect.poll(() => window.isClosed()).toBe(true);
  await page.activate();
  await expect(signIn.signedIn).toBeVisible({ timeout: 20_000 });
  await expect
    .poll(async () => (await extension.storedServers()).accounts)
    .toEqual({
      [extension.namespace.serverOrigin]: account.email,
    });
});

test("a person can finish in a window that the provider separated from the extension, also on a slow connection", async ({
  browser,
  screen,
  extension,
}) => {
  await delaySignInLink(browser, 1_500);
  // The page stays open after the sign-in of a new account.
  const account = await createExtensionTestAccount(extension.namespace);
  await showLocalProviderPage({
    browser,
    namespace: extension.namespace,
    account,
    cutsOffOpener: true,
  });
  await extension.closeOnboardingTab();
  const { signIn, page } = await openSignInPage(browser, screen, extension);

  await browser.waitForPopup(() => signIn.continueWithProvider.tap());
  const provider = new ProviderPageObject(screen);
  await expect(provider.heading).toBeVisible();
  await provider.allow.tap();
  await expect(provider.signingIn).toBeVisible();

  // The web app is signed in then, and its sign-in link reaches the extension.
  await page.activate();
  await expect(signIn.signedIn).toBeVisible({ timeout: 20_000 });
  await expect
    .poll(async () => (await extension.storedServers()).accounts)
    .toEqual({
      [extension.namespace.serverOrigin]: account.email,
    });
});

test("a person who closes the window sees why the sign-in stopped, and can try again", async ({
  browser,
  screen,
  extension,
  extensionUser,
  evidence,
}) => {
  await showLocalProviderPage({
    browser,
    namespace: extension.namespace,
    account: extensionUser,
  });
  const { signIn, page } = await openSignInPage(browser, screen, extension);
  const window = await browser.waitForPopup(() =>
    signIn.continueWithProvider.tap(),
  );
  await expect(new ProviderPageObject(screen).heading).toBeVisible();

  await window.close();

  await page.activate();
  await expect(signIn.error).toHaveText(CLOSED, { timeout: 15_000 });
  await evidence.capture("window-closed", signIn.error, { layout: true });

  await browser.waitForPopup(() => signIn.continueWithProvider.tap());
  await expect(new ProviderPageObject(screen).heading).toBeVisible();
});

test("a person sees that the browser blocked the window", async ({
  browser,
  screen,
  extension,
  evidence,
}) => {
  // What the browser gives the page when the person blocks its pop-ups.
  await browser.addInitScript(() => {
    globalThis.open = () => null;
  });
  const { signIn } = await openSignInPage(browser, screen, extension);

  await signIn.continueWithProvider.tap();

  await expect(signIn.error).toHaveText(
    "The browser blocked the sign-in window. Allow popups for Memex, then try again.",
  );
  await evidence.capture("window-blocked", signIn.error, { layout: true });
});

test("a signed-in person who opens the address of the sign-in window in a tab reads that it can be closed", async ({
  app,
  browser,
  screen,
  extension,
  extensionUser,
  evidence,
}) => {
  const signIn = new SignInPageObject(app, screen);
  await signIn.goto();
  await signIn.openEmailLogIn();
  await signIn.signIn(extensionUser);
  await expect(browser).toHaveURL(
    `${extension.namespace.serverOrigin}/dashboard`,
    { timeout: 20_000 },
  );

  await app.open("/auth?mode=auth&requestId=opened-in-a-tab");

  const { signedInTab, signingIn } = new ProviderPageObject(screen);
  await expect(signedInTab).toBeVisible({ timeout: 20_000 });
  await expect(signingIn).toBeHidden();
  await evidence.capture("signed-in-tab", signedInTab, { layout: true });
});
