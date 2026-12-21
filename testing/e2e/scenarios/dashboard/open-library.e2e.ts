import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { savePages, signIn, test } from '../../fixtures.ts'
import { AppShellPageObject } from '../../page-objects/app-shell-page-object.ts'
import { LibraryPageObject } from '../../page-objects/library-page-object.ts'
import { SignInPageObject } from '../../page-objects/sign-in-page-object.ts'

// Real public, non-political pages. Expected titles come from the live page,
// as the save returned them, never from this file.
const PAGES = [
    'https://en.wikipedia.org/wiki/Photosynthesis',
    'https://en.wikipedia.org/wiki/Tardigrade',
    'https://developer.mozilla.org/en-US/docs/Web/HTTP/Status/418',
]

describe('open the library', () => {
    test('lists saved pages newest first, and keeps them after a reload', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const { account, pages: saved } = await accounts.seeded('library')
        const titles = saved.map((page) => page.title!)
        await signIn(app, browser, account)
        const library = new LibraryPageObject(app, screen)

        await library.goto()

        const newestFirst = titles.toReversed()
        await expect(library.cards).toHaveText(
            newestFirst.map((title) => new RegExp(escape(title))),
        )
        await expect(library.endOfResults).toBeVisible()
        await browser.reload()
        await expect(library.cards).toHaveText(
            newestFirst.map((title) => new RegExp(escape(title))),
        )
    })

    test('sends a visitor without a session to sign-in', async ({
        app,
        screen,
    }) => {
        const library = new LibraryPageObject(app, screen)
        const signInPage = new SignInPageObject(app, screen)
        const appShell = new AppShellPageObject(app, screen)

        await library.goto()

        await expect(signInPage.heading).toBeVisible()
        await expect(appShell.accountMenuButton).toBeHidden()
        await expect(library.cards).toHaveCount(0)
    })
})

describe('an empty library', () => {
    test('shows how to start, and the start panel opens the Add content dialog', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const { account } = await accounts.seeded('empty')
        await signIn(app, browser, account)
        const library = new LibraryPageObject(app, screen)

        await library.goto()

        await expect(library.emptyLibraryHeading).toBeVisible()
        await expect(library.emptyLibraryHint).toBeVisible()
        await expect(library.cards).toHaveCount(0)
        await library.emptyLibraryAddContentButton.click()
        await expect(library.addContentDialog).toBeVisible()
    })

    test('stops showing the start panel once something is saved', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        await signIn(app, browser, account)
        const library = new LibraryPageObject(app, screen)
        await library.goto()
        await expect(library.emptyLibraryHeading).toBeVisible()

        const [page] = await savePages(account, [PAGES[1]!])
        await browser.reload()

        await expect(library.card(page!.title!)).toBeVisible()
        await expect(library.emptyLibraryHeading).toBeHidden()
    })
})

function escape(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
