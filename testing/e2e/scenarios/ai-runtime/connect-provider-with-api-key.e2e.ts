import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import {
    providerApiKey,
    serviceRows,
    signIn,
    test,
    type TestAccount,
} from '../../fixtures.ts'
import { AskChatPageObject } from '../../page-objects/ask-chat-page-object.ts'
import { SettingsAiPageObject } from '../../page-objects/settings-ai-page-object.ts'

// Live provider: the key is a real OpenRouter key (see providerApiKey), and
// the wrong key is refused by OpenRouter itself, not by Memex.
const PROVIDER = 'OpenRouter'
// OpenRouter's key endpoint refuses this well-formed key that nobody owns.
const UNKNOWN_KEY = `sk-or-v1-${'0'.repeat(64)}`
// The user-facing message when OpenRouter refuses a key.
const REFUSED_KEY =
    'OpenRouter rejected this API key. Check the key and try again.'
const EMPTY_KEY = 'Enter an API key first.'

interface ConnectionRow {
    id: string
    provider: string
    auth_mode: string
    status: string
    credential_hint: string | null
    credential_ciphertext: string | null
}

function connections(account: TestAccount): Promise<ConnectionRow[]> {
    return serviceRows<ConnectionRow>('ai_runtime_connections', {
        user_id: `eq.${account.id}`,
        select: 'id,provider,auth_mode,status,credential_hint,credential_ciphertext',
    })
}

describe('connect an AI provider with an API key', () => {
    test('connects a real OpenRouter key from Settings, and Ask can use it', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        await signIn(app, browser, account)
        const settings = new SettingsAiPageObject(app, screen)
        const ask = new AskChatPageObject(app, screen, browser)
        const apiKey = providerApiKey('openrouter')
        await settings.goto()
        await expect(settings.noLinkedAccountsMessage).toBeVisible()
        expect(await connections(account)).toEqual([])

        await settings.connectApiKey(PROVIDER, apiKey)

        await expect(settings.addProviderDialog).toBeHidden()
        await expect(settings.connectionError).toBeHidden()
        // Persisted: one connected OpenRouter API-key connection, stored
        // encrypted, with only the key's last four characters as its hint.
        const rows = await connections(account)
        expect(rows).toHaveLength(1)
        expect(rows[0]).toMatchObject({
            provider: 'openrouter',
            auth_mode: 'api_key',
            status: 'connected',
            credential_hint: apiKey.slice(-4),
        })
        expect(rows[0]!.credential_ciphertext ?? '').not.toContain(apiKey)
        // Ask now offers the provider's models instead of none.
        await ask.goto()
        await expect(ask.messageField).toBeVisible()
        await expect(ask.modelSelectorButton).toBeVisible()
        await expect(ask.modelsUnavailableButton).toBeHidden()
        await browser.reload()
        await expect(ask.modelSelectorButton).toBeVisible()
        await expect(ask.modelsUnavailableButton).toBeHidden()
    })

    test('lists the connected OpenRouter account in Settings', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        await signIn(app, browser, account)
        const settings = new SettingsAiPageObject(app, screen)
        await settings.goto()
        await expect(settings.noLinkedAccountsMessage).toBeVisible()

        await settings.connectApiKey(PROVIDER, providerApiKey('openrouter'))

        await expect(settings.addProviderDialog).toBeHidden()
        expect(await connections(account)).toHaveLength(1)
        await browser.reload()
        await settings.goto()
        await expect(settings.linkedAccount(PROVIDER)).toBeVisible()
        await expect(settings.noLinkedAccountsMessage).toBeHidden()
    })

    test('refuses a key that OpenRouter rejects, and connects nothing', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        await signIn(app, browser, account)
        const settings = new SettingsAiPageObject(app, screen)
        await settings.goto()
        await expect(settings.noLinkedAccountsMessage).toBeVisible()

        await settings.connectApiKey(PROVIDER, UNKNOWN_KEY)

        await expect(settings.connectionError).toContainText(REFUSED_KEY)
        // The form stays open for another try.
        await expect(settings.apiKeyField(PROVIDER)).toBeVisible()
        await expect(settings.saveApiKeyButton).toBeEnabled()
        expect(await connections(account)).toEqual([])
        await settings.closeAddProviderDialog()
        await expect(settings.noLinkedAccountsMessage).toBeVisible()
    })

    test('asks for a key when the field is empty or only spaces', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        await signIn(app, browser, account)
        const settings = new SettingsAiPageObject(app, screen)
        await settings.goto()
        await expect(settings.noLinkedAccountsMessage).toBeVisible()
        await settings.openApiKeyForm(PROVIDER)

        await settings.saveApiKeyButton.click()

        await expect(settings.connectionError).toHaveText(EMPTY_KEY)
        // Spaces only are the same as no key.
        await settings.enterApiKey(PROVIDER, '   ')
        await expect(settings.connectionError).toBeHidden()
        await settings.saveApiKeyButton.click()
        await expect(settings.connectionError).toHaveText(EMPTY_KEY)
        expect(await connections(account)).toEqual([])
    })
})
