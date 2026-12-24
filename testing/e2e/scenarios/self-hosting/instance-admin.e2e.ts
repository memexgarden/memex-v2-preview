import { type Browser, describe, type WebRoute } from "@e2e-dev/web";
import { expect } from "e2e";
import { instanceAdminEmail, signIn, test } from "../../fixtures.ts";
import { ExtensionPairingPageObject } from "../../page-objects/extension-pairing-page-object.ts";
import {
  type AdminSectionName,
  InstanceAdminPageObject,
} from "../../page-objects/instance-admin-page-object.ts";

const UPDATE_CHECK = "**/api/admin/updates/check";
const FEATURES = "**/api/admin/features";
const BACKUPS = "**/api/admin/backups";
const ADMIN_STATUS = "**/api/admin/status";

interface UpdateState {
  lastCheckedAt: string | null;
}

describe("instance administration", () => {
  test("shows the instance status to an instance admin", async ({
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

    await expect(adminPage.heading).toBeVisible({ timeout: 15_000 });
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

interface AdminAction {
  title: string;
  section: AdminSectionName;
  button: string;
  request: string;
  method: string;
  prepare?: (adminPage: InstanceAdminPageObject) => Promise<void>;
}

const ADMIN_ACTIONS: AdminAction[] = [
  {
    title: "saving the OpenRouter key",
    section: "AI search",
    button: "Save",
    request: FEATURES,
    method: "PUT",
    prepare: (adminPage) => adminPage.openRouterKeyField.fill("sk-or-unknown"),
  },
  {
    title: "a restart",
    section: "AI search",
    button: "Restart Memex",
    request: "**/api/admin/restart",
    method: "POST",
  },
  {
    title: "a backup",
    section: "Backups",
    button: "Create backup",
    request: BACKUPS,
    method: "POST",
  },
];

describe("instance administration of an installation", () => {
  for (const action of ADMIN_ACTIONS) {
    test(`starts again cleanly after ${action.title} failed while the page was closed`, async ({
      app,
      browser,
      screen,
      accounts,
    }) => {
      const admin = await accounts.create({ email: instanceAdminEmail() });
      await signIn(app, browser, admin);
      await showAsInstallation(browser);
      let sent = 0;
      let failed = 0;
      let release: () => void = () => {};
      const released = new Promise<void>((resolve) => {
        release = resolve;
      });
      await browser.route(action.request, async (route) => {
        if (route.request.method !== action.method) return route.fallback();
        sent++;
        await released;
        await route.abort();
        failed++;
      });
      const adminPage = new InstanceAdminPageObject(app, screen);
      const button = adminPage.button(action.section, action.button);
      await adminPage.goto();
      await action.prepare?.(adminPage);

      await button.click();
      await expect.poll(() => sent).toBe(1);
      await adminPage.leave();
      await expect(adminPage.destination).toBeVisible();
      release();
      await expect.poll(() => failed).toBe(1);

      // The new page does not show the failure of the closed one.
      await adminPage.open();
      await expect(button).toBeVisible();
      await expect(adminPage.failure(action.section)).toHaveCount(0);
      // The same action on the open page shows its failure.
      await action.prepare?.(adminPage);
      await button.click();
      await expect.poll(() => sent).toBe(2);
      await expect(adminPage.failure(action.section)).toBeVisible();
    });
  }
});

type JsonObject = Record<string, string | number | boolean>;

/**
 * An isolated namespace belongs to its deployment, so its admin cannot change
 * features or backups. The reads say here that the admin can, as in an
 * installation; each write still goes to the real server or fails.
 */
async function showAsInstallation(browser: Browser): Promise<void> {
  await browser.route(FEATURES, async (route) => {
    if (route.request.method !== "GET") return route.fallback();
    const response = await route.fetch();
    const features = await response.json<JsonObject>();
    await route.fulfill({
      json: {
        ...features,
        editable: true,
        openRouter: { configured: false, restartRequired: true },
      },
    });
  });
  await browser.route(BACKUPS, async (route) => {
    if (route.request.method !== "GET") return route.fallback();
    const response = await route.fetch();
    const { settings, backups } = await response.json<{
      settings: JsonObject;
      backups: string[];
    }>();
    await route.fulfill({
      json: {
        settings: {
          ...settings,
          editable: true,
          mode: "folder",
          folder: "/backups",
        },
        backups,
      },
    });
  });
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
