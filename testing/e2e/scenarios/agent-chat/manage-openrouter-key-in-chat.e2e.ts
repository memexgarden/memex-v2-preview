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

// Where the empty state's "Get a key here" link points, as the app shows it.
const OPENROUTER_KEYS_PAGE = 'https://openrouter.ai/settings/keys'

// A key in OpenRouter's format that OpenRouter does not know.
const UNKNOWN_OPENROUTER_KEY =
    'sk-or-v1-0000000000000000000000000000000000000000000000000000000000000000'

// The app function that validates and stores the key.
const KEY_SAVE_FUNCTION = '**/api/v1/functions/manage-openrouter-key'

function connectedOpenRouter(account: TestAccount) {
    return serviceRows<{ id: string; status: string }>(
        'ai_runtime_connections',
        {
            user_id: `eq.${account.id}`,
            provider: 'eq.openrouter',
            status: 'eq.connected',
            select: 'id,status',
        },
    )
}

function storedOpenRouterKeys(account: TestAccount) {
    return serviceRows<{ status: string }>('model_provider_credentials', {
        user_id: `eq.${account.id}`,
        provider: 'eq.openrouter',
        select: 'status',
    })
}

describe('add the OpenRouter key from the chat model picker', () => {
    test('saves a working key, lists OpenRouter models, and keeps them after a reload', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        await signIn(app, browser, account)
        const ask = new AskChatPageObject(app, screen, browser)
        await ask.goto()
        await ask.openModelPicker()
        await ask.openProviderTab('OpenRouter')
        await expect(ask.addOpenRouterKeyTitle).toBeVisible()
        await expect(ask.getOpenRouterKeyLink).toHaveAttribute(
            'href',
            OPENROUTER_KEYS_PAGE,
        )
        expect(await connectedOpenRouter(account)).toHaveLength(0)
        expect(await storedOpenRouterKeys(account)).toHaveLength(0)

        await ask.saveOpenRouterKeyInPicker(providerApiKey('openrouter'))

        await expect(ask.modelRows.first()).toBeVisible({ timeout: 30_000 })
        await expect(ask.addOpenRouterKeyTitle).toBeHidden()
        await expect
            .poll(async () =>
                (await storedOpenRouterKeys(account)).map((row) => row.status),
            )
            .toEqual(['valid'])
        await expect
            .poll(async () => (await connectedOpenRouter(account)).length)
            .toBe(1)
        await browser.reload()
        await ask.openModelPicker()
        await ask.openProviderTab('OpenRouter')
        await expect(ask.modelRows.first()).toBeVisible({ timeout: 30_000 })
        await expect(ask.addOpenRouterKeyTitle).toBeHidden()
    })

    test('refuses a key OpenRouter does not know, shows why, and stores nothing', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        await signIn(app, browser, account)
        const ask = new AskChatPageObject(app, screen, browser)
        await ask.goto()
        await ask.openModelPicker()
        await ask.openProviderTab('OpenRouter')
        await expect(ask.addOpenRouterKeyTitle).toBeVisible()

        const saveFinished = browser.waitForResponse(KEY_SAVE_FUNCTION)

        await ask.saveOpenRouterKeyInPicker(UNKNOWN_OPENROUTER_KEY)

        await saveFinished
        await expect(ask.saveOpenRouterKeyButton).toBeEnabled()
        await expect(ask.addOpenRouterKeyTitle).toBeVisible()
        expect(await storedOpenRouterKeys(account)).toHaveLength(0)
        expect(await connectedOpenRouter(account)).toHaveLength(0)
        // The app's text, observed in a run.
        await expect(ask.modelPickerAlerts.first()).toContainText(
            'OpenRouter rejected the provided key',
        )
    })
})
