import { type Browser, describe, type WebRoute } from "@e2e-dev/web";
import { expect } from "e2e";
import { instanceAdminEmail, signIn, test } from "../../fixtures.ts";
import { ExtensionPairingPageObject } from "../../page-objects/extension-pairing-page-object.ts";
import { InstanceAdminPageObject } from "../../page-objects/instance-admin-page-object.ts";

const UPDATE_CHECK = "**/api/admin/updates/check";
const ADMIN_STATUS = "**/api/admin/status";

interface UpdateState {
  lastCheckedAt: string | null;
}

describe("instance administration", () => {
  test("opens the Admin settings with the instance status for an instance admin", async ({
    app,
    browser,
    screen,
    accounts,
  }) => {
    // The namespace lists this address in MEMEX_ADMIN_EMAILS.
    const admin = await accounts.create({ email: instanceAdminEmail() });
    await signIn(app, browser, admin);
    const adminPage = new InstanceAdminPageObject(app, screen);

    await adminPage.goto();

    await expect(adminPage.currentPage).toHaveText("Admin", {
      timeout: 15_000,
    });
    await expect(adminPage.heading).toBeVisible();
    await expect(adminPage.operationalStatus).toBeVisible();
  });

  test("finishes an accepted update check after the admin leaves the page", async ({
    app,
    browser,
    screen,
    accounts,
  }) => {
    const admin = await accounts.create({ email: instanceAdminEmail() });
    await signIn(app, browser, admin);
    const adminPage = new InstanceAdminPageObject(app, screen);
    await adminPage.goto();
    await expect(adminPage.operationalStatus).toBeVisible();
    const check = await holdUpdateChecks(browser);

    await adminPage.checkForUpdatesButton.click();
    await expect.poll(() => check.sent()).toBe(1);
    await adminPage.leave();
    await expect(adminPage.destination).toBeVisible();
    await expect(adminPage.checkForUpdatesButton).toHaveCount(0);
    let checkedAt: string | null = null;
    check.answer(async (route) => {
      const response = await route.fetch();
      const body = await response.json<{ state: UpdateState }>();
      checkedAt = body.state.lastCheckedAt;
      await route.fulfill({
        status: response.status,
        contentType: "application/json",
        body: await response.body(),
      });
    });

    await expect.poll(() => check.answered()).toBe(1);
    expect(checkedAt).not.toBeNull();
    const [status] = await Promise.all([
      browser.waitForResponse(ADMIN_STATUS),
      adminPage.open(),
    ]);
    const shown = await status.json<{ update: UpdateState }>();
    expect(shown.update.lastCheckedAt).toBe(checkedAt);
    await expect(adminPage.checkForUpdatesButton).toBeEnabled();
    await expect(adminPage.updatesNotice).toHaveCount(0);
    await expect(adminPage.updatesFailure).toHaveCount(0);
  });

  test("checks for updates again after a check failed while the page was closed", async ({
    app,
    browser,
    screen,
    accounts,
  }) => {
    const admin = await accounts.create({ email: instanceAdminEmail() });
    await signIn(app, browser, admin);
    const adminPage = new InstanceAdminPageObject(app, screen);
    await adminPage.goto();
    await expect(adminPage.operationalStatus).toBeVisible();
    const check = await holdUpdateChecks(browser);

    await adminPage.checkForUpdatesButton.click();
    await expect.poll(() => check.sent()).toBe(1);
    await adminPage.leave();
    await expect(adminPage.destination).toBeVisible();
    check.answer((route) => route.abort());
    await expect.poll(() => check.answered()).toBe(1);
    await adminPage.open();

    await expect(adminPage.checkForUpdatesButton).toBeEnabled();
    await expect(adminPage.updatesNotice).toHaveCount(0);
    await expect(adminPage.updatesFailure).toHaveCount(0);
    await browser.unroute(UPDATE_CHECK);
    await adminPage.checkForUpdatesButton.click();
    await expect(adminPage.updatesNotice).toBeVisible();
  });
});

type Answer = (route: WebRoute) => Promise<void>;

/** Holds each update check until the test gives its answer. */
async function holdUpdateChecks(browser: Browser) {
  let sent = 0;
  let answered = 0;
  let answer: (answer: Answer) => void = () => {};
  const given = new Promise<Answer>((resolve) => {
    answer = resolve;
  });
  await browser.route(UPDATE_CHECK, async (route) => {
    sent++;
    const reply = await given;
    await reply(route);
    answered++;
  });
  return { sent: () => sent, answered: () => answered, answer };
}

describe("extension pairing link", () => {
  test("opens the pairing page for a pairing link", async ({
    app,
    browser,
    screen,
    accounts,
  }) => {
    const account = await accounts.create();
    await signIn(app, browser, account);
    const pairing = new ExtensionPairingPageObject(app, screen);

    await pairing.goto("?code=unknown");

    await expect(pairing.heading).toBeVisible({ timeout: 15_000 });
  });
});
