import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe } from "@e2e-dev/web";
import { expect } from "e2e";
import {
  type BackendProbe,
  holdContentSaves,
  holdPdfUploads,
  signIn,
  type TestAccount,
  test,
} from "../../fixtures.ts";
import { AddContentPageObject } from "../../page-objects/add-content-page-object.ts";
import { ViewerPageObject } from "../../page-objects/viewer-page-object.ts";

// A real paper of the development library. A new account does not have it.
const PAPER_FILE = fileURLToPath(
  new URL(
    "../../../../server/database/seed/object-storage/pdf-assets/0f31ca5d-9734-5273-ac4a-090d208e45dd/NIPS-2017-attention-is-all-you-need-Paper.pdf",
    import.meta.url,
  ),
);
const PAPER_PAGES = 11;
// Another real paper of the development library, which the server has indexed.
const OTHER_PAPER_FILE = fileURLToPath(
  new URL(
    "../../../../server/database/seed/object-storage/pdf-assets/2cca6da9-eb74-5fa3-aa7f-1b7563cf2ff4/source.pdf",
    import.meta.url,
  ),
);
// The SHA-256 of each file, by which the server knows a PDF.
const fingerprint = (file: string) =>
  createHash("sha256").update(readFileSync(file)).digest("hex");

/** The fingerprints of the PDFs in the library of the account. */
async function savedPdfs(backend: BackendProbe, account: TestAccount) {
  const saved = await backend.rows<{ content_id: string }>(
    account,
    "user_content_entities",
    { select: "content_id", user_id: `eq.${account.id}` },
  );
  if (saved.length === 0) return [];
  const pdfs = await backend.rows<{ external_id: string }>(
    account,
    "content_entities",
    {
      select: "external_id",
      type: "eq.pdf",
      id: `in.(${saved.map((row) => row.content_id).join(",")})`,
    },
  );
  return pdfs.map((pdf) => pdf.external_id).sort();
}

describe("open a PDF from the disk in the Memex reader", () => {
  test("saves the PDF, and opens it later without the file", async ({
    app,
    browser,
    screen,
    accounts,
    backend,
  }) => {
    const account = await accounts.create();
    await signIn(app, browser, account);
    const viewer = new ViewerPageObject(app, screen, browser);
    const savedIds = async () => {
      const rows = await backend.rows<{ content_id: string }>(
        account,
        "user_content_entities",
        { select: "content_id", user_id: `eq.${account.id}` },
      );
      return rows.map((row) => row.content_id);
    };
    expect(await savedIds()).toEqual([]);

    await viewer.openLink(`file://${PAPER_FILE}`);
    await viewer.choosePdfFile(PAPER_FILE);

    await expect(viewer.pageCount(PAPER_PAGES)).toBeVisible();
    await expect
      .poll(async () => (await savedIds()).length, { timeout: 30_000 })
      .toBe(1);
    await expect(viewer.savedButton).toBeVisible();
    const [savedId] = await savedIds();
    const [saved] = await backend.rows<{ type: string }>(
      account,
      "content_entities",
      { select: "type", id: `eq.${savedId}` },
    );
    expect(saved?.type).toBe("pdf");

    await expect.poll(() => viewer.canLeave()).toBe(true);
    await viewer.open(savedId!);
    await expect(viewer.pageCount(PAPER_PAGES)).toBeVisible({
      timeout: 30_000,
    });
    await expect(viewer.choosePdfFileButton).toBeHidden();
  });

  test("connects the first highlight to a PDF that was not saved before", async ({
    app,
    browser,
    screen,
    accounts,
    backend,
  }) => {
    const account = await accounts.create();
    await signIn(app, browser, account);
    const viewer = new ViewerPageObject(app, screen, browser);
    // The reader cannot upload the file when it opens, so the PDF stays unsaved.
    const uploads = "**/api/v1/functions/prepare-pdf-source-upload";
    let refused = 0;
    await browser.route(uploads, (route) => {
      refused++;
      return route.abort();
    });
    await viewer.openLink(`file://${PAPER_FILE}`);
    await viewer.choosePdfFile(PAPER_FILE);
    await expect(viewer.pageCount(PAPER_PAGES)).toBeVisible();
    await expect.poll(() => refused).toBe(1);
    await browser.unroute(uploads);

    // The reader finds the words of a page after the first touch of the pointer,
    // so the first drag can select nothing. The drag is over the abstract.
    await expect
      .poll(async () => {
        await viewer.dragOverPdfText(0.8);
        return viewer.highlightAction.isVisible();
      })
      .toBe(true);
    await viewer.highlightAction.click();

    // The server can give the PDF another ID when it reads the file. Then the
    // relationship row follows it, so the test reads the ID from that row.
    const highlighted = async () => {
      const rows = await backend.rows<{ content_id: string }>(
        account,
        "user_content_entities",
        { select: "content_id", user_id: `eq.${account.id}` },
      );
      if (rows.length === 0) return [];
      const ids = `in.(${rows.map((row) => row.content_id).join(",")})`;
      const links = await backend.rows<{ target_id: string }>(
        account,
        "content_entities_relationships",
        {
          select: "target_id",
          source_id: ids,
          target_id: ids,
          relationship_type: "eq.selector",
        },
      );
      return links.map((link) => link.target_id);
    };
    await expect
      .poll(async () => (await highlighted()).length, { timeout: 15_000 })
      .toBe(1);
    const [pdfId] = await highlighted();
    const [pdf] = await backend.rows<{ type: string }>(
      account,
      "content_entities",
      { select: "type", id: `eq.${pdfId}` },
    );
    expect(pdf?.type).toBe("pdf");

    await expect.poll(() => viewer.canLeave()).toBe(true);
    await viewer.open(pdfId!);
    await expect(viewer.pageCount(PAPER_PAGES)).toBeVisible({
      timeout: 30_000,
    });
    await expect(
      screen.getByText(/mechanisms, dispensing with/).first(),
    ).toBeVisible();
  });
});

