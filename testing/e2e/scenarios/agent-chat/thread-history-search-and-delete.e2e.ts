import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import {
    createCompletedChatThread,
    readChatThread,
    signIn,
    test,
} from '../../fixtures.ts'
import { AskChatPageObject } from '../../page-objects/ask-chat-page-object.ts'

// A query that no chat title of a fresh account contains.
const NO_MATCH = 'zzqxv'

describe('find a chat in the history', () => {
    test('filters the history by a word of the chat title', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        // Prerequisite: a finished chat thread stored from a real captured run
        // and indexed for history search (asking is not under test here).
        const seeded = await createCompletedChatThread(account, {
            waitForIndexing: true,
        })
        await signIn(app, browser, account)
        const ask = new AskChatPageObject(app, screen, browser)
        await ask.goto()
        const thread = await readChatThread(account, seeded.id)
        // A word from the stored title, as the user remembers it.
        const word = thread!.title.split(/\s+/).find((part) => part.length > 5)!
        await ask.openHistory()
        await expect(ask.historyThread(thread!.title)).toBeVisible()

        await ask.historySearchField.fill(word)

        await expect(ask.historyThread(thread!.title)).toBeVisible()
        await ask.historySearchField.fill(NO_MATCH)
        await expect(ask.historyThread(thread!.title)).toBeHidden()
        await ask.historySearchField.fill('')
        await expect(ask.historyThread(thread!.title)).toBeVisible()
    })
})
