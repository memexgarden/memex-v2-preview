import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { readAiRuns, readChatThreads, signIn, test } from '../../fixtures.ts'
import { AskChatPageObject } from '../../page-objects/ask-chat-page-object.ts'

const QUESTION = 'What did I save about photosynthesis?'

describe('ask without a connected AI account', () => {
    test('sending from Ask asks the user to connect an AI and sends nothing', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const { account } = await accounts.seeded('empty')
        await signIn(app, browser, account)
        const ask = new AskChatPageObject(app, screen, browser)
        await ask.goto()
        await expect(ask.modelsUnavailableButton).toBeVisible()

        await ask.ask(QUESTION)

        await expect(ask.connectAiDialog).toBeVisible()
        await expect(ask.messageArticles).toHaveCount(0)
        // Nothing was sent: no chat and no AI run exist.
        expect(await readChatThreads(account)).toEqual([])
        expect(await readAiRuns(account)).toEqual([])
        // Closing the prompt returns to the composer with the question kept.
        await ask.connectAiDialogCloseButton.click()
        await expect(ask.connectAiDialog).toBeHidden()
        await expect(ask.messageField).toContainText(QUESTION)
        expect(await ask.openChatSessionId()).toBeNull()
    })

    test('"Ask AI" in the search menu offers an outside agent instead', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const { account } = await accounts.seeded('empty')
        await signIn(app, browser, account)
        const ask = new AskChatPageObject(app, screen, browser)

        await ask.gotoFromSearch()

        await expect(ask.askSetupDialog).toBeVisible()
        await expect(ask.messageArticles).toHaveCount(0)
        expect(await readChatThreads(account)).toEqual([])
        expect(await readAiRuns(account)).toEqual([])
    })
})
