import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import {
    providerApiKey,
    readAiRuns,
    readChatMessages,
    readChatThread,
    readChatThreads,
    savePage,
    signIn,
    test,
} from '../../fixtures.ts'
import { AskChatPageObject } from '../../page-objects/ask-chat-page-object.ts'
import { SettingsAiPageObject } from '../../page-objects/settings-ai-page-object.ts'

// Live provider (OpenRouter, Memex's default chat model). The answer's
// wording is never asserted; only its existence, order and run status.
const SAVED_PAGE_URL = 'https://en.wikipedia.org/wiki/Photosynthesis'
const QUESTION =
    'Which of my saved pages explains how plants turn light into chemical energy? Answer in one sentence.'

describe('ask my library in a new chat', () => {
    test(
        'answers in a new chat that is saved and reopens after a reload',
        {
            timeout: 300_000,
        },
        async ({ app, browser, screen, accounts }) => {
            const account = await accounts.create()
            // Prerequisite: a real saved page the question is about.
            await savePage(account, SAVED_PAGE_URL)
            await signIn(app, browser, account)
            const settings = new SettingsAiPageObject(app, screen)
            const ask = new AskChatPageObject(app, screen, browser)
            // Prerequisite, not under test here: the user's AI account.
            await settings.goto()
            // Settings has finished loading the (still empty) account list.
            await expect(settings.noLinkedAccountsMessage).toBeVisible()
            await settings.connectApiKey(
                'OpenRouter',
                providerApiKey('openrouter'),
            )
            await expect(settings.addProviderDialog).toBeHidden()
            await ask.goto()
            await expect(ask.messageField).toBeVisible()
            await expect(ask.saveAnywherePrompt).toBeHidden()
            // An empty message is not sent.
            await ask.sendButton.click()
            await expect(ask.messageArticles).toHaveCount(0)
            await expect(ask.connectAiDialog).toBeHidden()
            expect(await readChatThreads(account)).toEqual([])
            expect(await readAiRuns(account)).toEqual([])

            await ask.ask(QUESTION)

            await expect(ask.sentMessage(QUESTION)).toBeVisible()
            await ask.waitForFinishedAnswers(1)
            await expect(ask.messageArticles).toHaveCount(2)
            await expect(ask.errorAlert).toBeHidden()
            await expect(ask.stopButton).toBeHidden()
            // The new chat's id is in the address.
            const threadId = await ask.openChatSessionId()
            expect(threadId).toBeTruthy()

            // Persisted: the chat, the question, then the answer, from one
            // run that completed.
            const thread = await readChatThread(account, threadId!)
            expect(thread?.type).toBe('chatThread')
            // Run activity is stored as extra `signal` rows; the conversation
            // is the user and assistant rows.
            const conversation = async () =>
                (await readChatMessages(account, threadId!)).filter((message) =>
                    ['user', 'assistant'].includes(message.role),
                )
            await expect
                .poll(
                    async () =>
                        (await conversation()).map((message) => message.role),
                    { timeout: 30_000 },
                )
                .toEqual(['user', 'assistant'])
            const messages = await conversation()
            expect(messages[0]!.text).toBe(QUESTION)
            expect(messages[1]!.text.trim()).not.toBe('')
            expect(messages[1]!.sequence).toBeGreaterThan(messages[0]!.sequence)
            expect(messages[1]!.agent_run_id).toBe(messages[0]!.agent_run_id)
            const runs = await readAiRuns(account)
            expect(runs).toHaveLength(1)
            expect(runs[0]).toMatchObject({
                id: messages[0]!.agent_run_id,
                status: 'completed',
                task_kind: 'chat',
            })

            // After a reload the chat comes back from storage.
            await browser.reload()
            await expect(ask.sentMessage(QUESTION)).toBeVisible()
            await expect(ask.messageArticles).toHaveCount(2)
            await expect(ask.finishedAnswerActions).toHaveCount(1)
            // And it is listed in the chat history under its stored title.
            await ask.openHistory()
            await expect(ask.historyThread(thread!.title)).toBeVisible()
            // Reopening started no new run.
            expect(await readAiRuns(account)).toHaveLength(1)
        },
    )
})
