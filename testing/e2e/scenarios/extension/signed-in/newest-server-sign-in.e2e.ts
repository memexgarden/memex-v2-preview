import { expect } from "e2e";
import { test } from "../../../extension/fixtures.ts";
import { ExtensionPairingPageObject } from "../../../page-objects/extension-pairing-page-object.ts";
import { ExtensionServersPageObject } from "../../../page-objects/extension-servers-page-object.ts";

const NO_LONGER_VALID =
  "This sign-in page is no longer valid. Select Sign in again on the Memex servers page.";

test("only the newest of two sign-in pages connects the extension to its server", async ({
  app,
  browser,
  screen,
  extension,
  signedInExtension,
}) => {
  expect(signedInExtension.id).toBeTruthy();
  await extension.openOptions(browser, "instances");
  const servers = new ExtensionServersPageObject(screen);
  await expect(servers.server(extension.namespace.serverOrigin)).toBeVisible();
  // The tabs of the runner do not include the tabs that the extension opens.
  const signInPages = async () =>
    (await extension.openTabUrls()).filter((url) =>
      url.includes("/auth/extension-pairing?nonce="),
    );
  const openSignInPage = async () => {
    const before = await signInPages();
    await servers.signIn.tap();
    const added = async () =>
      (await signInPages()).filter((url) => !before.includes(url));
    await expect
      .poll(async () => (await added()).length, { timeout: 15_000 })
      .toBe(1);
    return (await added())[0]!;
  };
  const older = await openSignInPage();
  const newer = await openSignInPage();
  const pairing = new ExtensionPairingPageObject(app, screen);

  await browser.goto(older);
  await pairing.connect.tap();
  await expect(pairing.error).toHaveText(NO_LONGER_VALID);
  // Persisted: the refused page left the newest request in place.
  expect((await extension.storedServers()).hasPendingSignIn).toBe(true);

  await browser.goto(newer);
  await pairing.connect.tap();
  await expect(pairing.connected).toBeVisible();
  await expect
    .poll(async () => (await extension.storedServers()).hasPendingSignIn)
    .toBe(false);

  // The same page cannot connect again, because no sign-in waits for it.
  await browser.goto(newer);
  await pairing.connect.tap();
  await expect(pairing.error).toHaveText(NO_LONGER_VALID);
});
