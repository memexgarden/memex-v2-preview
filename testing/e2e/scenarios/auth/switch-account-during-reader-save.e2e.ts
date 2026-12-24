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
import { AppShellPageObject } from "../../page-objects/app-shell-page-object.ts";
import { NotesSidebarPageObject } from "../../page-objects/notes-sidebar-page-object.ts";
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
// Another real article of the development library.
const ARTICLE_FILE = fileURLToPath(
  new URL(
    "../../../../server/database/seed/object-storage/pdf-assets/f1c645e3-f523-5016-9785-900aeb8e63a9/source.pdf",
    import.meta.url,
  ),
);
const ARTICLE_PAGES = 5;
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

/** The saved PDFs that a note of the account belongs to. */
async function pdfsWithNotes(backend: BackendProbe, account: TestAccount) {
  const ids = (await savedIds(backend, account)).join(",");
  const pdfIds = (await savedPdfIds(backend, account)).join(",");
  const links = await backend.rows<{ target_id: string }>(
    account,
    "content_entities_relationships",
    {
      select: "target_id",
      source_id: `in.(${ids})`,
      target_id: `in.(${pdfIds})`,
    },
  );
  return links.map((link) => link.target_id);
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

describe("another account signs in while the reader uploads a local PDF", () => {
  test("does not save the PDF for the next account", async ({
    app,
    browser,
    screen,
    accounts,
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
    // The next account opens the PDF itself. This is the only save.
    await browser.reload();
    await expect(viewer.pageCount(PAPER_PAGES)).toBeVisible();
    await expect.poll(uploads.delivered, { timeout: 30_000 }).toBe(2);
    await expect.poll(saves.handled, { timeout: 30_000 }).toBeGreaterThan(0);
    expect(saves.sent()).toBe(1);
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

test("the reader keeps the PDF that is open when the save of an earlier PDF ends", async ({
  app,
  browser,
  screen,
  accounts,
  backend,
}) => {
  const account = await accounts.create();
  await signIn(app, browser, account);
  const viewer = new ViewerPageObject(app, screen, browser);
  const notes = new NotesSidebarPageObject(screen);
  await viewer.openLink(`file://${PAPER_FILE}`);
  await viewer.choosePdfFile(PAPER_FILE);
  await expect
    .poll(async () => (await savedPdfIds(backend, account)).length, {
      timeout: 30_000,
    })
    .toBe(1);
  const [paperId] = await savedPdfIds(backend, account);

  const saves = await holdContentSaves(browser);
  await viewer.openFromPhoneDashboard({ url: `file://${ARTICLE_FILE}` });
  await viewer.choosePdfFile(ARTICLE_FILE);
  await expect(viewer.pageCount(ARTICLE_PAGES)).toBeVisible();
  await expect.poll(saves.handled, { timeout: 30_000 }).toBe(1);
  await viewer.openFromPhoneDashboard({ contentId: paperId! });
  await expect(viewer.pageCount(PAPER_PAGES)).toBeVisible({ timeout: 30_000 });
  saves.release();
  await expect.poll(saves.delivered).toBe(1);

  await expect(viewer.pageCount(PAPER_PAGES)).toBeVisible();
  // A new note goes to the PDF that the reader shows.
  await notes.writeNewNote("Compare the training cost");
  await notes.saveNote();
  await expect
    .poll(() => pdfsWithNotes(backend, account), { timeout: 15_000 })
    .toEqual([paperId]);
  expect(await savedPdfIds(backend, account)).toHaveLength(2);
});
