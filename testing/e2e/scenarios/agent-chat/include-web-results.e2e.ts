import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import {
    providerApiKey,
    readAiRuns,
    readUserSettings,
    serviceRows,
    signIn,
    test,
    type TestAccount,
} from '../../fixtures.ts'
import { AskChatPageObject } from '../../page-objects/ask-chat-page-object.ts'
import { SettingsAiPageObject } from '../../page-objects/settings-ai-page-object.ts'

// The request that starts a chat run on the provider runtime.
const START_RUN_REQUEST = '**/api/provider/executions'

// Memex's default chat model, as the live OpenRouter catalog names it.
const DEFAULT_MODEL = 'DeepSeek V4 Flash 0423'

// Live provider (OpenRouter, Memex's default chat model). The answer's
// wording is never asserted.
const QUESTION = 'Reply with one short sentence about the colour of the sky.'

async function storedIncludeWebResults(
    account: TestAccount,
): Promise<boolean | undefined> {
    return (await readUserSettings(account)).aiChat?.includeWebResults
}

describe('include web results in chat replies', () => {
    test('turns web results off and on, and keeps the choice after a reload', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        await signIn(app, browser, account)
        const ask = new AskChatPageObject(app, screen, browser)
        await ask.goto()
        // On by default.
        await expect(ask.includeWebResultsButton).toHaveAttribute(
            'aria-pressed',
            'true',
        )
        await ask.includeWebResultsButton.hover()
        await expect(ask.includeWebResultsTooltip('on')).toBeVisible()
        expect(await storedIncludeWebResults(account)).not.toBe(false)

        await ask.includeWebResultsButton.click()

        await expect(ask.includeWebResultsButton).toHaveAttribute(
            'aria-pressed',
            'false',
        )
        // The tooltip closes on the click; pointing at the globe again shows it.
        await ask.messageField.hover()
        await ask.includeWebResultsButton.hover()
        await expect(ask.includeWebResultsTooltip('off')).toBeVisible()
        await expect.poll(() => storedIncludeWebResults(account)).toBe(false)
        await browser.reload()
        await expect(ask.includeWebResultsButton).toHaveAttribute(
            'aria-pressed',
            'false',
        )

        await ask.includeWebResultsButton.click()

        await expect(ask.includeWebResultsButton).toHaveAttribute(
            'aria-pressed',
            'true',
        )
        await expect.poll(() => storedIncludeWebResults(account)).toBe(true)
        await browser.reload()
        await expect(ask.includeWebResultsButton).toHaveAttribute(
            'aria-pressed',
            'true',
        )
    })

    test(
        'sends a message with web results off to the provider runtime',
        { timeout: 300_000 },
        async ({ app, browser, screen, accounts }) => {
            const account = await accounts.create()
            await signIn(app, browser, account)
            const settings = new SettingsAiPageObject(app, screen)
            const ask = new AskChatPageObject(app, screen, browser)
            // Prerequisite, not under test here: the user's AI account.
            await settings.goto()
            await expect(settings.noLinkedAccountsMessage).toBeVisible()
            await settings.connectApiKey(
                'OpenRouter',
                providerApiKey('openrouter'),
            )
            await expect(settings.addProviderDialog).toBeHidden()
            await ask.goto()
            await expect(ask.messageField).toBeVisible()
            await expect(ask.saveAnywherePrompt).toBeHidden()
            // Right after connecting OpenRouter, Ask runs the default model
            // without the picker being opened.
            await expect(ask.modelButton(DEFAULT_MODEL)).toBeVisible()
            await ask.includeWebResultsButton.click()
            await expect
                .poll(() => storedIncludeWebResults(account))
                .toBe(false)
            // Observes the outgoing request without changing it.
            const startRunBodies: string[] = []
            await browser.route(START_RUN_REQUEST, async (route) => {
                if (route.request.method === 'POST') {
                    startRunBodies.push(route.request.postData ?? '')
                }
                await route.continue()
            })

            await ask.ask(QUESTION)

            await ask.waitForFinishedAnswers(1)
            expect(startRunBodies).toHaveLength(1)
            const request = JSON.parse(startRunBodies[0]!) as {
                metadata?: { webSearch?: unknown }
            }
            expect(request.metadata?.webSearch).toBe(false)
            // The run the request started stores the same choice.
            const runs = await readAiRuns(account)
            expect(runs).toHaveLength(1)
            const [stored] = await serviceRows<{
                input: { metadata?: { webSearch?: unknown } } | null
            }>('ai_runtime_executions', {
                id: `eq.${runs[0]!.id}`,
                select: 'input',
            })
            expect(stored?.input?.metadata?.webSearch).toBe(false)
            await browser.unroute(START_RUN_REQUEST)
        },
    )
})
