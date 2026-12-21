import { expect } from 'e2e'
import { test } from '../../../extension/fixtures.ts'
import { ExtensionRibbonPageObject } from '../../../page-objects/extension-ribbon-page-object.ts'

const SAVED_PAGES_SQL = `
    select ce.id
    from user_content_entities uce
    join content_entities ce on ce.id = uce.content_id
    where uce.user_id = $1 and ce.metadata->>'url' = $2
      and coalesce(ce.metadata->>'unsaved', 'false') <> 'true'`

test('a person deletes a saved page from the Memex actions after confirming, and cancelling keeps it', async ({
    browser,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    const pageUrl =
        'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/208'
    const params = [signedInExtension.id, pageUrl]

    // Prerequisite: the page is in the library (saved through the ribbon).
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

    // Reloaded page, saved state: "Saved" asks before deleting; Cancel keeps it.
    await extension.openWebsite(browser, pageUrl)
    await ribbon.open()
    await ribbon.saved.tap()
    await expect(ribbon.deletePageDialog).toBeVisible()
    await ribbon.cancelDeletePage.tap()
    await expect(ribbon.deletePageDialog).toBeHidden()
    expect(await extensionDb.query(SAVED_PAGES_SQL, params)).toHaveLength(1)

    // Confirmed: the page leaves the library.
    await ribbon.open()
    await ribbon.saved.tap()
    await expect(ribbon.deletePageDialog).toBeVisible()
    await ribbon.confirmDeletePage.tap()
    await expect(ribbon.deletePageDialog).toBeHidden()
    await expect
        .poll(
            async () =>
                (await extensionDb.query(SAVED_PAGES_SQL, params)).length,
        )
        .toBe(0)

    // Reloaded, the page can be saved again.
    await extension.openWebsite(browser, pageUrl)
    await ribbon.open()
    await expect(ribbon.savePage).toBeVisible()
})
