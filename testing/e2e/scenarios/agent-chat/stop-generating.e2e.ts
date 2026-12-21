import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import {
    providerApiKey,
    readAiRuns,
    readChatMessages,
    signIn,
    test,
} from '../../fixtures.ts'
import { AskChatPageObject } from '../../page-objects/ask-chat-page-object.ts'
import { SettingsAiPageObject } from '../../page-objects/settings-ai-page-object.ts'

// Live provider. A long essay keeps the run busy long enough to stop it.
const LONG_QUESTION =
    'Write a 1500-word essay about the life cycle of tardigrades, with headings.'

describe('stop an answer while it is generated', () => {
    test(
        'stops the run, keeps the chat usable, and stores the run as stopped',
        { timeout: 300_000 },
        async ({ app, browser, screen, accounts }) => {
            const account = await accounts.create()
            await signIn(app, browser, account)
            const settings = new SettingsAiPageObject(app, screen)
            const ask = new AskChatPageObject(app, screen, browser)
            await settings.goto()
            // Settings has finished loading the (still empty) account list.
            await expect(settings.noLinkedAccountsMessage).toBeVisible()
            await settings.connectApiKey(
                'OpenRouter',
                providerApiKey('openrouter'),
            )
            await expect(settings.addProviderDialog).toBeHidden()
            await ask.goto()

            await ask.ask(LONG_QUESTION)
            await expect(ask.stopButton).toBeVisible()
            await ask.stopButton.click()

            await expect(ask.stopButton).toBeHidden({ timeout: 30_000 })
            await expect(ask.sentMessage(LONG_QUESTION)).toBeVisible()
            // The composer takes a new message again.
            await ask.typeMessage('Thanks')
            await expect(ask.sendButton).toBeEnabled()
            const threadId = await ask.openChatSessionId()
            expect(threadId).toBeTruthy()
            // Persisted: one run, ended as cancelled, not completed.
            await expect
                .poll(
                    async () =>
                        (await readAiRuns(account)).map((run) => run.status),
                    {
                        timeout: 30_000,
                    },
                )
                .toEqual(['cancelled'])
            const messages = (
                await readChatMessages(account, threadId!)
            ).filter((message) => ['user', 'assistant'].includes(message.role))
            expect(messages[0]).toMatchObject({
                role: 'user',
                text: LONG_QUESTION,
            })
            expect(
                messages.filter((message) => message.role === 'assistant')
                    .length,
            ).toBeLessThanOrEqual(1)
            // A reload shows the same chat and starts nothing new.
            await browser.reload()
            await expect(ask.sentMessage(LONG_QUESTION)).toBeVisible()
            await expect(ask.stopButton).toBeHidden()
            expect(await readAiRuns(account)).toHaveLength(1)
        },
    )
})
