import { expect } from "e2e";
import {
  createExtensionTestAccount,
  test,
} from "../../../extension/fixtures.ts";
import { delaySignInLink } from "../../../extension/provider-sign-in-fixtures.ts";
import { ExtensionSignInPageObject } from "../../../page-objects/extension-sign-in-page-object.ts";
import { SignInPageObject } from "../../../page-objects/sign-in-page-object.ts";

test("a person signs the extension into their Memex server with email and password", async ({
  app,
  browser,
  screen,
  extension,
  extensionUser,
  extensionDb,
}) => {
  const sessionsBefore = await extensionDb.query<{ id: string }>(
    'select id from memex_auth.session where "userId" = $1',
    [extensionUser.id],
  );

  await extension.openOptions(browser, "auth");
  const signIn = new ExtensionSignInPageObject(screen);
  await expect(signIn.heading).toBeVisible();
  await signIn.logInWithEmail(extensionUser.email, extensionUser.password);

  // Persisted: this sign-in created a new session for the account.
  await expect
    .poll(async () => {
      const sessions = await extensionDb.query<{ id: string }>(
        'select id from memex_auth.session where "userId" = $1',
        [extensionUser.id],
      );
      return sessions.filter(
        (session) => !sessionsBefore.some((before) => before.id === session.id),
      ).length;
    })
    .toBeGreaterThan(0);

  // The extension closes its sign-in page or moves the tab to the dashboard.
  // Opening the dashboard at that moment would stop one of the two.
  await expect
    .poll(() => extension.openTabUrls())
    .not.toContain(extension.url("options.html#auth"));

  // Visible: the person's Memex web app is now signed in too.
  await app.open("/dashboard");
  await expect(screen.getByRole("button", "Open account menu")).toBeVisible({
    timeout: 20_000,
  });
});

test("a person who signs in on the web app is signed in to the extension too, also on a slow connection", async ({
  app,
  browser,
  screen,
  extension,
}) => {
  // A page that opens after the link would tell the extension too.
  let dashboardIsOpen = () => {};
  const dashboard = new Promise<void>((resolve) => (dashboardIsOpen = resolve));
  await delaySignInLink(browser, 1_500, dashboard);
  await extension.closeOnboardingTab();
  // The page stays open after the sign-in of a new account.
  const account = await createExtensionTestAccount(extension.namespace);
  await extension.openOptions(browser, "auth");
  const extensionSignIn = new ExtensionSignInPageObject(screen);
  await expect(extensionSignIn.heading).toBeVisible();
  const extensionPage = browser.tabs().find((tab) => tab.isActive())!;

  await browser.newTab();
  const webSignIn = new SignInPageObject(app, screen);
  await webSignIn.goto();
  await webSignIn.openEmailLogIn();
  await webSignIn.signIn(account);
  await expect(browser).toHaveURL(
    `${extension.namespace.serverOrigin}/dashboard`,
    { timeout: 20_000 },
  );
  dashboardIsOpen();

  // The person opens no other Memex page after the sign-in.
  await expect
    .poll(async () => (await extension.storedServers()).accounts, {
      timeout: 20_000,
    })
    .toEqual({ [extension.namespace.serverOrigin]: account.email });
  await extensionPage.activate();
  await expect(extensionSignIn.signedIn).toBeVisible();
});

test("after the sign-in, the onboarding tab the install opened moves on to the dashboard", async ({
  browser,
  screen,
  extension,
  extensionUser,
}) => {
  const onboarding = `${extension.namespace.serverOrigin}/auth?extensionOnboarding=1`;
  await expect
    // oxlint-disable-next-line memex/return-await
    .poll(async () => await extension.openTabUrls(), { timeout: 20_000 })
    .toContain(onboarding);

  await extension.openOptions(browser, "auth");
  const signIn = new ExtensionSignInPageObject(screen);
  await expect(signIn.heading).toBeVisible();
  await signIn.logInWithEmail(extensionUser.email, extensionUser.password);

  await expect
    // oxlint-disable-next-line memex/return-await
    .poll(async () => await extension.openTabUrls(), { timeout: 15_000 })
    .toContain(`${extension.namespace.serverOrigin}/dashboard`);
});

test("a person who finished onboarding on the web and signs the extension in right after lands on the dashboard, not on Get started", async ({
  browser,
  screen,
  extension,
}) => {
  // Prerequisite: an account made and taken through onboarding moments ago,
  // the way a person who just finished it on the web has one.
  const account = await createExtensionTestAccount(extension.namespace);

  await extension.openOptions(browser, "auth");
  const signIn = new ExtensionSignInPageObject(screen);
  await expect(signIn.heading).toBeVisible();
  await signIn.logInWithEmail(account.email, account.password);

  // Visible: the sign-in tab shows the dashboard, signed in as the account.
  await expect(browser).toHaveURL(
    `${extension.namespace.serverOrigin}/dashboard`,
    { timeout: 20_000 },
  );
  await expect(screen.getByRole("button", "Open account menu")).toBeVisible({
    timeout: 20_000,
  });
  // ...and it came there directly: the page was not first loaded as
  // /get-started and forwarded (the document's own load and its referrer).
  const arrival = await browser.evaluate(() => ({
    loaded:
      (
        performance.getEntriesByType("navigation")[0] as
          PerformanceNavigationTiming | undefined
      )?.name ?? "",
    referrer: document.referrer,
  }));
  expect(arrival.loaded).not.toContain("/get-started");
  expect(arrival.referrer).not.toContain("/get-started");
});

for (const failure of [
  {
    what: "a wrong password",
    email: "account",
    password: "Wrong-password-123",
  },
  {
    what: "an email without an account",
    email: "no-memex-account-e2e@testing.memex.garden",
    password: "Wrong-password-123",
  },
]) {
  test(`signing the extension in with ${failure.what} is refused and starts no session`, async ({
    browser,
    screen,
    extension,
    extensionUser,
    extensionDb,
  }) => {
    const email =
      failure.email === "account" ? extensionUser.email : failure.email;
    const sessionsBefore = await extensionDb.query<{ id: string }>(
      'select id from memex_auth.session where "userId" = $1',
      [extensionUser.id],
    );

    await extension.openOptions(browser, "auth");
    const signIn = new ExtensionSignInPageObject(screen);
    await expect(signIn.heading).toBeVisible();
    await signIn.logInWithEmail(email, failure.password);

    // Visible: the refusal, on the same sign-in screen.
    await expect(signIn.error).toHaveText("Invalid email or password");
    await expect(signIn.logIn).toBeVisible();
    await expect(browser).toHaveURL(extension.url("options.html#auth"));

    // Persisted: no session was created for the account.
    const sessionsAfter = await extensionDb.query<{ id: string }>(
      'select id from memex_auth.session where "userId" = $1',
      [extensionUser.id],
    );
    expect(sessionsAfter.map((row) => row.id).sort()).toEqual(
      sessionsBefore.map((row) => row.id).sort(),
    );
  });
}
