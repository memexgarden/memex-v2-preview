import { expect } from "e2e";
import { test } from "../../../extension/fixtures.ts";
import { ExtensionRibbonPageObject } from "../../../page-objects/extension-ribbon-page-object.ts";

const STORED_ORDER_SQL = `
    select settings->'sidebarTrigger'->'actionRibbonOrder' as "order"
    from user_profiles where id = $1`;

test("an order of the Memex actions that could not be saved is reported and undone, and the same drag is kept once back online", async ({
  browser,
  extension,
  signedInExtension,
  extensionDb,
}) => {
  const pageUrl =
    "https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/507";
  const storedOrder = async () => {
    const [row] = await extensionDb.query(STORED_ORDER_SQL, [
      signedInExtension.id,
    ]);
    return row?.order;
  };
  await extension.openWebsite(browser, pageUrl);
  const ribbon = new ExtensionRibbonPageObject(
    extension.inPage(browser),
    browser,
  );
  await ribbon.open();
  expect(await ribbon.isBefore(ribbon.search, ribbon.addTags)).toBe(true);
  const before = await storedOrder();

  // The connection to the Memex server drops (prerequisite).
  const network = await extension.cutBackgroundNetwork();
  try {
    await ribbon.dragBefore(ribbon.addTags, ribbon.search);

    await expect(ribbon.orderSaveError).toBeVisible();
    await expect
      .poll(() => ribbon.isBefore(ribbon.search, ribbon.addTags))
      .toBe(true);
    expect(await storedOrder()).toEqual(before);
  } finally {
    await network.restore();
  }

  // Back online: the same drag is saved, and stays after a reload.
  await extension.openWebsite(browser, pageUrl);
  await ribbon.open();
  await ribbon.dragBefore(ribbon.addTags, ribbon.search);
  await expect
    .poll(async () => {
      const order = (await storedOrder()) as string[] | null;
      return order?.filter((id) => id === "search" || id === "addTags");
    })
    .toEqual(["addTags", "search"]);
  await extension.openWebsite(browser, pageUrl);
  await ribbon.open();
  expect(await ribbon.isBefore(ribbon.addTags, ribbon.search)).toBe(true);
  await expect(ribbon.orderSaveError).toBeHidden();

  // The scenarios after this one share the account: put the order back.
  await ribbon.dragBefore(ribbon.search, ribbon.addTags);
  await expect
    .poll(async () => {
      const order = (await storedOrder()) as string[] | null;
      return order?.filter((id) => id === "search" || id === "addTags");
    })
    .toEqual(["search", "addTags"]);
});
