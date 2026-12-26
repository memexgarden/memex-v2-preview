import { expect } from "e2e";
import { test } from "../../../extension/fixtures.ts";
import { ExtensionRibbonPageObject } from "../../../page-objects/extension-ribbon-page-object.ts";
import { ExtensionSidebarPageObject } from "../../../page-objects/extension-sidebar-page-object.ts";

const DEFAULT_COLOR_SQL = `
    select coalesce(settings->'highlightColors'->>'defaultColor', '1')::int as color
    from user_profiles where id = $1`;

test("a default highlight color that could not be saved is reported, and the same choice is kept once back online", async ({
  browser,
  extension,
  signedInExtension,
  extensionDb,
}) => {
  const pageUrl =
    "https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/422";
  const storedColor = async () => {
    const [row] = await extensionDb.query<{ color: number }>(
      DEFAULT_COLOR_SQL,
      [signedInExtension.id],
    );
    return row?.color;
  };
  const inPage = extension.inPage(browser);
  const ribbon = new ExtensionRibbonPageObject(inPage, browser);
  const saveError = new ExtensionSidebarPageObject(inPage).notificationNamed(
    "Could not save the default highlight color.",
  );
  const openColors = async () => {
    await extension.openWebsite(browser, pageUrl);
    await ribbon.toggleAutoHighlighterByShortcut();
    await ribbon.openAutoHighlighterControls();
    await ribbon.autoHighlighterColors.tap();
  };
  expect(await storedColor()).toBe(1);
  await openColors();
  await expect(ribbon.autoHighlighterColor("Yellow")).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  // The connection to the Memex server drops (prerequisite).
  const network = await extension.cutBackgroundNetwork();
  try {
    await ribbon.autoHighlighterColor("Green").tap();

    await expect(saveError).toBeVisible();
    expect(await storedColor()).toBe(1);
  } finally {
    await network.restore();
  }

  // Back online: the same choice is saved, and stays after a reload.
  await openColors();
  await ribbon.autoHighlighterColor("Green").tap();
  await expect.poll(storedColor).toBe(2);
  await openColors();
  await expect(ribbon.autoHighlighterColor("Green")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(saveError).toBeHidden();

  // The scenarios after this one share the account: put the color back.
  await ribbon.autoHighlighterColor("Yellow").tap();
  await expect.poll(storedColor).toBe(1);
});
