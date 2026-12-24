import type { Browser, WebApp } from "@e2e-dev/web";
import { expect, type Screen } from "e2e";
import {
  createExtensionTestAccount,
  test,
  type ExtensionTestUser,
} from "../../../extension/fixtures.ts";
import type { ExtensionHarness } from "../../../extension/helpers.ts";
import { AppShellPageObject } from "../../../page-objects/app-shell-page-object.ts";
import { ExtensionPairingPageObject } from "../../../page-objects/extension-pairing-page-object.ts";
import { ExtensionServersPageObject } from "../../../page-objects/extension-servers-page-object.ts";
import { SignInPageObject } from "../../../page-objects/sign-in-page-object.ts";

// These tests are one flow, in this order. Each change of the servers and each
// update reloads the extension, which ends it in this browser. The next test is
// the browser restart: it starts Chrome again on the same profile.

const NEW_VERSION = "2099.1.1";

/** A new profile has no second server either, so the last test needs this. */
let isServerRemoved = false;

interface Page {
  app: WebApp;
  browser: Browser;
  screen: Screen;
  extension: ExtensionHarness;
}

async function openServers({
  browser,
  screen,
  extension,
}: Omit<Page, "app">): Promise<ExtensionServersPageObject> {
  await extension.openOptions(browser, "instances");
  const servers = new ExtensionServersPageObject(screen);
  await expect(servers.server(extension.namespace.serverOrigin)).toBeVisible();
  return servers;
}

/** Asks for a sign-in on the servers page and returns the page it opened. */
async function requestSignIn(page: Page): Promise<string> {
  const servers = await openServers(page);
  const signInPages = async () =>
    (await page.extension.openTabUrls()).filter((url) =>
      url.includes("/auth/extension-pairing?nonce="),
    );
  const before = await signInPages();
  await servers.last.signIn.tap();
  const added = async () =>
    (await signInPages()).filter((url) => !before.includes(url));
  await expect
    .poll(async () => (await added()).length, { timeout: 15_000 })
    .toBe(1);
  return (await added())[0]!;
}

async function signInOnWebsite(
  { app, browser, screen }: Page,
  { origin, account }: { origin: string; account: ExtensionTestUser },
): Promise<void> {
  await browser.goto(`${origin}/auth`);
  const signIn = new SignInPageObject(app, screen);
  await signIn.openEmailLogIn();
  await signIn.signIn(account);
  await expect(
    new AppShellPageObject(app, screen).accountMenuButton,
  ).toBeVisible({ timeout: 30_000 });
}

test("a second server that the user adds replaces the active one", async ({
  browser,
  screen,
  extension,
  secondServer,
}) => {
  const servers = await openServers({ browser, screen, extension });
  expect((await extension.storedServers()).active).toBe(
    extension.namespace.serverOrigin,
  );

  await servers.add(secondServer.origin);

  await extension.waitForUnloadBeforeRestart();
});

test("a sign-in that answers after a newer one does not replace its account", async ({
  app,
  browser,
  screen,
  extension,
  secondServer,
}) => {
  const page = { app, browser, screen, extension };
  const { origin } = secondServer;
  const servers = await openServers(page);
  await expect(servers.server(origin)).toBeVisible();
  expect((await extension.storedServers()).active).toBe(origin);

  const [first, second] = await Promise.all([
    createExtensionTestAccount(extension.namespace),
    createExtensionTestAccount(extension.namespace),
  ]);
  const storedAccount = async () =>
    (await extension.storedServers()).accounts[origin];
  const pairing = new ExtensionPairingPageObject(app, screen);
  await signInOnWebsite(page, { origin, account: first });
  const older = await requestSignIn(page);
  const exchange = secondServer.holdNextExchange();
  await browser.goto(older);
  await pairing.connect.tap();
  await expect.poll(async () => exchange.isHeld()).toBe(true);

  await extension.clearSiteData(browser, origin);
  await signInOnWebsite(page, { origin, account: second });
  // Only a finished pairing changes the account of the extension.
  expect(await storedAccount()).not.toBe(second.email);
  await browser.goto(await requestSignIn(page));
  await pairing.connect.tap();
  await expect(pairing.connected).toBeVisible();
  expect(await storedAccount()).toBe(second.email);

  await exchange.release();
  await openServers(page);
  const stored = await extension.storedServers();
  expect(stored.accounts[origin]).toBe(second.email);
  expect(stored.hasPendingSignIn).toBe(false);
  await extension.keepProfileForRestart();
});

