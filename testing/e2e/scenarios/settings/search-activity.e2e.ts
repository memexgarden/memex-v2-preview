import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { savePage, serviceRows, signIn, test } from '../../fixtures.ts'
import { LibraryPageObject } from '../../page-objects/library-page-object.ts'
import { SettingsPageObject } from '../../page-objects/settings-page-object.ts'

// A real public page; its title contains "tardigrade" (the library
// scenarios search the live page by this word).
const TARDIGRADE = 'https://en.wikipedia.org/wiki/Tardigrade'
const QUERY = 'tardigrade'
const RECENT_SEARCHES = 'Recent searches'

describe('Search & activity settings', () => {
    test('lists a search the user just ran under recent searches', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        const page = await savePage(account, TARDIGRADE)
        await signIn(app, browser, account)
        const library = new LibraryPageObject(app, screen)
        const settings = new SettingsPageObject(app, screen)
        await library.goto()

        await library.searchUntilShown(QUERY, page.title!)

        await expect(library.card(page.title!)).toBeVisible()
        // The search was recorded for this account.
        await expect
            .poll(
                async () =>
                    (
                        await serviceRows('search_performance_events', {
                            user_id: `eq.${account.id}`,
                            select: 'id',
                        })
                    ).length,
                { timeout: 30_000 },
            )
            .toBeGreaterThan(0)
        await settings.openFromAccountMenu()
        await settings.openPage('Search & activity')
        await expect(settings.section(RECENT_SEARCHES)).toContainText(QUERY)
        await browser.reload()
        await settings.openFromAccountMenu()
        await settings.openPage('Search & activity')
        await expect(settings.section(RECENT_SEARCHES)).toContainText(QUERY)
    })

    test('a new account sees that it has no searches yet', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        await signIn(app, browser, account)
        const settings = new SettingsPageObject(app, screen)
        await settings.goto()

        await settings.openPage('Search & activity')

        await expect(settings.section(RECENT_SEARCHES)).toContainText(
            'No searches yet. Your text and AI searches show here after you search Memex.',
        )
    })
})
