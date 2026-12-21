import { expect } from 'e2e'
import { test } from '../../../extension/fixtures.ts'
import { ExtensionRibbonPageObject } from '../../../page-objects/extension-ribbon-page-object.ts'

const SAVED_PAGES_SQL = `
    select ce.id, ce.metadata->>'title' as title
    from user_content_entities uce
    join content_entities ce on ce.id = uce.content_id
    where uce.user_id = $1 and ce.metadata->>'url' = $2
      and coalesce(ce.metadata->>'unsaved', 'false') <> 'true'`

test('a person saves the page with the Alt+S shortcut', async ({
    browser,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    const pageUrl = 'https://en.wikipedia.org/wiki/As_We_May_Think'
    const params = [signedInExtension.id, pageUrl]
    expect(await extensionDb.query(SAVED_PAGES_SQL, params)).toHaveLength(0)

    await extension.openWebsite(browser, pageUrl)
    const liveTitle = await browser.title()
    await browser.keyboard.press('Alt+s')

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
    const ribbon = new ExtensionRibbonPageObject(
        extension.inPage(browser),
        browser,
    )
    await ribbon.open()
    await expect(ribbon.saved).toBeVisible()
})

test('Alt+S typed into a text field of the page does not save the page', async ({
    browser,
    screen,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    const pageUrl = 'https://en.wikipedia.org/wiki/Hypertext'
    const params = [signedInExtension.id, pageUrl]
    expect(await extensionDb.query(SAVED_PAGES_SQL, params)).toHaveLength(0)

    await extension.openWebsite(browser, pageUrl)
    // The page's own search field has the focus while the person types.
    const search = screen.getByRole('searchbox', 'Search Wikipedia')
    await search.tap()
    await browser.keyboard.press('Alt+s')

    const ribbon = new ExtensionRibbonPageObject(
        extension.inPage(browser),
        browser,
    )
    await browser.keyboard.press('Escape')
    await ribbon.open()
    await expect(ribbon.savePage).toBeVisible()
    expect(await extensionDb.query(SAVED_PAGES_SQL, params)).toHaveLength(0)
})
