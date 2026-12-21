import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { readUserSettings, signIn, test } from '../../fixtures.ts'
import { SettingsPageObject } from '../../page-objects/settings-page-object.ts'

describe('YouTube Shorts save types', () => {
    test('lists YouTube Shorts in Integrations, finds it via settings search, and persists toggles across a reload', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        await signIn(app, browser, account)
        const settings = new SettingsPageObject(app, screen)
        await settings.goto()

        await settings.search('YouTube Shorts')
        await expect(
            settings.searchResult('YouTube Shorts Integration Integrations'),
        ).toBeVisible()
        await settings
            .searchResult('YouTube Shorts Integration Integrations')
            .click()

        const like = settings.switchNamed('Toggle YouTube Shorts Like')
        const bookmark = settings.switchNamed('Toggle YouTube Shorts Bookmark')
        await expect(like).toBeChecked()
        await expect(bookmark).toBeChecked()

        await like.click()

        await expect(like).not.toBeChecked()
        await expect
            .poll(
                async () =>
                    (await readUserSettings(account)).youtubeShortsIntegration
                        ?.enabledSaveTypes,
            )
            .toEqual(['bookmark'])

        await browser.reload()
        await settings.openFromAccountMenu()
        await settings.openPage('Integrations')
        await expect(
            settings.switchNamed('Toggle YouTube Shorts Like'),
        ).not.toBeChecked()
        await expect(
            settings.switchNamed('Toggle YouTube Shorts Bookmark'),
        ).toBeChecked()
    })
})
