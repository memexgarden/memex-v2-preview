import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { savePages, signIn, test } from '../../fixtures.ts'
import { LibraryPageObject } from '../../page-objects/library-page-object.ts'
import { ViewerPageObject } from '../../page-objects/viewer-page-object.ts'

// A real public page; its title comes from the live save.
const PAGE = 'https://en.wikipedia.org/wiki/Tardigrade'

describe('open a result', () => {
    // Without the browser extension, the dashboard opens a saved page in the
    // Memex reader (/read/<id>) instead of the original site, because only the
    // extension can show notes and highlights on the original page.
    test('opens the saved page in the reader in a new tab from its card, and the library stays open', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        const [page] = await savePages(account, [PAGE])
        await signIn(app, browser, account)
        const library = new LibraryPageObject(app, screen)
        await library.goto()
        await expect(library.card(page!.title!)).toBeVisible()

        const tab = await browser.waitForPopup(() =>
            library.openCard(page!.title!),
        )

        // The new tab is the reader, showing this saved page.
        expect(new URL(await tab.url()).pathname).toMatch(/^\/read\//)
        const viewer = new ViewerPageObject(app, screen, browser)
        await expect(viewer.title(page!.title!)).toBeVisible({
            timeout: 30_000,
        })
        await tab.close()
        await expect(browser).toHaveURL(/\/dashboard/)
        await expect(library.card(page!.title!)).toBeVisible()
    })
})
