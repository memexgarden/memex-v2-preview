import { expect } from 'e2e'
import { test } from '../../../extension/fixtures.ts'
import { ExtensionRibbonPageObject } from '../../../page-objects/extension-ribbon-page-object.ts'
import { ExtensionTabImportPageObject } from '../../../page-objects/extension-tab-import-page-object.ts'

const SAVED_PAGES_SQL = `
    select ce.metadata->>'url' as url
    from user_content_entities uce
    join content_entities ce on ce.id = uce.content_id
    where uce.user_id = $1 and ce.metadata->>'url' = any($2)
      and coalesce(ce.metadata->>'unsaved', 'false') <> 'true'
    order by 1`

test('Shift+Save saves the open tabs of the window, except a tab the person took off the list', async ({
    browser,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    const base =
        'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status'
    const kept = `${base}/400`
    const removed = `${base}/401`
    const current = `${base}/402`
    const urls = [kept, removed, current]
    const params = [signedInExtension.id, urls]
    expect(await extensionDb.query(SAVED_PAGES_SQL, params)).toHaveLength(0)

    // Three tabs of real pages; the person reads the last one.
    await browser.goto(kept)
    const keptTitle = await browser.title()
    await browser.newTab()
    await browser.goto(removed)
    const removedTitle = await browser.title()
    await browser.newTab()
    await extension.openWebsite(browser, current)
    const currentTitle = await browser.title()

    const ribbon = new ExtensionRibbonPageObject(
        extension.inPage(browser),
        browser,
    )
    const tabImport = new ExtensionTabImportPageObject(
        extension.inPage(browser),
    )
    await ribbon.open()
    await ribbon.openSaveAllTabs()
    // Every open tab of the window is listed (the browser may hold other tabs).
    await expect(tabImport.heading).toBeVisible()
    for (const title of [keptTitle, removedTitle, currentTitle]) {
        await expect(tabImport.listedTab(title)).toBeVisible()
    }
    await tabImport.removeTab(removedTitle)
    await expect(tabImport.listedTab(removedTitle)).toBeHidden()
    await tabImport.importListed.tap()

    // Persisted: the two kept tabs, not the removed one.
    await expect
        .poll(
            async () =>
                (
                    await extensionDb.query<{ url: string }>(
                        SAVED_PAGES_SQL,
                        params,
                    )
                ).map((row) => row.url),
            { timeout: 30_000 },
        )
        .toEqual([kept, current].sort())
    // Visible: the page the person reads is shown as saved.
    await extension.openWebsite(browser, current)
    await ribbon.open()
    await expect(ribbon.saved).toBeVisible()
})
