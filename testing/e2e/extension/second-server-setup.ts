import type { Browser } from "@e2e-dev/web";
import { expect } from "e2e";
import { withoutReload } from "./background-restart.ts";
import {
  namespaceEnvironment,
  signInExtensionTestAccount,
} from "./fixture-gateway.ts";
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
      // The background worker answers these commands only once it has started.
      const type = "MEMEX_BACKEND_PROFILE_COMMAND";
      const deadline = Date.now() + 20_000;
      while (!(await runtime.sendMessage({ type, action: "list" }))) {
        if (Date.now() > deadline) {
          throw new Error("The extension's worker did not answer in 20 s");
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      return JSON.stringify(
        await runtime.sendMessage({
          type,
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

/**
 * Signs the browser in on the website of the second server without its sign-in
 * page. The website shares the session with an extension that has none, over
 * the product's own sign-in link.
 */
export async function signInOnSecondServer({
  browser,
  extension: { namespace },
  secondServer,
  account,
}: Setup & { account: ExtensionTestUser }): Promise<void> {
  const { origin, signInLinks } = secondServer;
  const session = await signInExtensionTestAccount(
    namespace,
    await namespaceEnvironment(namespace),
    account,
  );
  const discovery = await fetch(`${origin}/.well-known/mem?schemaVersion=2`);
  const { instanceId } = (await discovery.json()) as { instanceId: string };
  // A page of this origin on which no client of the website runs yet.
  await browser.goto(`${origin}/version`);
  await browser.evaluate(
    ({ key, value }: { key: string; value: string }) => {
      localStorage.setItem(key, value);
      return true;
    },
    { key: `memex-auth:${instanceId}`, value: JSON.stringify(session) },
  );
  await browser.goto(`${origin}/dashboard`);
  await expect
    .poll(async () => secondServer.signInLinks, { timeout: 30_000 })
    .toBeGreaterThan(signInLinks);
  // The extension looks for the link when a page of its server opens.
  await browser.goto(`${origin}/dashboard`);
}

export async function waitForExtensionAccount({
  extension,
  secondServer: { origin },
  account,
}: Omit<Setup, "browser"> & { account: ExtensionTestUser }): Promise<void> {
  await expect
    .poll(async () => (await extension.storedServers()).accounts[origin], {
      timeout: 30_000,
    })
    .toBe(account.email);
}
