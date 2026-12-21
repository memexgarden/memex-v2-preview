import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { readUserSettings, signIn, test } from '../../fixtures.ts'
import { SettingsPageObject } from '../../page-objects/settings-page-object.ts'

describe('keyboard shortcut settings', () => {
    test('turns one shortcut off and keeps it off after a reload', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        await signIn(app, browser, account)
        const settings = new SettingsPageObject(app, screen)
        await settings.goto()
        await settings.openPage('Keyboard shortcuts')
        const addTag = settings.switchNamed('Toggle Add tag')
        await expect(addTag).toBeChecked()

        await addTag.click()

        await expect(addTag).not.toBeChecked()
        await expect
            .poll(async () => (await readUserSettings(account)).addTag?.enabled)
            .toBe(false)
        // The other shortcuts stay on.
        await expect(settings.switchNamed('Toggle Save page')).toBeChecked()
        await browser.reload()
        await settings.openFromAccountMenu()
        await settings.openPage('Keyboard shortcuts')
        await expect(settings.switchNamed('Toggle Add tag')).not.toBeChecked()
    })

    test('binds a shortcut to new keys', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        await signIn(app, browser, account)
        const settings = new SettingsPageObject(app, screen)
        await settings.goto()
        await settings.openPage('Keyboard shortcuts')
        const binding = settings.buttonNamed('Add tag shortcut')
        await expect(binding).toHaveText('⌥ + T')

        await binding.click()
        await binding.press('Alt+y')

        await expect(settings.buttonNamed('Add tag shortcut')).toHaveText(
            '⌥ + Y',
        )
        await expect
            .poll(
                async () => (await readUserSettings(account)).addTag?.shortcut,
            )
            .toEqual(['alt', 'y'])
        await browser.reload()
        await settings.openFromAccountMenu()
        await settings.openPage('Keyboard shortcuts')
        await expect(settings.buttonNamed('Add tag shortcut')).toHaveText(
            '⌥ + Y',
        )
    })

    test('turns all shortcut bindings off with the main switch', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        await signIn(app, browser, account)
        const settings = new SettingsPageObject(app, screen)
        await settings.goto()
        await settings.openPage('Keyboard shortcuts')
        const all = settings.switchNamed('Enable keyboard shortcut bindings')

        await all.click()

        await expect(all).not.toBeChecked()
        await expect
            .poll(
                async () =>
                    (await readUserSettings(account)).shortcutsBinding?.enabled,
            )
            .toBe(false)
        await browser.reload()
        await settings.openFromAccountMenu()
        await settings.openPage('Keyboard shortcuts')
        await expect(
            settings.switchNamed('Enable keyboard shortcut bindings'),
        ).not.toBeChecked()
    })
})
