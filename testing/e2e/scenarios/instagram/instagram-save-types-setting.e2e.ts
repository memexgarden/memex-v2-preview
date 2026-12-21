import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { readUserSettings, signIn, test } from '../../fixtures.ts'
import { SettingsPageObject } from '../../page-objects/settings-page-object.ts'

const SECTION = 'Instagram Integration'

describe('Instagram save types', () => {
    test('stops saving Instagram posts on Save and keeps the other types, also after a reload', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        await signIn(app, browser, account)
        const settings = new SettingsPageObject(app, screen)
        await settings.goto()
        await settings.openPage('Integrations')
        // Default: every Instagram interaction saves.
        for (const type of ['Like', 'Repost', 'Share', 'Save']) {
            await expect(
                settings.switchIn(SECTION, `Toggle ${type}`),
            ).toBeChecked()
        }

        await settings.switchIn(SECTION, 'Toggle Save').click()

        await expect(
            settings.switchIn(SECTION, 'Toggle Save'),
        ).not.toBeChecked()
        await expect
            .poll(async () =>
                [
                    ...((await readUserSettings(account)).instagramIntegration
                        ?.enabledSaveTypes ?? []),
                ].sort(),
            )
            .toEqual(['like', 'repost', 'share'])
        await browser.reload()
        await settings.openFromAccountMenu()
        await settings.openPage('Integrations')
        await expect(
            settings.switchIn(SECTION, 'Toggle Save'),
        ).not.toBeChecked()
        await expect(settings.switchIn(SECTION, 'Toggle Like')).toBeChecked()

        // Turning it back on restores the type.
        await settings.switchIn(SECTION, 'Toggle Save').click()
        await expect(settings.switchIn(SECTION, 'Toggle Save')).toBeChecked()
        await expect
            .poll(async () =>
                [
                    ...((await readUserSettings(account)).instagramIntegration
                        ?.enabledSaveTypes ?? []),
                ].sort(),
            )
            .toEqual(['like', 'repost', 'save', 'share'])
    })
})
