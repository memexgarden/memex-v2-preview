import type { Browser } from "@e2e-dev/web";
import { expect, type Screen } from "e2e";
import { ExtensionSignInPageObject } from "../page-objects/extension-sign-in-page-object.ts";
import { withoutReload } from "./background-restart.ts";
import type { ExtensionTestUser } from "./fixture-types.ts";
import type { ExtensionHarness } from "./helpers.ts";
import type { SecondServer } from "./second-server.ts";

interface Setup {
  browser: Browser;
  extension: ExtensionHarness;
  secondServer: SecondServer;
}

/**
 * Makes the second server the active one with the extension's own command
 * (prerequisite; a scenario of its own adds one on the servers page).
 */
export async function connectSecondServer({
  browser,
  extension,
  secondServer,
}: Setup): Promise<void> {
  await extension.openOptions(browser, "instances");
  const add = async () => {
    const answer = await browser.evaluate(async (origin: string) => {
      const { runtime } = (
        globalThis as unknown as {
          chrome: {
            runtime: { sendMessage(message: unknown): Promise<unknown> };
          };
        }
      ).chrome;
      return JSON.stringify(
        await runtime.sendMessage({
          type: "MEMEX_BACKEND_PROFILE_COMMAND",
          action: "add",
          origin,
        }),
      );
    }, secondServer.origin);
    expect(JSON.parse(answer)).toMatchObject({ ok: true });
  };
  await withoutReload({ browser, extension, change: add });
  expect((await extension.storedServers()).active).toBe(secondServer.origin);
}

/** Signs the extension in to the second server on its own sign-in page. */
export async function signInToSecondServer({
  browser,
  extension,
  secondServer,
  screen,
  account,
}: Setup & { screen: Screen; account: ExtensionTestUser }): Promise<void> {
  await extension.openOptions(browser, "auth");
  const signIn = new ExtensionSignInPageObject(screen);
  await expect(signIn.heading).toBeVisible();
  await signIn.logInWithEmail(account.email, account.password);
  await browser.waitForURL(`${secondServer.origin}/dashboard`);
  const { accounts } = await extension.storedServers();
  expect(accounts[secondServer.origin]).toBe(account.email);
}
