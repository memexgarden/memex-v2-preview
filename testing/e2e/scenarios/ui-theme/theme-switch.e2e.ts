import { describe } from "@e2e-dev/web";
import { expect } from "e2e";
import { signIn, test } from "../../fixtures.ts";
import { AppShellPageObject } from "../../page-objects/app-shell-page-object.ts";
import { LibraryPageObject } from "../../page-objects/library-page-object.ts";
import { SignInPageObject } from "../../page-objects/sign-in-page-object.ts";
import { ThemeSwitchPageObject } from "../../page-objects/theme-switch-page-object.ts";

describe("theme preference", () => {
  test("chooses the dark theme in the account menu and keeps it after a reload", async ({
    app,
    browser,
    screen,
    accounts,
  }) => {
    const account = await accounts.create();
    await signIn(app, browser, account);
    const appShell = new AppShellPageObject(app, screen);
    const theme = new ThemeSwitchPageObject(screen, "account menu");
    await appShell.goto();
    await appShell.openAccountMenu();
    await expect(theme.choice("System theme")).toHaveAttribute(
      "aria-checked",
      "true",
    );

    await theme.choose("Dark theme");

    await expect(theme.choice("Dark theme")).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await expect(theme.choice("System theme")).toHaveAttribute(
      "aria-checked",
      "false",
    );
    await browser.reload();
    await appShell.openAccountMenu();
    await expect(theme.choice("Dark theme")).toHaveAttribute(
      "aria-checked",
      "true",
    );

    await theme.choose("Light theme");

    await expect(theme.choice("Light theme")).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await browser.reload();
    await appShell.openAccountMenu();
    await expect(theme.choice("Light theme")).toHaveAttribute(
      "aria-checked",
      "true",
    );
  });

  test("chooses a theme in the account menu with the arrow keys", async ({
    app,
    browser,
    screen,
    accounts,
  }) => {
    const account = await accounts.create();
    await signIn(app, browser, account);
    const appShell = new AppShellPageObject(app, screen);
    const theme = new ThemeSwitchPageObject(screen, "account menu");
    await appShell.goto();
    // The search field takes the focus as the app starts.
    await expect(new LibraryPageObject(app, screen).searchField).toBeFocused();
    await appShell.accountMenuButton.press("Enter");
    await expect(theme.choice("System theme")).toBeVisible();

    // The menu wraps around, so the theme switch at its end is one step up.
    await browser.keyboard.press("ArrowUp");
    await expect(theme.choice("System theme")).toBeFocused();
    await browser.keyboard.press("ArrowUp");
    await expect(theme.choice("Dark theme")).toBeFocused();
    await browser.keyboard.press("Enter");

    await expect(theme.choice("Dark theme")).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await expect(theme.choice("System theme")).toHaveAttribute(
      "aria-checked",
      "false",
    );
  });

  test("keeps a choice made on the sign-in page after signing in", async ({
    app,
    screen,
    accounts,
  }) => {
    const account = await accounts.create();
    const signInPage = new SignInPageObject(app, screen);
    const appShell = new AppShellPageObject(app, screen);
    const theme = new ThemeSwitchPageObject(screen, "auth page");
    const menuTheme = new ThemeSwitchPageObject(screen, "account menu");
    await signInPage.goto();

    await theme.choose("Dark theme");
    await expect(theme.choice("Dark theme")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await signInPage.openEmailLogIn();
    await signInPage.signIn(account);

    await expect(appShell.accountMenuButton).toBeVisible();
    await appShell.openAccountMenu();
    await expect(menuTheme.choice("Dark theme")).toHaveAttribute(
      "aria-checked",
      "true",
    );
  });
});
