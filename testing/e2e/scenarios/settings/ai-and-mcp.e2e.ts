import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { readUserSettings, signIn, test } from '../../fixtures.ts'
import { SettingsPageObject } from '../../page-objects/settings-page-object.ts'

describe('AI master prompt', () => {
    test('saves the master prompt and shows it after a reload', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        await signIn(app, browser, account)
        const settings = new SettingsPageObject(app, screen)
        await settings.goto()
        await settings.openPage('AI Models')
        const prompt = 'Answer in short sentences and name your sources.'

        await settings.fieldNamed('Master prompt').fill(prompt)
        await settings.buttonNamed('Save prompt').click()

        await expect
            .poll(
                async () =>
                    (await readUserSettings(account)).aiChat?.masterPrompt,
            )
            .toBe(prompt)
        await browser.reload()
        await settings.openFromAccountMenu()
        await settings.openPage('AI Models')
        await expect(settings.fieldNamed('Master prompt')).toHaveValue(prompt)
    })
})

describe('MCP server API key', () => {
    test('generates a key, keeps it after a reload, and replaces it on reset', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        await signIn(app, browser, account)
        const settings = new SettingsPageObject(app, screen)
        await settings.goto()
        await settings.openPage('MCP server')
        expect(
            (await readUserSettings(account)).mcpServer?.apiKey,
        ).toBeUndefined()

        await settings.buttonNamed('Generate Key').click()

        const keyField = settings.fieldNamed('MCP API key')
        await expect(settings.buttonNamed('Reset Key')).toBeVisible()
        await expect
            .poll(
                async () => (await readUserSettings(account)).mcpServer?.apiKey,
            )
            .toBeTruthy()
        const firstKey: string = (await readUserSettings(account)).mcpServer
            .apiKey
        await expect(keyField).toHaveValue(firstKey)
        // The page shows the details an agent needs next to the key.
        await expect(settings.fieldNamed('User ID')).toHaveValue(account.id)
        await expect(settings.fieldNamed('Header name')).toHaveValue(
            'x-api-key',
        )
        await browser.reload()
        await settings.openFromAccountMenu()
        await settings.openPage('MCP server')
        // A stored key shows masked after its first display.
        await expect(settings.fieldNamed('MCP API key')).toHaveValue(
            new RegExp(`^${firstKey.slice(0, 8)}[0-9a-f-]*\\*{6,}$`),
        )

        await settings.buttonNamed('Reset Key').click()

        await expect
            .poll(
                async () => (await readUserSettings(account)).mcpServer?.apiKey,
            )
            .not.toBe(firstKey)
        const secondKey: string = (await readUserSettings(account)).mcpServer
            .apiKey
        expect(secondKey).toBeTruthy()
        // A new key shows in full until the next visit.
        await expect(settings.fieldNamed('MCP API key')).toHaveValue(secondKey)
    })
})

describe('integration save types', () => {
    test('stops saving one interaction type and keeps the choice after a reload', async ({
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
        const tiktokBookmark = settings.switchNamed('Toggle TikTok Bookmark')
        await expect(tiktokBookmark).toBeChecked()

        await tiktokBookmark.click()

        await expect(tiktokBookmark).not.toBeChecked()
        await expect
            .poll(
                async () =>
                    (await readUserSettings(account)).tiktokIntegration
                        ?.enabledSaveTypes,
            )
            .toEqual(['like'])
        await browser.reload()
        await settings.openFromAccountMenu()
        await settings.openPage('Integrations')
        await expect(
            settings.switchNamed('Toggle TikTok Bookmark'),
        ).not.toBeChecked()
        await expect(settings.switchNamed('Toggle TikTok Like')).toBeChecked()
    })

    test('turns the X integration off', async ({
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

        await settings.switchNamed('Toggle X Integration').click()

        await expect(
            settings.switchNamed('Toggle X Integration'),
        ).not.toBeChecked()
        await expect
            .poll(
                async () =>
                    (await readUserSettings(account)).xIntegration?.enabled,
            )
            .toBe(false)
        await browser.reload()
        await settings.openFromAccountMenu()
        await settings.openPage('Integrations')
        await expect(
            settings.switchNamed('Toggle X Integration'),
        ).not.toBeChecked()
    })
})
