import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { readUserSettings, signIn, test } from '../../fixtures.ts'
import { SettingsPageObject } from '../../page-objects/settings-page-object.ts'

const SECTION = 'X Integration'

// Turning the whole X integration off is covered in
// scenarios/settings/ai-and-mcp.e2e.ts; this covers the per-type choice.
describe('X save types', () => {
    test('stops saving posts on Retweet, keeps Like and Bookmark, and restores it', async ({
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
        const retweet = settings.switchIn(SECTION, 'Toggle Retweet')
        await expect(retweet).toBeChecked()

        await retweet.click()

        await expect(retweet).not.toBeChecked()
        await expect
            .poll(async () =>
                [
                    ...((await readUserSettings(account)).xIntegration
                        ?.enabledSaveTypes ?? []),
                ].sort(),
            )
            .toEqual(['bookmark', 'like'])
        await browser.reload()
        await settings.openFromAccountMenu()
        await settings.openPage('Integrations')
        await expect(
            settings.switchIn(SECTION, 'Toggle Retweet'),
        ).not.toBeChecked()
        await expect(settings.switchIn(SECTION, 'Toggle Like')).toBeChecked()
        await expect(
            settings.switchIn(SECTION, 'Toggle Bookmark'),
        ).toBeChecked()

        await settings.switchIn(SECTION, 'Toggle Retweet').click()

        await expect(settings.switchIn(SECTION, 'Toggle Retweet')).toBeChecked()
        await expect
            .poll(async () =>
                [
                    ...((await readUserSettings(account)).xIntegration
                        ?.enabledSaveTypes ?? []),
                ].sort(),
            )
            .toEqual(['bookmark', 'like', 'retweet'])
    })
})
