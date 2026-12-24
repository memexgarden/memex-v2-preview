import type { Browser } from "@e2e-dev/web";
import { expect, type Screen } from "e2e";
import {
  connectSecondServer,
  createExtensionTestAccount,
  signInOnSecondServer,
  test,
  waitForExtensionAccount,
} from "../../../extension/fixtures.ts";
import type { ExtensionHarness } from "../../../extension/helpers.ts";
import { ExtensionPairingPageObject } from "../../../page-objects/extension-pairing-page-object.ts";
import { ExtensionServersPageObject } from "../../../page-objects/extension-servers-page-object.ts";

const NEW_VERSION = "2099.1.1";

interface Page {
  browser: Browser;
  screen: Screen;
  extension: ExtensionHarness;
}

async function openServers({
  browser,
  screen,
  extension,
}: Page): Promise<ExtensionServersPageObject> {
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

test("a second server that the user adds is the active one after a restart", async ({
  browser,
  screen,
  extension,
  secondServer,
  restartBrowser,
}) => {
  const { origin } = secondServer;
  const servers = await openServers({ browser, screen, extension });
  expect((await extension.storedServers()).active).toBe(
    extension.namespace.serverOrigin,
  );

  await servers.add(origin);

  await extension.waitForUnload();
  const restarted = await restartBrowser();
  const shown = await restarted.openServers();
  await expect.poll(() => shown.server(origin).isVisible()).toBe(true);
  const stored = await restarted.extension.storedServers();
  expect(stored.active).toBe(origin);
  expect(stored.versions[origin]).toBe(secondServer.version);
});

test("a sign-in that answers after a newer one does not replace its account", async ({
  app,
  browser,
  screen,
  extension,
  secondServer,
}) => {
  await connectSecondServer({ browser, extension, secondServer });
  const page = { browser, screen, extension };
  const website = { browser, extension, secondServer };
  const { origin } = secondServer;
  const [first, second] = await Promise.all([
    createExtensionTestAccount(extension.namespace),
    createExtensionTestAccount(extension.namespace),
  ]);
  const storedAccount = async () =>
    (await extension.storedServers()).accounts[origin];
  const pairing = new ExtensionPairingPageObject(app, screen);
  await signInOnSecondServer({ ...website, account: first });
  await waitForExtensionAccount({ ...website, account: first });
  const older = await requestSignIn(page);
  const exchange = secondServer.holdNextExchange();
  await browser.goto(older);
  await pairing.connect.tap();
  await expect.poll(async () => exchange.isHeld()).toBe(true);

  await extension.clearSiteData(browser, origin);
  await signInOnSecondServer({ ...website, account: second });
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
});

test("an update that the admin asks for stores the new version and is reported once", async ({
  browser,
  screen,
  extension,
  secondServer,
  restartBrowser,
}) => {
  const { origin } = secondServer;
  const account = await createExtensionTestAccount(extension.namespace);
  await connectSecondServer({ browser, extension, secondServer });
  await signInOnSecondServer({ browser, extension, secondServer, account });
  await waitForExtensionAccount({ extension, secondServer, account });
  expect((await extension.storedServers()).versions[origin]).toBe(
    secondServer.version,
  );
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
  await extension.waitForUnload();

  const restarted = await restartBrowser();
  const first = await restarted.openServers();
  await expect.poll(() => first.updated.isVisible()).toBe(true);
  await expect.poll(() => first.version(NEW_VERSION).isVisible()).toBe(true);
  const stored = await restarted.extension.storedServers();
  expect(stored.versions[origin]).toBe(NEW_VERSION);
  expect(stored.accounts[origin]).toBe(account.email);
  expect(stored.hasRunningUpdate).toBe(false);
  expect(stored.hasFinishedUpdate).toBe(false);
  const second = await restarted.openServers();
  await expect.poll(() => second.version(NEW_VERSION).isVisible()).toBe(true);
  expect(await second.updated.isVisible()).toBe(false);
});

test("an extension that is too old for its server installs the update that Chrome offers", async ({
  browser,
  screen,
  extension,
  secondServer,
  restartBrowser,
}) => {
  // The page then shows which of the two servers it speaks of.
  secondServer.version = NEW_VERSION;
  await connectSecondServer({ browser, extension, secondServer });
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

  await extension.waitForUnload();
  const restarted = await restartBrowser();
  const stored = await restarted.extension.storedServers();
  expect(stored.active).toBe(secondServer.origin);
  expect(stored.hasBlockedUpdate).toBe(false);
});

test("a server that the user removes and its session stay away after a restart", async ({
  browser,
  screen,
  extension,
  secondServer,
  restartBrowser,
}) => {
  const { origin } = secondServer;
  const account = await createExtensionTestAccount(extension.namespace);
  await connectSecondServer({ browser, extension, secondServer });
  await signInOnSecondServer({ browser, extension, secondServer, account });
  await waitForExtensionAccount({ extension, secondServer, account });
  const servers = await openServers({ browser, screen, extension });
  await expect(servers.server(origin)).toBeVisible();

  await servers.last.remove.tap();

  await extension.waitForUnload();
  const restarted = await restartBrowser();
  const shown = await restarted.openServers();
  await expect
    .poll(() => shown.server(extension.namespace.serverOrigin).isVisible())
    .toBe(true);
  expect(await shown.server(origin).isVisible()).toBe(false);
  const stored = await restarted.extension.storedServers();
  expect(stored.active).toBe(extension.namespace.serverOrigin);
  expect(Object.keys(stored.versions)).not.toContain(origin);
  expect(Object.keys(stored.accounts)).not.toContain(origin);
});
