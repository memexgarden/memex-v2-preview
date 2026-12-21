import { expect } from 'e2e'
import { test } from '../../../extension/fixtures.ts'
import { ExtensionRibbonPageObject } from '../../../page-objects/extension-ribbon-page-object.ts'
import { ExtensionSidebarPageObject } from '../../../page-objects/extension-sidebar-page-object.ts'

// The page in the account's library (not only touched by a highlight).
const SAVED_PAGES_SQL = `
    select ce.id, ce.metadata->>'title' as title
    from user_content_entities uce
    join content_entities ce on ce.id = uce.content_id
    where uce.user_id = $1 and ce.metadata->>'url' = $2
      and coalesce(ce.metadata->>'unsaved', 'false') <> 'true'`

const STATUS_PAGES =
    'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status'

// The in-page UI follows content changes only while its sidebar is open
// (content-script-logic.ts shouldSubscribeToContentChanges), so tab A has
// its sidebar open, as a person reading the page's notes would.
test('a page saved in one tab shows as saved in the open sidebar of another tab of the same page, without a reload', async ({
    browser,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    const pageUrl = `${STATUS_PAGES}/414`
    const params = [signedInExtension.id, pageUrl]
    expect(await extensionDb.query(SAVED_PAGES_SQL, params)).toHaveLength(0)

    // Tab A: the page, not saved, with the sidebar open.
    await extension.openWebsite(browser, pageUrl)
    const sidebar = new ExtensionSidebarPageObject(extension.inPage(browser))
    await browser.keyboard.press('Alt+n')
    await expect(sidebar.savePage).toBeVisible()
    const [tabA] = browser.tabs()

    // Tab B: the same page; the person saves it there.
    await browser.newTab()
    await extension.openWebsite(browser, pageUrl)
    const ribbon = new ExtensionRibbonPageObject(
        extension.inPage(browser),
        browser,
    )
    await ribbon.open()
    await ribbon.savePage.tap()
    await expect(ribbon.saved).toBeVisible()
    await expect
        .poll(
            async () =>
                (await extensionDb.query(SAVED_PAGES_SQL, params)).length,
        )
        .toBe(1)

    // Back in tab A, without a reload, the sidebar shows the page as saved.
    await tabA!.activate()
    await expect(sidebar.saved).toBeVisible({ timeout: 15_000 })
    await expect(sidebar.savePage).toBeHidden()
})
