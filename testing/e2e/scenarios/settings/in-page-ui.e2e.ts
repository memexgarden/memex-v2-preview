import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { readUserSettings, signIn, test } from '../../fixtures.ts'
import { SettingsPageObject } from '../../page-objects/settings-page-object.ts'

const BLOCKLIST = 'Blocklist'

describe('in-page UI settings', () => {
    test('blocks sites for the sidebar, edits and removes an entry', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        await signIn(app, browser, account)
        const settings = new SettingsPageObject(app, screen)
        await settings.goto()
        await settings.openPage('In-page UI')
        const sidebarEntries = settings.fieldNamed('Add Sidebar entries')

        // Several entries at once, separated by commas.
        await sidebarEntries.fill('wikipedia.org, example.com')
        await settings.buttonNamed('Add', BLOCKLIST).first().click()

        await expect(settings.section(BLOCKLIST)).toContainText('wikipedia.org')
        await expect(settings.section(BLOCKLIST)).toContainText('example.com')
        await expect(sidebarEntries).toHaveValue('')
        await expect
            .poll(
                async () =>
                    (await readUserSettings(account)).sidebarTrigger?.blocklist,
            )
            .toEqual(['wikipedia.org', 'example.com'])

        await settings.buttonNamed('Edit entry', BLOCKLIST).first().click()
        await settings.fieldNamed('Edit Sidebar entry').fill('en.wikipedia.org')
        await settings.fieldNamed('Edit Sidebar entry').press('Enter')
        await expect(settings.section(BLOCKLIST)).toContainText(
            'en.wikipedia.org',
        )
        await settings.buttonNamed('Delete entry', BLOCKLIST).last().click()

        await expect(settings.section(BLOCKLIST)).not.toContainText(
            'example.com',
        )
        await expect
            .poll(
                async () =>
                    (await readUserSettings(account)).sidebarTrigger?.blocklist,
            )
            .toEqual(['en.wikipedia.org'])
        await browser.reload()
        await settings.openFromAccountMenu()
        await settings.openPage('In-page UI')
        await expect(settings.section(BLOCKLIST)).toContainText(
            'en.wikipedia.org',
        )
        await expect(settings.section(BLOCKLIST)).not.toContainText(
            'example.com',
        )
    })

    test('ignores an empty blocklist entry', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        await signIn(app, browser, account)
        const settings = new SettingsPageObject(app, screen)
        await settings.goto()
        await settings.openPage('In-page UI')

        await settings.fieldNamed('Add Sidebar entries').fill(' , ')
        await settings.buttonNamed('Add', BLOCKLIST).first().click()

        await expect(settings.section(BLOCKLIST)).toContainText(
            'No blocked entries.',
        )
        expect(
            (await readUserSettings(account)).sidebarTrigger?.blocklist ?? [],
        ).toEqual([])
    })

    test('changes the sidebar width within its limits', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        await signIn(app, browser, account)
        const settings = new SettingsPageObject(app, screen)
        await settings.goto()
        await settings.openPage('In-page UI')
        const width = settings.numberFieldNamed('Sidebar width')
        await expect(width).toHaveValue('400')

        await width.fill('520')
        await width.press('Tab')

        await expect
            .poll(
                async () =>
                    (await readUserSettings(account)).sidebarMode?.sidebarWidth,
            )
            .toBe(520)
        await browser.reload()
        await settings.openFromAccountMenu()
        await settings.openPage('In-page UI')
        await expect(settings.numberFieldNamed('Sidebar width')).toHaveValue(
            '520',
        )
    })

    test('hides the sidebar trigger', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        await signIn(app, browser, account)
        const settings = new SettingsPageObject(app, screen)
        await settings.goto()
        await settings.openPage('In-page UI')
        const trigger = settings.switchNamed('Toggle sidebar')

        await trigger.click()

        await expect(trigger).not.toBeChecked()
        await expect
            .poll(
                async () =>
                    (await readUserSettings(account)).sidebarTrigger?.enabled,
            )
            .toBe(false)
        await browser.reload()
        await settings.openFromAccountMenu()
        await settings.openPage('In-page UI')
        await expect(settings.switchNamed('Toggle sidebar')).not.toBeChecked()
    })
})
