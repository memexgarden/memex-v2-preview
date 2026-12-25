import { expect } from "e2e";
import { deleteAccountOnAnotherDevice } from "../../../extension/deleted-account-fixtures.ts";
import {
  createExtensionTestAccount,
  test,
} from "../../../extension/fixtures.ts";
import { ExtensionSignInPageObject } from "../../../page-objects/extension-sign-in-page-object.ts";

const PAGE_URL =
  "https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/204";

test("a person who deleted the account on another device is signed out of the extension and can sign in to another account", async ({
  browser,
  screen,
  extension,
  evidence,
}) => {
  const { namespace } = extension;
  const deleted = await createExtensionTestAccount(namespace);
  const next = await createExtensionTestAccount(namespace);
  const accounts = async () => (await extension.storedServers()).accounts;
  await extension.openOptions(browser, "auth");
  const signIn = new ExtensionSignInPageObject(screen);
  await signIn.logInWithEmail(deleted.email, deleted.password);
  await expect
    .poll(accounts, { timeout: 20_000 })
    .toEqual({ [namespace.serverOrigin]: deleted.email });

  await deleteAccountOnAnotherDevice(namespace, deleted);
  // Not openWebsite: a signed-out person gets no Memex button to wait for.
  await browser.goto(PAGE_URL);

  await expect.poll(accounts, { timeout: 20_000 }).toEqual({});
  await extension.openOptions(browser, "auth");
  await expect(signIn.heading).toBeVisible();
  await evidence.capture("sign-in-after-deletion", signIn.heading, {
    layout: true,
  });
  await signIn.logInWithEmail(next.email, next.password);
  await expect
    .poll(accounts, { timeout: 20_000 })
    .toEqual({ [namespace.serverOrigin]: next.email });
});

test("a person who opens the sign-in page of the extension first after the deletion gets the form", async ({
  browser,
  screen,
  extension,
}) => {
  const { namespace } = extension;
  const deleted = await createExtensionTestAccount(namespace);
  const accounts = async () => (await extension.storedServers()).accounts;
  await extension.openOptions(browser, "auth");
  const signIn = new ExtensionSignInPageObject(screen);
  await signIn.logInWithEmail(deleted.email, deleted.password);
  await expect
    .poll(accounts, { timeout: 20_000 })
    .toEqual({ [namespace.serverOrigin]: deleted.email });

  await deleteAccountOnAnotherDevice(namespace, deleted);
  await extension.openOptions(browser, "auth");

  await expect(signIn.heading).toBeVisible();
  await expect(signIn.signedIn).toHaveCount(0);
  await expect.poll(accounts, { timeout: 20_000 }).toEqual({});
});
