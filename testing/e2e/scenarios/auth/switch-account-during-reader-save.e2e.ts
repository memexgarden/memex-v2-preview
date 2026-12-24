import { fileURLToPath } from "node:url";
import { type Browser, describe, type WebApp } from "@e2e-dev/web";
import { expect, type Screen } from "e2e";
import {
  type BackendProbe,
  holdContentLookups,
  holdContentSaves,
  holdPdfUploads,
  signIn,
  type TestAccount,
  test,
} from "../../fixtures.ts";
import { AddContentPageObject } from "../../page-objects/add-content-page-object.ts";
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
// A real paper of the development library. The reader opens it as a local file.
const PAPER_FILE = fileURLToPath(
  new URL(
    "../../../../server/database/seed/object-storage/pdf-assets/0f31ca5d-9734-5273-ac4a-090d208e45dd/NIPS-2017-attention-is-all-you-need-Paper.pdf",
    import.meta.url,
  ),
);
const PAPER_PAGES = 11;
// A well-formed id that no content has.
const MISSING_CONTENT_ID = "00000000-0000-4000-8000-000000000000";

/**
 * A sign-out in the reader's own tab would close the reader. From a second tab
 * the account changes while the reader stays open.
 */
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

async function savedIds(backend: BackendProbe, account: TestAccount) {
  const saved = await backend.rows<{ content_id: string }>(
    account,
    "user_content_entities",
    { select: "content_id", user_id: `eq.${account.id}` },
  );
  return saved.map((row) => row.content_id);
}

async function savedPdfIds(backend: BackendProbe, account: TestAccount) {
  const ids = await savedIds(backend, account);
  if (ids.length === 0) return [];
  const pdfs = await backend.rows<{ id: string }>(account, "content_entities", {
    select: "id",
    type: "eq.pdf",
    id: `in.(${ids.join(",")})`,
  });
  return pdfs.map((pdf) => pdf.id);
}

async function savedVideoIds(backend: BackendProbe, account: TestAccount) {
  const ids = await savedIds(backend, account);
  if (ids.length === 0) return [];
  const videos = await backend.rows<{ external_id: string }>(
    account,
    "content_entities",
    {
      select: "external_id",
      id: `in.(${ids.join(",")})`,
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
    const saves = await holdContentSaves(browser);
    await viewer.openLink(VIDEO_URL);
    await expect.poll(saves.handled, { timeout: 30_000 }).toBe(1);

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
    const reads = await holdContentLookups(browser);
    const saves = await holdContentSaves(browser);
    saves.release();
    await viewer.openLink(VIDEO_URL, { contentId: MISSING_CONTENT_ID });
    await expect.poll(reads.handled).toBeGreaterThan(0);

    await switchAccountInNewTab({ app, browser, screen }, second);
    await readerTab!.activate();
    await expect(viewer.noNotesYet).toBeHidden();
    reads.release();

    await expect(viewer.noNotesYet).toBeVisible();
    expect(await savedVideoIds(backend, first)).toEqual([]);
    expect(await savedVideoIds(backend, second)).toEqual([]);
    // The next account opens the link itself. This is the only save.
    await browser.reload();
    await expect(viewer.title(VIDEO_TITLE)).toBeVisible({ timeout: 30_000 });
    expect(saves.sent()).toBe(1);
    expect(await savedVideoIds(backend, second)).toEqual([VIDEO_ID]);
  });
});

describe("another account signs in while the reader saves a local PDF", () => {
  test("does not save the PDF for the next account", async ({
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
    const uploads = await holdPdfUploads(browser);
    const saves = await holdContentSaves(browser);
    saves.release();
    await viewer.openLink(`file://${PAPER_FILE}`);
    await viewer.choosePdfFile(PAPER_FILE);
    await expect(viewer.pageCount(PAPER_PAGES)).toBeVisible();
    await expect.poll(uploads.handled, { timeout: 30_000 }).toBe(1);
    await expect(viewer.savePageButton).toBeHidden();

    await switchAccountInNewTab({ app, browser, screen }, second);
    await readerTab!.activate();
    uploads.release();

    await expect(viewer.savePageButton).toBeVisible({ timeout: 30_000 });
    expect(saves.sent()).toBe(0);
    expect(await savedPdfIds(backend, second)).toEqual([]);
    // The next account opens the PDF itself. This is the only save.
    await browser.reload();
    await expect(viewer.pageCount(PAPER_PAGES)).toBeVisible();
    await expect
      .poll(async () => (await savedPdfIds(backend, second)).length, {
        timeout: 30_000,
      })
      .toBe(1);
    await expect(viewer.savedButton).toBeVisible();
    expect(saves.sent()).toBe(1);
    expect(await savedPdfIds(backend, first)).toEqual([]);
  });

  test("keeps a PDF that was saved for the previous account out of the next one", async ({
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
    const saves = await holdContentSaves(browser);
    await viewer.openLink(`file://${PAPER_FILE}`);
    await viewer.choosePdfFile(PAPER_FILE);
    await expect.poll(saves.handled, { timeout: 30_000 }).toBe(1);

    await switchAccountInNewTab({ app, browser, screen }, second);
    await readerTab!.activate();
    saves.release();

    await expect(viewer.savePageButton).toBeVisible();
    expect(await savedPdfIds(backend, first)).toHaveLength(1);
    expect(await savedPdfIds(backend, second)).toEqual([]);
    // The next account saves the PDF when it opens the PDF itself.
    await browser.reload();
    await expect(viewer.pageCount(PAPER_PAGES)).toBeVisible();
    await expect
      .poll(async () => (await savedPdfIds(backend, second)).length, {
        timeout: 30_000,
      })
      .toBe(1);
    await expect(viewer.savedButton).toBeVisible();
  });
});

describe("another account signs in while the dashboard uploads a PDF", () => {
  test("does not save the PDF for the next account", async ({
    app,
    browser,
    screen,
    accounts,
    backend,
    evidence,
  }) => {
    const first = await accounts.create();
    const second = await accounts.create();
    await signIn(app, browser, first);
    const addContent = new AddContentPageObject(app, screen);
    const [dashboardTab] = browser.tabs();
    const uploads = await holdPdfUploads(browser);
    const saves = await holdContentSaves(browser);
    saves.release();
    await addContent.goto();
    await expect(addContent.emptyLibraryMessage).toBeVisible();
    await addContent.uploadFiles([PAPER_FILE]);
    await expect.poll(uploads.handled, { timeout: 30_000 }).toBe(1);
    await expect(addContent.emptyLibraryMessage).toBeHidden();
    await evidence.capture("pdf-uploading");

    await switchAccountInNewTab({ app, browser, screen }, second);
    await dashboardTab!.activate();
    uploads.release();
    // The card of the first upload goes away without a save or a failure.
    await expect(addContent.emptyLibraryMessage).toBeVisible({
      timeout: 30_000,
    });
    await expect(addContent.indexingFailedLabel).toBeHidden();
    await evidence.capture("pdf-after-account-change");
    expect(saves.sent()).toBe(0);

    // The next account uploads the PDF itself. This is the only save.
    await browser.reload();
    await expect(addContent.emptyLibraryMessage).toBeVisible();
    await addContent.uploadFiles([PAPER_FILE]);
    await expect
      .poll(async () => (await savedPdfIds(backend, second)).length, {
        timeout: 30_000,
      })
      .toBe(1);
    expect(saves.sent()).toBe(1);
    expect(await savedPdfIds(backend, first)).toEqual([]);
  });
});
