import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { signIn, test } from '../../fixtures.ts'
import { AppShellPageObject } from '../../page-objects/app-shell-page-object.ts'
import {
    SettingsPageObject,
    type SettingsPageName,
} from '../../page-objects/settings-page-object.ts'

/** Each category and a section that only its page shows. */
const PAGES: [SettingsPageName, string][] = [
    ['Appearance', 'Highlight colors'],
    ['Keyboard shortcuts', 'Keyboard shortcut bindings'],
    ['In-page UI', 'Blocklist'],
    ['AI Models', 'Master prompt'],
    ['MCP server', 'MCP server'],
    ['Integrations', 'X Integration'],
    ['Account', 'My Account'],
    ['Billing', 'What credits buy'],
    ['Search & activity', 'Search speed'],
]

describe('settings navigation', () => {
    test('opens from the account menu and shows each category page', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const { account } = await accounts.seeded('empty')
        await signIn(app, browser, account)
        const settings = new SettingsPageObject(app, screen)
        const appShell = new AppShellPageObject(app, screen)

        await settings.goto()

        // The first page is Appearance; General has no settings and is not listed.
        await expect(settings.currentPage).toHaveText('Appearance')
        await expect(settings.category('General')).toBeHidden()
        // Beta Features shows only to feature-flag admins.
        await expect(settings.category('Beta Features')).toBeHidden()
        for (const [page, section] of PAGES) {
            await settings.openPage(page)
            await expect(settings.currentPage).toHaveText(page)
            await expect(settings.section(section)).toBeVisible()
        }
        await settings.close()
        await expect(settings.dialog).toBeHidden()
        await expect(appShell.accountMenuButton).toBeVisible()
    })

    test('finds a setting by search and opens its page', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const { account } = await accounts.seeded('empty')
        await signIn(app, browser, account)
        const settings = new SettingsPageObject(app, screen)
        await settings.goto()

        await settings.search('Delete acc')
        await settings.searchResult('Delete account Account').click()

        await expect(settings.currentPage).toHaveText('Account')
        // The search jumps to the setting: its section takes the focus.
        await expect(settings.accountSection).toBeFocused()
        await expect(settings.deleteAccountButton).toBeVisible()
    })

    test('says so when no setting matches the search', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const { account } = await accounts.seeded('empty')
        await signIn(app, browser, account)
        const settings = new SettingsPageObject(app, screen)
        await settings.goto()

        await settings.search('Teleport')

        await expect(settings.noSearchResults).toBeVisible()
        // Clearing the search brings the categories back.
        await settings.search('')
        await expect(settings.noSearchResults).toBeHidden()
        await settings.openPage('Billing')
        await expect(settings.currentPage).toHaveText('Billing')
    })

    test('works on a phone-sized screen', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const { account } = await accounts.seeded('empty')
        await signIn(app, browser, account)
        await browser.setViewport({ width: 390, height: 844 })
        const settings = new SettingsPageObject(app, screen)
        const appShell = new AppShellPageObject(app, screen)
        await appShell.goto()
        await settings.openFromPhoneAccountSheet()

        // Phones show the categories as one row and no breadcrumb.
        await expect(settings.section('Highlight colors')).toBeVisible()
        await settings.openPage('Search & activity')

        await expect(settings.section('Search speed')).toBeVisible()
        await expect(settings.section('Highlight colors')).toBeHidden()
        await settings.close()
        await expect(settings.dialog).toBeHidden()
        await expect(appShell.addContentButton.first()).toBeVisible()
    })
})
