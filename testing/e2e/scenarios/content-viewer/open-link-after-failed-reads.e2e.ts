import { type Browser, describe, type WebApp } from "@e2e-dev/web";
import { expect, type Screen } from "e2e";
import {
  type Accounts,
  addNote,
  interruptLinkReads,
  signIn,
  test,
} from "../../fixtures.ts";
import { saveCapturedPage } from "../../fixtures-captured-pages.ts";
import { LibraryPageObject } from "../../page-objects/library-page-object.ts";
import { ViewerPageObject } from "../../page-objects/viewer-page-object.ts";

// A page of testing/e2e/captures/web-pages-two-domains.json.
const PAGE_URL = "https://en.wikipedia.org/wiki/Echidna";
const HEADING = "Echidna";
const NOTE = "Ask the zoo about the puggles";

/** Opens the link of a saved note while the connection for its reads is down. */
async function openLinkWithoutConnection({
  app,
  browser,
  screen,
  accounts,
}: {
  app: WebApp;
  browser: Browser;
  screen: Screen;
  accounts: Accounts;
}) {
  const account = await accounts.create();
  const page = await saveCapturedPage(account, PAGE_URL);
  const note = await addNote(account, page.id, NOTE);
  await signIn(app, browser, account);
  const reads = await interruptLinkReads(browser);
  const viewer = new ViewerPageObject(app, screen, browser);
  await viewer.open(note.id);
  await expect.poll(reads.sent).toBeGreaterThan(0);
  await expect(viewer.loadingPage).toBeHidden({ timeout: 30_000 });
  return { page, reads, viewer };
}

describe("a saved link whose reads fail", () => {
  test("shows a message, and Try again opens the page once the reads work", async ({
    app,
    browser,
    screen,
    accounts,
    evidence,
  }) => {
    const { page, reads, viewer } = await openLinkWithoutConnection({
      app,
      browser,
      screen,
      accounts,
    });
    // Before the first check, so that a run on code without the message has it.
    await evidence.capture("failure", undefined, { layout: true });
    await expect(viewer.linkFailure).toBeVisible();
    const whole = {
      layout: true,
      measure: { tryAgain: viewer.tryAgainButton, back: viewer.backButton },
    };

    await browser.keyboard.press("Tab");
    await expect(viewer.tryAgainButton).toBeFocused();
    await evidence.capture("focus-try-again", undefined, {
      ...whole,
      scale: 1,
    });
    await browser.keyboard.press("Tab");
    await expect(viewer.backButton).toBeFocused();
    await evidence.capture("focus-back", undefined, { ...whole, scale: 1 });

    const sentBefore = reads.sent();
    const drop = reads.hold();
    await viewer.tryAgainButton.click();
    await expect.poll(reads.sent).toBeGreaterThan(sentBefore);
    await expect(viewer.tryAgainButton).toBeDisabled();
    await expect(viewer.linkFailure).toBeVisible();
    await evidence.capture("retry-running", undefined, whole);
    drop();
    await expect(viewer.tryAgainButton).toBeEnabled();
    await expect(viewer.linkFailure).toBeVisible();
    await evidence.capture("retry-failed", undefined, whole);

    await reads.restore();
    await viewer.tryAgainButton.click();
    await expect(browser).toHaveTitle(page.title);
    await expect(viewer.documentText(HEADING)).toBeVisible({
      timeout: 30_000,
    });
    await expect(viewer.linkFailure).toBeHidden();
    await evidence.capture("opened-after-retry", undefined, { layout: true });
  });

  test("goes to the library with Back", async ({
    app,
    browser,
    screen,
    accounts,
  }) => {
    const { page, reads, viewer } = await openLinkWithoutConnection({
      app,
      browser,
      screen,
      accounts,
    });
    await expect(viewer.linkFailure).toBeVisible();

    await reads.restore();
    await viewer.backButton.click();

    await expect(
      new LibraryPageObject(app, screen).card(page.title),
    ).toBeVisible();
  });
});
