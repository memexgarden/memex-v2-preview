import { expect } from 'e2e'
import { test } from '../../../extension/fixtures.ts'
import { ExtensionSidebarPageObject } from '../../../page-objects/extension-sidebar-page-object.ts'

// A real public page. Its title is read from the live page, never written here.
const PAGE_URL =
    'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/418'

const SAVED_PAGES_SQL = `
    select ce.id, ce.metadata->>'title' as title, uce.created_at
    from user_content_entities uce
    join content_entities ce on ce.id = uce.content_id
    where uce.user_id = $1 and ce.metadata->>'url' = $2`

test('a person saves the page they are reading from the extension sidebar', async ({
    app,
    browser,
    screen,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    const before = await extensionDb.query<{ id: string }>(SAVED_PAGES_SQL, [
        signedInExtension.id,
        PAGE_URL,
    ])
    expect(before).toHaveLength(0)

    await extension.openWebsite(browser, PAGE_URL)
    const liveTitle = await browser.title()
    await browser.keyboard.press('Alt+n')
    const sidebar = new ExtensionSidebarPageObject(extension.inPage(browser))
    await sidebar.savePage.tap()

    // Visible in the extension: the sidebar now offers to delete the saved page.
    await expect(sidebar.deleteSavedPage).toBeVisible()
    await expect(sidebar.savePage).toBeHidden()

    // Persisted: this action saved the page, with the live page's title.
    await expect
        .poll(async () =>
            (
                await extensionDb.query<{ title: string | null }>(
                    SAVED_PAGES_SQL,
                    [signedInExtension.id, PAGE_URL],
                )
            ).map((row) => row.title),
        )
        .toEqual([liveTitle])

    // Visible in the web app: the dashboard lists the saved page.
    await app.open('/dashboard')
    await expect(screen.getByText(liveTitle)).toBeVisible({ timeout: 20_000 })
})
