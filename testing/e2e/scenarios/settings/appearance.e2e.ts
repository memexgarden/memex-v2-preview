import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { readUserSettings, signIn, test } from '../../fixtures.ts'
import { SettingsPageObject } from '../../page-objects/settings-page-object.ts'

// The read of the signed-in user's stored settings.
const SETTINGS_READ = /memex_get_current_user_settings/

describe('appearance settings', () => {
    test('hides scrollbars and keeps the choice after a reload', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        await signIn(app, browser, account)
        const settings = new SettingsPageObject(app, screen)
        await settings.goto()
        const hideScrollbars = settings.switchNamed('Hide scrollbars')
        await expect(hideScrollbars).not.toBeChecked()

        await hideScrollbars.click()

        await expect(hideScrollbars).toBeChecked()
        await expect
            .poll(
                async () =>
                    (await readUserSettings(account)).hideScrollbars?.enabled,
            )
            .toBe(true)
        await browser.reload()
        await settings.openFromAccountMenu()
        await expect(settings.switchNamed('Hide scrollbars')).toBeChecked()
    })

    test('makes another highlight color the default', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        await signIn(app, browser, account)
        const settings = new SettingsPageObject(app, screen)
        await settings.goto()
        const colors = 'Highlight colors'
        // Yellow is the default, so it has no "Set default" button.
        await expect(settings.buttonNamed('Set default', colors)).toHaveCount(3)

        await settings.buttonNamed('Set default', colors).first().click()

        await expect
            .poll(async () => {
                const stored = (await readUserSettings(account)).highlightColors
                return stored?.colors?.[String(stored?.defaultColor)]?.label
            })
            .toBe('Green')
        await browser.reload()
        await settings.openFromAccountMenu()
        // Green lost its button and Yellow got one.
        await expect(settings.buttonNamed('Set default', colors)).toHaveCount(3)
        await expect(settings.section(colors)).toContainText(
            /Green\s*#A7FBB2\s*Default/i,
        )
    })

    test('changes a highlight color value', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        await signIn(app, browser, account)
        const settings = new SettingsPageObject(app, screen)
        await settings.goto()

        await settings.fieldNamed('Blue').fill('#3366cc')
        await settings.fieldNamed('Blue').press('Tab')

        await expect(settings.section('Highlight colors')).toContainText(
            /#3366CC/i,
        )
        await expect
            .poll(async () => {
                const colors =
                    (await readUserSettings(account)).highlightColors?.colors ??
                    {}
                // oxlint-disable-next-line typescript/no-explicit-any
                return Object.values<any>(colors).find(
                    (color) => color.label === 'Blue',
                )?.value
            })
            .toMatch(/^#3366cc$/i)
        await browser.reload()
        await settings.openFromAccountMenu()
        await expect(settings.fieldNamed('Blue')).toHaveValue('#3366cc')
    })

    test('keeps a highlight color changed while the settings are still loading', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        await signIn(app, browser, account)
        const settings = new SettingsPageObject(app, screen)
        // The settings read is held until the color has been changed.
        let releaseRead: () => void = () => {}
        const readReleased = new Promise<void>((resolve) => {
            releaseRead = resolve
        })
        let heldReads = 0
        await browser.route(SETTINGS_READ, async (route) => {
            heldReads++
            await readReleased
            await route.continue()
        })
        await settings.goto()
        await expect.poll(() => heldReads).toBeGreaterThan(0)

        await settings.fieldNamed('Blue').fill('#3366cc')
        // The read finishes before the field loses focus.
        const readFinished = browser.waitForResponse(SETTINGS_READ)
        releaseRead()
        await readFinished
        await settings.fieldNamed('Blue').press('Tab')

        await expect(settings.section('Highlight colors')).toContainText(
            /#3366CC/i,
        )
        await expect
            .poll(async () => {
                const colors =
                    (await readUserSettings(account)).highlightColors?.colors ??
                    {}
                // oxlint-disable-next-line typescript/no-explicit-any
                return Object.values<any>(colors).find(
                    (color) => color.label === 'Blue',
                )?.value
            })
            .toMatch(/^#3366cc$/i)
        await browser.unroute(SETTINGS_READ)
        await browser.reload()
        await settings.openFromAccountMenu()
        await expect(settings.fieldNamed('Blue')).toHaveValue('#3366cc')
    })

    test('saves a result date format, and falls back to the default for an empty one', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        await signIn(app, browser, account)
        const settings = new SettingsPageObject(app, screen)
        await settings.goto()
        const recent = settings.fieldNamed('Date format under 1 year ago')
        await expect(recent).toHaveValue('mmm dd')

        await recent.fill('dd mmm')
        await settings.buttonNamed('Save').first().click()

        await expect
            .poll(
                async () =>
                    (await readUserSettings(account)).searchResultDateFormat
                        ?.shortDatePattern,
            )
            .toBe('dd mmm')
        await browser.reload()
        await settings.openFromAccountMenu()
        await expect(
            settings.fieldNamed('Date format under 1 year ago'),
        ).toHaveValue('dd mmm')

        await settings.fieldNamed('Date format under 1 year ago').fill('')
        await settings.buttonNamed('Save').first().click()

        await expect(
            settings.fieldNamed('Date format under 1 year ago'),
        ).toHaveValue('mmm dd')
    })
})
