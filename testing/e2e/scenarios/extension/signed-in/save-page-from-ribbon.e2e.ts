import { expect } from 'e2e'
import { test } from '../../../extension/fixtures.ts'
import { ExtensionRibbonPageObject } from '../../../page-objects/extension-ribbon-page-object.ts'

// The page in the account's library (not only touched by a highlight).
const SAVED_PAGES_SQL = `
    select ce.id, ce.metadata->>'title' as title
    from user_content_entities uce
    join content_entities ce on ce.id = uce.content_id
    where uce.user_id = $1 and ce.metadata->>'url' = $2
      and coalesce(ce.metadata->>'unsaved', 'false') <> 'true'`

test('a person saves the page from the Memex actions and it stays saved after a reload', async ({
    browser,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    // Real public article; its title is read from the live page.
    const pageUrl = 'https://en.wikipedia.org/wiki/Memex'
    const params = [signedInExtension.id, pageUrl]
    expect(await extensionDb.query(SAVED_PAGES_SQL, params)).toHaveLength(0)

    await extension.openWebsite(browser, pageUrl)
    const liveTitle = await browser.title()
    const ribbon = new ExtensionRibbonPageObject(
        extension.inPage(browser),
        browser,
    )
    await ribbon.reveal()
    await expect(ribbon.trigger).toHaveAttribute(
        'aria-description',
        'Not saved',
    )
    await ribbon.open()
    await ribbon.savePage.tap()

    // Visible: the action now says the page is saved.
    await expect(ribbon.saved).toBeVisible()
    await expect(ribbon.savePage).toBeHidden()

    // Persisted: exactly this page, with the live title.
    await expect
        .poll(async () =>
            (
                await extensionDb.query<{ title: string }>(
                    SAVED_PAGES_SQL,
                    params,
                )
            ).map((row) => row.title),
        )
        .toEqual([liveTitle])

    // Reloaded, the page is still shown as saved, and no second copy exists.
    const reads = await extension.observePageReads()
    try {
        await extension.openWebsite(browser, pageUrl)
        await ribbon.reveal()
        await expect(ribbon.trigger).toHaveAttribute(
            'aria-description',
            'Saved',
        )
        expect(reads.counts).toEqual({ status: 1, personal: 0, shared: 0 })
    } finally {
        reads.close()
    }
    await ribbon.open()
    await expect(ribbon.saved).toBeVisible()
    expect(await extensionDb.query(SAVED_PAGES_SQL, params)).toHaveLength(1)
})
