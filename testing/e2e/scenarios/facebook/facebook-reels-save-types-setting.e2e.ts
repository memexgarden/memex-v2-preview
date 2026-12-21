import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { readUserSettings, signIn, test } from '../../fixtures.ts'
import { SettingsPageObject } from '../../page-objects/settings-page-object.ts'

describe('Facebook Reels save types', () => {
    test('stops saving reels on Like and keeps Bookmark, also after a reload', async ({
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
        const like = settings.switchNamed('Toggle Facebook Reels Like')
        const bookmark = settings.switchNamed('Toggle Facebook Reels Bookmark')
        await expect(like).toBeChecked()
        await expect(bookmark).toBeChecked()

        await like.click()

        await expect(like).not.toBeChecked()
        await expect
            .poll(
                async () =>
                    (await readUserSettings(account)).facebookReelsIntegration
                        ?.enabledSaveTypes,
            )
            .toEqual(['bookmark'])
        await browser.reload()
        await settings.openFromAccountMenu()
        await settings.openPage('Integrations')
        await expect(
            settings.switchNamed('Toggle Facebook Reels Like'),
        ).not.toBeChecked()
        await expect(
            settings.switchNamed('Toggle Facebook Reels Bookmark'),
        ).toBeChecked()
    })
})
