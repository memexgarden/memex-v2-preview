import { type Browser, describe, type WebApp } from "@e2e-dev/web";
import { expect, type Screen } from "e2e";
import {
  type BackendProbe,
  signIn,
  type TestAccount,
  test,
} from "../../fixtures.ts";
import { AppShellPageObject } from "../../page-objects/app-shell-page-object.ts";
import { SignInPageObject } from "../../page-objects/sign-in-page-object.ts";
import { ViewerPageObject } from "../../page-objects/viewer-page-object.ts";

// A real public video that every namespace has, so that its save calls no
// provider. A new account does not have it.
const VIDEO_ID = "B1WP3jgavbA";
// The title that the server has for the video.
const VIDEO_TITLE =
  "Quantum Paradoxes: 5 Ways to Test the Multiverse | Maria Violaris";
const VIDEO_URL = `https://www.youtube.com/watch?v=${VIDEO_ID}`;
// A well-formed id that no content has.
const MISSING_CONTENT_ID = "00000000-0000-4000-8000-000000000000";
const SAVE_FUNCTION = "**/api/v1/functions/save-content-entity";
const CONTENT_READ = "**/api/v1/functions/get-content-entities";

/**
 * The server handles each request at once, and the app gets the answers after
 * the release. The server refuses a request that arrives after the sign-out.
 */
async function holdAnswers(browser: Browser, pattern: string) {
  let release: () => void = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  let count = 0;
  let delivered = 0;
  await browser.route(pattern, async (route) => {
    const { status, headers, body } = await route.fetch();
    const answer = await body();
    count++;
    await released;
    await route.fulfill({ status, headers, body: answer });
    delivered++;
  });
  return { count: () => count, delivered: () => delivered, release };
}

/** Signs in as another account in a second tab, as a person does. */
async function switchAccountInNewTab(
  { app, browser, screen }: { app: WebApp; browser: Browser; screen: Screen },
  account: TestAccount,
) {
  const appShell = new AppShellPageObject(app, screen);
  const signInPage = new SignInPageObject(app, screen);
  await browser.newTab();
  await appShell.goto();
  await appShell.signOut();
  // The app opens the sign-in page itself.
  await expect(signInPage.heading).toBeVisible();
  await signInPage.openEmailLogIn();
  await signInPage.signIn(account);
  await expect(appShell.accountMenuButton).toBeVisible({ timeout: 30_000 });
}

async function savedVideoIds(backend: BackendProbe, account: TestAccount) {
  const saved = await backend.rows<{ content_id: string }>(
    account,
    "user_content_entities",
    { select: "content_id", user_id: `eq.${account.id}` },
  );
  if (saved.length === 0) return [];
  const videos = await backend.rows<{ external_id: string }>(
    account,
    "content_entities",
    {
      select: "external_id",
      id: `in.(${saved.map((row) => row.content_id).join(",")})`,
    },
  );
  return videos.map((video) => video.external_id);
}

describe("another account signs in while the reader saves a link", () => {
  test("saves the link for the account that opened it", async ({
    app,
    browser,
    screen,
    accounts,
    backend,
  }) => {
    const first = await accounts.create();
    const second = await accounts.create();
    await signIn(app, browser, first);
    const viewer = new ViewerPageObject(app, screen, browser);
    const [readerTab] = browser.tabs();
    const saves = await holdAnswers(browser, SAVE_FUNCTION);
    await viewer.openLink(VIDEO_URL);
    await expect.poll(saves.count, { timeout: 30_000 }).toBe(1);

    await switchAccountInNewTab({ app, browser, screen }, second);
    await readerTab!.activate();
    saves.release();

    await expect.poll(saves.delivered).toBe(1);
    expect(await savedVideoIds(backend, first)).toEqual([VIDEO_ID]);
    expect(await savedVideoIds(backend, second)).toEqual([]);
    await expect(viewer.title(VIDEO_TITLE)).toBeHidden();
    // The next account saves the link when it opens the link itself.
    await browser.reload();
    await expect(viewer.title(VIDEO_TITLE)).toBeVisible();
    await expect
      .poll(() => savedVideoIds(backend, second), { timeout: 30_000 })
      .toEqual([VIDEO_ID]);
  });

  test("does not save a link for the next account when the reader was still looking for it", async ({
    app,
    browser,
    screen,
    accounts,
    backend,
  }) => {
    const first = await accounts.create();
    const second = await accounts.create();
    await signIn(app, browser, first);
    const viewer = new ViewerPageObject(app, screen, browser);
    const [readerTab] = browser.tabs();
    const reads = await holdAnswers(browser, CONTENT_READ);
    const saves = await holdAnswers(browser, SAVE_FUNCTION);
    saves.release();
    await viewer.openLink(VIDEO_URL, { contentId: MISSING_CONTENT_ID });
    await expect.poll(reads.count).toBeGreaterThan(0);

    await switchAccountInNewTab({ app, browser, screen }, second);
    await readerTab!.activate();
    await expect(viewer.noNotesYet).toBeHidden();
    reads.release();

    await expect(viewer.noNotesYet).toBeVisible();
    expect(await savedVideoIds(backend, first)).toEqual([]);
    expect(saves.count()).toBe(0);
    expect(await savedVideoIds(backend, second)).toEqual([]);
  });
});
