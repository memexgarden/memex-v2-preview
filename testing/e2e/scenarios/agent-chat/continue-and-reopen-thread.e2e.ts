import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import {
    createCompletedChatThread,
    providerApiKey,
    readAiRuns,
    readChatMessages,
    readChatThread,
    signIn,
    test,
} from '../../fixtures.ts'
import { AskChatPageObject } from '../../page-objects/ask-chat-page-object.ts'
import { SettingsAiPageObject } from '../../page-objects/settings-ai-page-object.ts'

// Live provider for the follow-up turn; the prerequisite first turn is seeded
// from a real captured run (`testing/e2e/captures/agent-chat-completed-turn.json`).
// Self-contained follow-up naming the subject of turn 1 (seeded turn 1 has no
// provider-side session checkpoint, so an ambiguous pronoun triggers library
// search instead of a direct answer).
const FOLLOW_UP =
    'Name the dormant state tardigrades enter to survive extreme environments. One sentence.'

describe('continue a chat and reopen it later', () => {
    test(
        'appends a follow-up to the same chat and reopens it from the history',
        { timeout: 360_000 },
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
            // Prerequisite: a finished first turn in a chat thread, opened in Ask.
            const seeded = await createCompletedChatThread(account)
            await ask.gotoThread(seeded.id)
            await expect(ask.messageArticles).toHaveCount(2)
            await expect(ask.sentMessage(seeded.question)).toBeVisible()
            const threadId = await ask.openChatSessionId()
            expect(threadId).toBe(seeded.id)

            await ask.ask(FOLLOW_UP)

            await ask.waitForFinishedAnswers(2)
            await expect(ask.messageArticles).toHaveCount(4)
            await expect(ask.sentMessage(seeded.question)).toBeVisible()
            await expect(ask.sentMessage(FOLLOW_UP)).toBeVisible()
            expect(await ask.openChatSessionId()).toBe(threadId)
            // Persisted: four messages of one chat in order (the seeded first
            // turn followed by the live follow-up turn's completed run).
            // Run activity is stored as extra `signal` rows; the conversation
            // is the user and assistant rows. The last answer's row is
            // written once its run has finished.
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
                .toEqual(['user', 'assistant', 'user', 'assistant'])
            const messages = await conversation()
            expect(messages[0]!.text).toBe(seeded.question)
            expect(messages[1]!.text).toBe(seeded.answer)
            expect(messages[2]!.text).toBe(FOLLOW_UP)
            expect(messages[3]!.text.trim()).not.toBe('')
            const sequences = messages.map((message) => message.sequence)
            expect([...sequences].sort((a, b) => a - b)).toEqual(sequences)
            expect(new Set(sequences).size).toBe(4)
            expect(messages[0]!.agent_run_id).toBe(seeded.runId)
            const runs = await readAiRuns(account)
            expect(runs.map((run) => run.status)).toEqual(['completed'])
            expect(runs[0]!.session_id).toBeTruthy()
            expect(messages[2]!.agent_run_id).toBe(runs[0]!.id)
            expect(messages[2]!.agent_run_id).not.toBe(
                messages[0]!.agent_run_id,
            )

            // Later: a fresh Ask page, then the chat from the history.
            const thread = await readChatThread(account, threadId!)
            await ask.goto()
            await expect(ask.messageArticles).toHaveCount(0)
            await ask.openHistory()
            await ask.openHistoryThread(thread!.title)
            await expect(ask.messageArticles).toHaveCount(4)
            await expect(ask.sentMessage(FOLLOW_UP)).toBeVisible()
            expect(await ask.openChatSessionId()).toBe(threadId)
            await browser.reload()
            await expect(ask.messageArticles).toHaveCount(4)
            expect(await readAiRuns(account)).toHaveLength(1)
        },
    )
})
