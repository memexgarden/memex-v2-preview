import { expect } from "e2e";
import { signIn, test } from "../../fixtures.ts";
import { AppShellPageObject } from "../../page-objects/app-shell-page-object.ts";

test("restores the signed-in session without AbortSignal.any", async ({
  app,
  browser,
  screen,
  accounts,
}) => {
  const account = await accounts.create();
  await browser.addInitScript(() => {
    Reflect.deleteProperty(AbortSignal, "any");
  });
  await signIn(app, browser, account);

  const shell = new AppShellPageObject(app, screen);
  await shell.goto();
  await expect(shell.accountMenuButton).toBeVisible();
  await browser.reload();
  await expect(shell.accountMenuButton).toBeVisible();
  await expect(browser).toHaveURL(/\/dashboard(?:[?#].*)?$/);
});