test("an update that the admin asks for ends with the new version stored", async ({
  browser,
  screen,
  extension,
  secondServer,
}) => {
  const { origin } = secondServer;
  const before = await extension.storedServers();
  // The sign-in of the test before survived the browser restart.
  expect(before.accounts[origin]).toBeTruthy();
  expect(before.versions[origin]).toBe(secondServer.version);
  secondServer.compatibility = "server_update_required";
  const servers = await openServers({ browser, screen, extension });
  await servers.last.check.tap();
  await expect(servers.updateRequired).toBeVisible();

  await servers.updateServer.tap();

  await expect(servers.updating).toBeVisible();
  expect(secondServer.isUpdateRequested).toBe(true);
  expect((await extension.storedServers()).hasRunningUpdate).toBe(true);
  // The extension follows the update also when its page is closed.
  await browser.goto("about:blank");
  secondServer.version = NEW_VERSION;
  secondServer.compatibility = "compatible";
  await extension.waitForUnloadBeforeRestart();
});

test("a finished server update is reported once after the restart", async ({
  browser,
  screen,
  extension,
  secondServer,
}) => {
  const { origin } = secondServer;
  const servers = await openServers({ browser, screen, extension });
  await expect(servers.updated).toBeVisible();
  await expect(servers.version(NEW_VERSION)).toBeVisible();
  const stored = await extension.storedServers();
  expect(stored.versions[origin]).toBe(NEW_VERSION);
  expect(stored.accounts[origin]).toBeTruthy();
  expect(stored.hasRunningUpdate).toBe(false);
  expect(stored.hasFinishedUpdate).toBe(false);

  await openServers({ browser, screen, extension });
  await expect(servers.version(NEW_VERSION)).toBeVisible();
  await expect(servers.updated).toBeHidden();
  await extension.keepProfileForRestart();
});

test("an extension that is too old for its server installs the update that Chrome offers", async ({
  browser,
  screen,
  extension,
  secondServer,
}) => {
  secondServer.compatibility = "extension_update_required";
  const servers = await openServers({ browser, screen, extension });
  await servers.last.check.tap();
  await expect(servers.version(NEW_VERSION)).toContainText(
    "Update the extension first.",
  );
  expect((await extension.storedServers()).hasBlockedUpdate).toBe(true);

  // A check after the restart must not clear the stored flag.
  secondServer.compatibility = "down";
  await extension.announceExtensionUpdate();

  await extension.waitForUnloadBeforeRestart();
});

test("a server that the user removes loses its session", async ({
  browser,
  screen,
  extension,
  secondServer,
}) => {
  const { origin } = secondServer;
  const servers = await openServers({ browser, screen, extension });
  const before = await extension.storedServers();
  expect(before.hasBlockedUpdate).toBe(false);
  expect(before.accounts[origin]).toBeTruthy();
  await expect(servers.server(origin)).toBeVisible();

  await servers.last.remove.tap();

  await extension.waitForUnloadBeforeRestart();
  isServerRemoved = true;
});

test("a removed server and its session stay away after the restart", async ({
  browser,
  screen,
  extension,
  secondServer,
}) => {
  expect(isServerRemoved).toBe(true);
  const { origin } = secondServer;
  const servers = await openServers({ browser, screen, extension });
  await expect(servers.server(origin)).toBeHidden();
  const stored = await extension.storedServers();
  expect(stored.active).toBe(extension.namespace.serverOrigin);
  expect(Object.keys(stored.versions)).not.toContain(origin);
  expect(Object.keys(stored.accounts)).not.toContain(origin);
});
