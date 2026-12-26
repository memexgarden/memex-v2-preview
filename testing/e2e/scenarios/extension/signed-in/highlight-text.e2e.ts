import { expect } from "e2e";
import { test } from "../../../extension/fixtures.ts";
import { holdMdnPictures } from "../../../fixtures-routes.ts";
import { ExtensionHighlightTooltipPageObject } from "../../../page-objects/extension-highlight-tooltip-page-object.ts";
import { ExtensionHostPageObject } from "../../../page-objects/extension-host-page-object.ts";

// Highlights by the account on the page: the annotation, its text selector
// (whose quote is the highlighted text) and the page it points at.
const PAGE_HIGHLIGHTS_SQL = `
    select annotation.id, selector.metadata->>'quote' as quote
    from content_entities annotation
    join content_entities_relationships ref
      on ref.source_id = annotation.id and ref.relationship_type = 'reference'
    join content_entities selector
      on selector.id = ref.target_id
     and selector.type = 'selector'
     and selector.metadata->>'selector_type' = 'text_selector'
    join content_entities page
      on page.id = (selector.metadata->>'target_id')::uuid
    where annotation.type = 'annotation'
      and annotation.user_id = $1
      and page.metadata->>'url' = $2`;

/** Highlight marks split at inline elements; compare their words only. */
const words = (text: string) => text.replace(/\s+/g, "");

test("a person highlights a passage from the selection toolbar and it is shown again after a reload", async ({
  browser,
  screen,
  extension,
  signedInExtension,
  extensionDb,
  evidence,
}) => {
  // Real MDN reference page; the selected words are read from the live page.
  const pageUrl =
    "https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/100";
  const params = [signedInExtension.id, pageUrl];
  expect(await extensionDb.query(PAGE_HIGHLIGHTS_SQL, params)).toHaveLength(0);

  await extension.openWebsite(browser, pageUrl);
  const host = new ExtensionHostPageObject(browser);
  const tooltip = new ExtensionHighlightTooltipPageObject(
    extension.inPage(browser),
  );
  const selected = await host.dragSelectFirstLine(host.firstParagraph);
  expect(selected.trim().length).toBeGreaterThan(10);
  await expect(tooltip.toolbar).toBeVisible();
  await evidence.capture("selection-toolbar", tooltip.toolbar);
  await tooltip.highlight.tap();

  // Visible: the selected words are painted as a highlight.
  await expect(host.highlights.first()).toBeVisible();
  await expect
    .poll(async () => words((await host.highlights.allTextContents()).join("")))
    .toBe(words(selected));

  // Persisted: one highlight on this page whose quote is the selection.
  await expect
    .poll(async () =>
      (
        await extensionDb.query<{ quote: string }>(PAGE_HIGHLIGHTS_SQL, params)
      ).map((row) => row.quote),
    )
    .toEqual([selected]);

  // After a reload the highlight is anchored to the same words again.
  await extension.openWebsite(browser, pageUrl);
  await expect(host.highlights.first()).toBeVisible();
  await expect
    .poll(async () => words((await host.highlights.allTextContents()).join("")))
    .toBe(words(selected));
});

test("a person highlights a selected passage with the Alt+H shortcut", async ({
  browser,
  screen,
  extension,
  signedInExtension,
  extensionDb,
}) => {
  const pageUrl =
    "https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/101";
  const params = [signedInExtension.id, pageUrl];
  expect(await extensionDb.query(PAGE_HIGHLIGHTS_SQL, params)).toHaveLength(0);

  await extension.openWebsite(browser, pageUrl);
  const host = new ExtensionHostPageObject(browser);
  const selected = await host.dragSelectFirstLine(host.firstParagraph);
  expect(selected.trim().length).toBeGreaterThan(10);
  await browser.keyboard.press("Alt+h");

  await expect(host.highlights.first()).toBeVisible();
  await expect
    .poll(async () => words((await host.highlights.allTextContents()).join("")))
    .toBe(words(selected));
  await expect
    .poll(async () =>
      (
        await extensionDb.query<{ quote: string }>(PAGE_HIGHLIGHTS_SQL, params)
      ).map((row) => row.quote),
    )
    .toEqual([selected]);
});

