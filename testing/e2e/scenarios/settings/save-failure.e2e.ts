import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { readUserSettings, signIn, test } from '../../fixtures.ts'
import { SettingsPageObject } from '../../page-objects/settings-page-object.ts'

// Every request from the app to its backend.
const BACKEND = /\/api\/v1\//
// The app's message when this switch's save fails.
const SAVE_FAILED = 'Couldn’t save the scrollbar setting.'

describe('a setting changed while the backend is unreachable', () => {
    test('shows the failure, keeps the stored value, and saves once back online', async ({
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
        // The connection to the backend drops.
        await browser.route(BACKEND, (route) => route.abort())

        await hideScrollbars.click()

        await expect(settings.alert).toHaveText(SAVE_FAILED)
        await expect(hideScrollbars).not.toBeChecked()

        // Back online: the same change saves.
        await browser.unroute(BACKEND)
        expect(
            (await readUserSettings(account)).hideScrollbars?.enabled ?? false,
        ).toBe(false)
        await hideScrollbars.click()

        await expect(hideScrollbars).toBeChecked()
        await expect(settings.alert).toBeHidden()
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
})
