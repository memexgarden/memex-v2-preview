import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import {
    createCompletedChatThread,
    readAiRuns,
    readChatThread,
    readChatThreads,
    signIn,
    test,
} from '../../fixtures.ts'
import { AskChatPageObject } from '../../page-objects/ask-chat-page-object.ts'

describe('start a new chat', () => {
    test('leaves the open chat for an empty one, and keeps the old chat in the history', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        // Prerequisite: an existing finished chat thread to open before
        // clicking "New chat" (asking is not under test here).
        const seeded = await createCompletedChatThread(account)
        await signIn(app, browser, account)
        const ask = new AskChatPageObject(app, screen, browser)
        await ask.gotoThread(seeded.id)
        await expect(ask.messageArticles).toHaveCount(2)
        const threadId = await ask.openChatSessionId()
        expect(threadId).toBe(seeded.id)

        await ask.openHistory()
        await ask.historyNewChatButton.click()

        await expect(ask.messageArticles).toHaveCount(0)
        await expect(ask.messageField).toBeVisible()
        expect(await ask.openChatSessionId()).toBeNull()
        // No chat is stored until the first message of the new one.
        expect(
            (await readChatThreads(account)).map((thread) => thread.id),
        ).toEqual([threadId])
        expect(await readAiRuns(account)).toHaveLength(0)
        const thread = await readChatThread(account, threadId!)
        await expect(ask.historyThread(thread!.title)).toBeVisible()
    })
})
