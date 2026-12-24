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
});
