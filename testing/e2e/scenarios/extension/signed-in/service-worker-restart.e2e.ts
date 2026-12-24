import { expect } from "e2e";
import { test } from "../../../extension/fixtures.ts";
import { ExtensionRibbonPageObject } from "../../../page-objects/extension-ribbon-page-object.ts";
import { ExtensionSidebarPageObject } from "../../../page-objects/extension-sidebar-page-object.ts";

const SAVED_PAGES_SQL = `
    select ce.id, ce.metadata->>'title' as title
    from user_content_entities uce
    join content_entities ce on ce.id = uce.content_id
    where uce.user_id = $1 and ce.metadata->>'url' = $2
      and coalesce(ce.metadata->>'unsaved', 'false') <> 'true'`;

test("Memex still saves the page, signed in, after Chrome stopped the extension service worker", async ({
  browser,
  extension,
  signedInExtension,
  extensionDb,
}) => {
  const pageUrl =
    "https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/207";
  const params = [signedInExtension.id, pageUrl];
  expect(await extensionDb.query(SAVED_PAGES_SQL, params)).toHaveLength(0);

  await extension.openWebsite(browser, pageUrl);
  const liveTitle = await browser.title();
  // Chrome stops an idle MV3 worker; the page stays open meanwhile.
  await extension.stopServiceWorker();

  const ribbon = new ExtensionRibbonPageObject(
    extension.inPage(browser),
    browser,
  );
  await ribbon.open();
  await ribbon.savePage.tap();

  await expect(ribbon.saved).toBeVisible();
  // Persisted for the same account: the session survived the restart.
  await expect
    .poll(async () =>
      (await extensionDb.query<{ title: string }>(SAVED_PAGES_SQL, params)).map(
        (row) => row.title,
      ),
    )
    .toEqual([liveTitle]);
});

test("the toolbar button opens the sidebar after Chrome stopped the extension service worker", async ({
  browser,
  extension,
  signedInExtension,
}) => {
  expect(signedInExtension.id).toBeTruthy();
  await extension.openWebsite(
    browser,
    "https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/208",
  );
  await extension.stopServiceWorker();

  await extension.clickToolbarButton(browser);

  const sidebar = new ExtensionSidebarPageObject(extension.inPage(browser));
  await expect(sidebar.actions).toBeVisible();
});
