import { fileURLToPath } from "node:url";
import { describe } from "@e2e-dev/web";
import { expect } from "e2e";
import { signIn, test } from "../../fixtures.ts";
import { ViewerPageObject } from "../../page-objects/viewer-page-object.ts";

// A real paper of the development library. A new account does not have it.
const PAPER_FILE = fileURLToPath(
  new URL(
    "../../../../server/database/seed/object-storage/pdf-assets/0f31ca5d-9734-5273-ac4a-090d208e45dd/NIPS-2017-attention-is-all-you-need-Paper.pdf",
    import.meta.url,
  ),
);
const PAPER_PAGES = 11;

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
    const viewer = new ViewerPageObject(app, screen);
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

    await viewer.open(pdfId!);
    await expect(viewer.pageCount(PAPER_PAGES)).toBeVisible({
      timeout: 30_000,
    });
    await expect(
      screen.getByText(/mechanisms, dispensing with/).first(),
    ).toBeVisible();
  });
});
