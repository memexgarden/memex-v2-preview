import { expect } from "e2e";
import { test } from "../../../extension/fixtures.ts";
import { ExtensionHighlightTooltipPageObject } from "../../../page-objects/extension-highlight-tooltip-page-object.ts";
import { ExtensionHostPageObject } from "../../../page-objects/extension-host-page-object.ts";
import { ExtensionSidebarPageObject } from "../../../page-objects/extension-sidebar-page-object.ts";

const HIGHLIGHTS_SQL = `
    select count(*)::int as count
    from content_entities annotation
    join content_entities_relationships ref
      on ref.source_id = annotation.id and ref.relationship_type = 'reference'
    join content_entities selector
      on selector.id = ref.target_id and selector.type = 'selector'
    join content_entities page
      on page.id = (selector.metadata->>'target_id')::uuid
    where annotation.type = 'annotation'
      and annotation.user_id = $1 and page.metadata->>'url' = $2`;

const STATUS_PAGES =
  "https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status";

test("a highlight of another page that cannot open is reported, and the same click opens its page once back online", async ({
  browser,
  extension,
  signedInExtension,
  extensionDb,
}) => {
  const highlightedUrl = `${STATUS_PAGES}/424`;
  const inPage = extension.inPage(browser);

  // Prerequisite: a highlight on one page, made the usual way.
  await extension.openWebsite(browser, highlightedUrl);
  const title = await browser.title();
  const host = new ExtensionHostPageObject(browser);
  const tooltip = new ExtensionHighlightTooltipPageObject(inPage);
  const quote = (await host.dragSelectFirstLine(host.firstParagraph)).trim();
  expect(quote.length).toBeGreaterThan(10);
  await tooltip.highlight.tap();
  await expect
    .poll(async () => {
      const [row] = await extensionDb.query<{ count: number }>(HIGHLIGHTS_SQL, [
        signedInExtension.id,
        highlightedUrl,
      ]);
      return row?.count;
    })
    .toBe(1);

  // On another page, the library shows the note of the highlight.
  await extension.openWebsite(browser, `${STATUS_PAGES}/426`);
  await browser.keyboard.press("Alt+f");
  const sidebar = new ExtensionSidebarPageObject(inPage);
  const openError = sidebar.notificationNamed(
    "Could not open the page of the highlight.",
  );
  await sidebar.openLibraryCardNotes(title);
  const highlight = sidebar.highlightInNote(quote);
  await expect(highlight).toBeVisible({ timeout: 20_000 });
  const pagesOfHighlight = async () =>
    (await extension.openTabUrls()).filter((url) =>
      url.startsWith(highlightedUrl),
    ).length;

  // The connection to the Memex server drops (prerequisite).
  const network = await extension.cutBackgroundNetwork();
  try {
    await highlight.tap();

    await expect(openError).toBeVisible();
    expect(await pagesOfHighlight()).toBe(0);
  } finally {
    await network.restore();
  }

  // Back online: the same click opens the page of the highlight.
  await highlight.tap();
  await expect.poll(pagesOfHighlight, { timeout: 20_000 }).toBe(1);
});