describe("leave the reader while it saves a PDF from the disk", () => {
  test("saves the PDF after the reader closes", async ({
    app,
    browser,
    screen,
    accounts,
    backend,
  }) => {
    const account = await accounts.create();
    await signIn(app, browser, account);
    const viewer = new ViewerPageObject(app, screen, browser);
    const addContent = new AddContentPageObject(app, screen);
    const uploads = await holdPdfUploads(browser);
    await viewer.openLink(`file://${PAPER_FILE}`);
    await viewer.choosePdfFile(PAPER_FILE);
    await expect(viewer.pageCount(PAPER_PAGES)).toBeVisible();
    await expect.poll(uploads.handled, { timeout: 30_000 }).toBe(1);

    await viewer.backButton.click();
    await expect(addContent.emptyLibraryMessage).toBeVisible();
    await expect(viewer.backButton).toBeHidden();
    expect(await savedPdfs(backend, account)).toEqual([]);
    uploads.release();

    await expect
      .poll(() => savedPdfs(backend, account), { timeout: 30_000 })
      .toEqual([fingerprint(PAPER_FILE)]);
  });

  test("saves a PDF one time when it opens again, and another PDF beside it", async ({
    app,
    browser,
    screen,
    accounts,
    backend,
  }) => {
    const account = await accounts.create();
    await signIn(app, browser, account);
    const viewer = new ViewerPageObject(app, screen, browser);
    const addContent = new AddContentPageObject(app, screen);
    const uploads = await holdPdfUploads(browser);
    const saves = await holdContentSaves(browser);
    saves.release();
    await viewer.openLink(`file://${PAPER_FILE}`);
    await viewer.choosePdfFile(PAPER_FILE);
    await expect(viewer.pageCount(PAPER_PAGES)).toBeVisible();
    await expect.poll(uploads.handled, { timeout: 30_000 }).toBe(1);

    // Back and forth without a page load, so the first save still runs and the
    // reader still has the file.
    await viewer.backButton.click();
    await expect(addContent.emptyLibraryMessage).toBeVisible();
    await browser.back();
    await expect(viewer.pageCount(PAPER_PAGES)).toBeVisible();
    await viewer.backButton.click();
    await addContent.uploadFiles([OTHER_PAPER_FILE]);
    await expect.poll(uploads.handled, { timeout: 30_000 }).toBe(2);
    expect(await savedPdfs(backend, account)).toEqual([]);
    uploads.release();

    await expect
      .poll(() => savedPdfs(backend, account), { timeout: 30_000 })
      .toEqual([fingerprint(PAPER_FILE), fingerprint(OTHER_PAPER_FILE)].sort());
    await expect.poll(saves.delivered).toBe(2);
    expect(saves.sent()).toBe(2);
    expect(uploads.sent()).toBe(2);
  });
});
