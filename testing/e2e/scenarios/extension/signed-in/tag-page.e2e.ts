import { randomUUID } from "node:crypto";
import { expect } from "e2e";
import { test } from "../../../extension/fixtures.ts";
import { ExtensionAutoTaggingPageObject } from "../../../page-objects/extension-auto-tagging-page-object.ts";
import { ExtensionRibbonPageObject } from "../../../page-objects/extension-ribbon-page-object.ts";
import { ExtensionSidebarPageObject } from "../../../page-objects/extension-sidebar-page-object.ts";
import { ExtensionTagPickerPageObject } from "../../../page-objects/extension-tag-picker-page-object.ts";

// Tags by name on a page in the account's library.
const PAGE_TAGS_SQL = `
    select tag.id, tag.name
    from user_content_entity_tags link
    join user_tags tag on tag.id = link.tag_id
    join content_entities page on page.id = link.content_entity_id
    where link.user_id = $1 and page.metadata->>'url' = $2 and tag.name = $3`;

const TAGS_BY_NAME_SQL = `
    select id from user_tags where user_id = $1 and name = $2`;

test("a person tags a page with a new tag, then tags another page with it using Alt+T", async ({
  browser,
  extension,
  signedInExtension,
  extensionDb,
}) => {
  // Real public articles; the tag name is what the person types.
  const firstPage = "https://en.wikipedia.org/wiki/Vannevar_Bush";
  const secondPage = "https://en.wikipedia.org/wiki/World_Wide_Web";
  const tagName = `hypertext-history-${randomUUID().slice(0, 6)}`;
  const userId = signedInExtension.id;
  expect(
    await extensionDb.query(TAGS_BY_NAME_SQL, [userId, tagName]),
  ).toHaveLength(0);

  // Page 1: Add Tags, type a new name, create it.
  await extension.openWebsite(browser, firstPage);
  const ribbon = new ExtensionRibbonPageObject(
    extension.inPage(browser),
    browser,
  );
  const picker = new ExtensionTagPickerPageObject(extension.inPage(browser));
  // An unsaved page shows the corner trigger only once the pointer comes near.
  await ribbon.reveal();
  await ribbon.open();
  await ribbon.addTags.tap();
  await expect(picker.searchField).toBeVisible();
  await picker.createTag(tagName);

  // Visible: the new tag is selected for the page.
  await expect(picker.selectedTag(tagName)).toBeVisible();
  // Persisted: one tag with that name, linked to page 1.
  await expect
    .poll(
      async () =>
        (await extensionDb.query(PAGE_TAGS_SQL, [userId, firstPage, tagName]))
          .length,
    )
    .toBe(1);
  expect(
    await extensionDb.query(TAGS_BY_NAME_SQL, [userId, tagName]),
  ).toHaveLength(1);
  await picker.close();

  // Reloaded, the page still carries the tag.
  await extension.openWebsite(browser, firstPage);
  await browser.keyboard.press("Alt+t");
  await expect(picker.searchField).toBeVisible();
  await picker.searchField.fill(tagName);
  await expect(picker.selectedTag(tagName)).toBeVisible();
  await picker.close();

  // Page 2: Alt+T, pick the existing tag (no new tag is created).
  await extension.openWebsite(browser, secondPage);
  await browser.keyboard.press("Alt+t");
  await expect(picker.searchField).toBeVisible();
  await picker.pickTag(tagName);
  await expect
    .poll(
      async () =>
        (await extensionDb.query(PAGE_TAGS_SQL, [userId, secondPage, tagName]))
          .length,
    )
    .toBe(1);
  expect(
    await extensionDb.query(TAGS_BY_NAME_SQL, [userId, tagName]),
  ).toHaveLength(1);
  // Tagging an unsaved page also saves it; until that write ends, leaving
  // the page asks the person to stay. The open ribbon shows when it has ended.
  await expect(ribbon.saved).toBeVisible();
  // Visible: reopened, the picker shows the tag on page 2 as selected.
  await extension.openWebsite(browser, secondPage);
  await browser.keyboard.press("Alt+t");
  await picker.searchField.fill(tagName);
  await expect(picker.selectedTag(tagName)).toBeVisible();
  await picker.close();
});

test("a person tags a page from the sidebar in a phone-width window and opens a rule for the tag", async ({
  browser,
  extension,
  signedInExtension,
  extensionDb,
  evidence,
}) => {
  const pageUrl = "https://en.wikipedia.org/wiki/Memex";
  const tagName = `hypertext-history-${randomUUID().slice(0, 6)}`;
  await extension.openWebsite(browser, pageUrl);
  await browser.setViewport({ width: 390, height: 844 });
  const inPage = extension.inPage(browser);
  const sidebar = new ExtensionSidebarPageObject(inPage);
  const picker = new ExtensionTagPickerPageObject(inPage);
  await browser.keyboard.press("Alt+n");
  await sidebar.tagPage.tap();

  // The extension's styles reach only what is inside its own page part.
  await expect(picker.searchField).toBeVisible();
  await evidence.capture("tag-page-sheet", undefined, { layout: true });
  await picker.createTag(tagName);

  await expect(picker.selectedTag(tagName)).toBeVisible();
  await expect
    .poll(
      async () =>
        (
          await extensionDb.query(PAGE_TAGS_SQL, [
            signedInExtension.id,
            pageUrl,
            tagName,
          ])
        ).length,
      // The page itself is saved first.
      { timeout: 20_000 },
    )
    .toBe(1);

  await picker.chooseAction(tagName, "Add Rule");
  const rules = new ExtensionAutoTaggingPageObject(inPage);
  await expect(rules.addRuleHeading).toBeVisible();
  await expect(rules.ruleTag(tagName)).toBeVisible();
  await evidence.capture("add-rule", undefined, { layout: true });
});
