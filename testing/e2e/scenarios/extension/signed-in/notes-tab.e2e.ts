import { expect } from "e2e";
import {
  enableViewSharing,
  sharePeerNote,
  waitForViewSharingProfile,
} from "../../../extension/page-status-fixtures.ts";
import { measure } from "../../../evidence-image.ts";
import { test } from "../../../extension/fixtures.ts";
import { ExtensionHighlightTooltipPageObject } from "../../../page-objects/extension-highlight-tooltip-page-object.ts";
import { ExtensionHostPageObject } from "../../../page-objects/extension-host-page-object.ts";
import { ExtensionRibbonPageObject } from "../../../page-objects/extension-ribbon-page-object.ts";
import { ExtensionSidebarPageObject } from "../../../page-objects/extension-sidebar-page-object.ts";
import { InPageUiSettingsPageObject } from "../../../page-objects/in-page-ui-settings-page-object.ts";

const PAGE_HIGHLIGHTS_SQL = `
    select annotation.id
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

test("the notes tab lists every highlight of the page after a reload, with the count on the Notes action", async ({
  browser,
  screen,
  extension,
  signedInExtension,
  extensionDb,
  evidence,
}) => {
  const pageUrl =
    "https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/226";
  const params = [signedInExtension.id, pageUrl];
  expect(await extensionDb.query(PAGE_HIGHLIGHTS_SQL, params)).toHaveLength(0);

  // Prerequisite: two highlights on the page, made through the toolbar.
  await extension.openWebsite(browser, pageUrl);
  const host = new ExtensionHostPageObject(browser);
  const tooltip = new ExtensionHighlightTooltipPageObject(
    extension.inPage(browser),
  );
  const quotes: string[] = [];
  for (const index of [0, 1]) {
    const selected = await host.dragSelectFirstLine(host.paragraph(index), 300);
    expect(selected.trim().length).toBeGreaterThan(10);
    if (index === 0) {
      await evidence.capture("highlight-toolbar", tooltip.toolbar);
    }
    await tooltip.highlight.tap();
    await expect(tooltip.toolbar).toBeHidden();
    quotes.push(selected.trim());
    // Each highlight is stored before the next one (see the race case in
    // highlight-text.e2e.ts for highlights made right after each other).
    await expect
      .poll(
        async () =>
          (await extensionDb.query(PAGE_HIGHLIGHTS_SQL, params)).length,
      )
      .toBe(index + 1);
  }

  // The person comes back to the page and opens its notes.
  const ribbon = new ExtensionRibbonPageObject(
    extension.inPage(browser),
    browser,
  );
  const reads = await extension.observePageReads();
  try {
    await browser.goto(pageUrl);
    await ribbon.reveal();
    await expect(ribbon.trigger).toHaveAttribute(
      "aria-description",
      "Notes (2)",
    );
    await expect(ribbon.trigger).toHaveText("2");
    await evidence.capture("ribbon-notes-count", ribbon.trigger);
    await expect
      .poll(async () =>
        (await host.highlights.allTextContents()).join("").replace(/\s+/g, ""),
      )
      .toBe(quotes.join("").replace(/\s+/g, ""));
    await host.rememberHighlights();
    await screen
      .getByRole("link", { name: "Examples", exact: true })
      .first()
      .tap();
    await browser.waitForURL(pageUrl + "#examples");
    await browser.back();
    await browser.waitForURL(pageUrl);
    await ribbon.reveal();
    await expect(ribbon.trigger).toHaveText("2");
    expect(await host.highlightsStillAttached()).toBe(true);
    expect(reads.counts).toEqual({ status: 1, personal: 1, shared: 0 });
  } finally {
    reads.close();
  }
  await ribbon.open();
  await expect(ribbon.notesWithCount(2)).toBeVisible();
  await evidence.capture("ribbon-open", ribbon.notesWithCount(2));
  await ribbon.notesWithCount(2).tap();

  const sidebar = new ExtensionSidebarPageObject(extension.inPage(browser));
  await expect(sidebar.showNotes).toHaveAttribute("aria-pressed", "true");
  for (const quote of quotes) {
    // A note card shows the start of its quote (inline markup kept as text).
    await expect(sidebar.note(quote.slice(0, 12))).toBeVisible();
  }
  // The panel with its cards is the state: the whole viewport, with the
  // first card's spacing and borders in the manifest.
  await evidence.capture("sidebar-notes", sidebar.showNotes, {
    layout: true,
    measure: {
      notesTitle: sidebar.notesTitle,
      noteEditor: sidebar.noteEditor,
      firstNote: sidebar.note(quotes[0]!.slice(0, 12)),
    },
  });

  // The title starts where the text of the note composer below it starts.
  const title = await sidebar.notesTitle.boundingBox();
  const editor = await sidebar.noteEditor.boundingBox();
  if (!title || !editor) throw new Error("The Notes header has no box");
  const measured = await measure(browser, { title, editor });
  const [titleText, editorText] = [measured.title!, measured.editor!].map(
    ({ box, padding }) => box.x + Number.parseFloat(padding.split(" ")[3]!),
  );
  expect(Math.abs(titleText! - editorText!)).toBeLessThanOrEqual(1);
});

test("the same personal count stays in place when a shared note is revealed only after opting in", async ({
  browser,
  extension,
  signedInExtension,
  extensionDb,
}) => {
  const url =
    "https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/412";
  const params = [signedInExtension.id, url];
  expect(await extensionDb.query(PAGE_HIGHLIGHTS_SQL, params)).toHaveLength(0);
  await extension.openWebsite(browser, url);
  const host = new ExtensionHostPageObject(browser);
  const tooltip = new ExtensionHighlightTooltipPageObject(
    extension.inPage(browser),
  );
  const ribbon = new ExtensionRibbonPageObject(
    extension.inPage(browser),
    browser,
  );
  const selected = await host.dragSelectFirstLine(host.firstParagraph);
  expect(selected.trim().length).toBeGreaterThan(10);
  await tooltip.highlight.tap();
  await expect(host.highlights.first()).toBeVisible();
  await expect
    .poll(
      async () => (await extensionDb.query(PAGE_HIGHLIGHTS_SQL, params)).length,
    )
    .toBe(1);
  const peerNoteId = await sharePeerNote(
    extension.namespace,
    signedInExtension,
    url,
    selected,
  );
  const before = await extension.observePageReads();
  try {
    await extension.openWebsite(browser, url);
    await ribbon.reveal();
    await expect(ribbon.personalNotes(1)).toBeVisible();
    await expect(ribbon.personalNotes(1)).toHaveText("1");
    await expect(host.highlights.first()).toBeVisible();
    await expect(ribbon.sharedNotes(1)).toBeHidden();
    expect(before.counts).toEqual({ status: 1, personal: 1, shared: 0 });
  } finally {
    before.close();
  }
  const refreshSettings = async (enabled: boolean) => {
    await extension.stopServiceWorker();
    await browser.keyboard.press("Alt+n");
    const inPage = extension.inPage(browser);
    await new ExtensionSidebarPageObject(inPage).settings.tap();
    await expect(new InPageUiSettingsPageObject(inPage).dialog).toBeVisible();
    await waitForViewSharingProfile(extension, signedInExtension, enabled);
  };
  const restore = await enableViewSharing(
    extension.namespace,
    signedInExtension,
  );
  try {
    await refreshSettings(true);
    const after = await extension.observePageReads();
    try {
      await browser.goto(url);
      await ribbon.reveal();
      await expect(ribbon.personalNotes(1)).toHaveText("1");
      await expect(host.highlights.first()).toBeVisible();
      await expect(ribbon.sharedNotes(1)).toBeVisible();
      await expect(ribbon.sharedNotes(1)).toHaveText("1");
      await expect(ribbon.personalNotes(1)).toBeVisible();
      await expect(ribbon.personalNotes(1)).toHaveText("1");
      expect(after.counts).toEqual({ status: 1, personal: 1, shared: 1 });
    } finally {
      after.close();
    }
    expect(
      await extensionDb.query(
        "select id from content_entities where id = $1 and user_id <> $2",
        [peerNoteId, signedInExtension.id],
      ),
    ).toHaveLength(1);
  } finally {
    await restore();
    await refreshSettings(false);
  }
});
