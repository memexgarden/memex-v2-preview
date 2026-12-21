import { expect } from 'e2e'
import { test } from '../../../extension/fixtures.ts'
import { ExtensionRibbonPageObject } from '../../../page-objects/extension-ribbon-page-object.ts'

const SAVED_PAGES_SQL = `
    select ce.id
    from user_content_entities uce
    join content_entities ce on ce.id = uce.content_id
    where uce.user_id = $1 and ce.metadata->>'url' = $2
      and coalesce(ce.metadata->>'unsaved', 'false') <> 'true'`

test('a save made while the connection is down is kept and lands once the extension is back online', async ({
    browser,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    const pageUrl =
        'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/308'
    const params = [signedInExtension.id, pageUrl]
    expect(await extensionDb.query(SAVED_PAGES_SQL, params)).toHaveLength(0)

    await extension.openWebsite(browser, pageUrl)
    const ribbon = new ExtensionRibbonPageObject(
        extension.inPage(browser),
        browser,
    )
    // The connection to the Memex server drops (prerequisite).
    const network = await extension.cutBackgroundNetwork()
    try {
        await ribbon.open()
        await ribbon.savePage.tap()
        // Visible: the person is told the save did not reach Memex and will retry.
        await expect(ribbon.saveError).toBeVisible()
        await expect(ribbon.saveError).toContainText(/retry/i)
        await expect(ribbon.saveError).not.toContainText(/failed to fetch/i)
        await expect(ribbon.savePage).toBeVisible()
        expect(await extensionDb.query(SAVED_PAGES_SQL, params)).toHaveLength(0)
    } finally {
        await network.restore()
    }

    // Back online: the extension starts again (as after Chrome stopped the
    // idle worker) and replays the kept save, exactly once.
    await extension.stopServiceWorker()
    await extension.openWebsite(browser, pageUrl)
    await expect
        .poll(
            async () =>
                (await extensionDb.query(SAVED_PAGES_SQL, params)).length,
            {
                timeout: 30_000,
            },
        )
        .toBe(1)
    // Reloaded, the page is shown as saved.
    await extension.openWebsite(browser, pageUrl)
    await ribbon.open()
    await expect(ribbon.saved).toBeVisible()
})