test("two passages highlighted right after each other on a new page are both kept", async ({
  browser,
  extension,
  signedInExtension,
  extensionDb,
}) => {
  const pageUrl =
    "https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/300";
  const params = [signedInExtension.id, pageUrl];
  expect(await extensionDb.query(PAGE_HIGHLIGHTS_SQL, params)).toHaveLength(0);

  await extension.openWebsite(browser, pageUrl);
  const host = new ExtensionHostPageObject(browser);
  const tooltip = new ExtensionHighlightTooltipPageObject(
    extension.inPage(browser),
  );
  const quotes: string[] = [];
  for (const index of [0, 1]) {
    const selected = await host.dragSelectFirstLine(host.paragraph(index), 300);
    expect(selected.trim().length).toBeGreaterThan(10);
    await tooltip.highlight.tap();
    await expect(tooltip.toolbar).toBeHidden();
    quotes.push(selected);
  }

  const normalizeWhitespace = (text: string) => text.replace(/\s+/g, " ");
  await expect
    .poll(
      async () =>
        (
          await extensionDb.query<{ quote: string }>(
            PAGE_HIGHLIGHTS_SQL,
            params,
          )
        )
          .map((row) => normalizeWhitespace(row.quote))
          .sort(),
      { timeout: 15_000 },
    )
    .toEqual(quotes.map(normalizeWhitespace).sort());
  // After a reload both passages are highlighted again.
  await extension.openWebsite(browser, pageUrl);
  await expect
    .poll(async () => words((await host.highlights.allTextContents()).join("")))
    .toBe(words(quotes.join("")));
});

test("a passage selected while a highlight with a picture is saved stays selected", async ({
  browser,
  extension,
  signedInExtension,
  extensionDb,
}) => {
  const pageUrl =
    "https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Overview";
  await extension.openWebsite(browser, pageUrl);
  const host = new ExtensionHostPageObject(browser);
  const tooltip = new ExtensionHighlightTooltipPageObject(
    extension.inPage(browser),
  );
  const params = [signedInExtension.id, pageUrl];
  expect(await extensionDb.query(PAGE_HIGHLIGHTS_SQL, params)).toHaveLength(0);

  await host.dragSelectAroundFirstPicture();
  await expect(tooltip.toolbar).toBeVisible();
  // The article has its picture; from now on only the save asks for it.
  const pictures = await holdMdnPictures(browser);
  await tooltip.highlight.tap();
  await expect.poll(() => pictures.handled()).toBe(1);

  const newer = await host.dragSelectFirstLine(host.paragraph(4), 300);
  expect(newer.trim().length).toBeGreaterThan(10);
  await expect(tooltip.toolbar).toBeVisible();
  pictures.release();

  // The first highlight is stored, and the newer selection is still there.
  await expect
    .poll(
      async () => (await extensionDb.query(PAGE_HIGHLIGHTS_SQL, params)).length,
      { timeout: 15_000 },
    )
    .toBe(1);
  expect(await host.selectedText()).toBe(newer);
  await expect(tooltip.toolbar).toBeVisible();

  // So the person can highlight it too.
  await tooltip.highlight.tap();
  await expect(tooltip.toolbar).toBeHidden();
  await expect
    .poll(
      async () =>
        (
          await extensionDb.query<{ quote: string }>(
            PAGE_HIGHLIGHTS_SQL,
            params,
          )
        ).map((row) => words(row.quote)),
      { timeout: 15_000 },
    )
    .toContain(words(newer));
  await extension.openWebsite(browser, pageUrl);
  await expect
    .poll(async () => words((await host.highlights.allTextContents()).join("")))
    .toContain(words(newer));
});
