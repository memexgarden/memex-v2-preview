import type { Browser, WebApp } from '@e2e-dev/web'
import { describe } from '@e2e-dev/web'
import { expect, type Screen } from 'e2e'
import {
    providerApiKey,
    readChatMessages,
    readChatThreads,
    savePage,
    serviceRows,
    signIn,
    test,
    type TestAccount,
} from '../../fixtures.ts'
import { AskChatPageObject } from '../../page-objects/ask-chat-page-object.ts'
import { SettingsAiPageObject } from '../../page-objects/settings-ai-page-object.ts'
import { ViewerPageObject } from '../../page-objects/viewer-page-object.ts'

// Live provider (OpenRouter, the account's own key entered in Settings).
// Assertions are structural only: threads, messages and finished answers,
// never the answer's wording. Real public pages, one per case.
const SUMMARY_PAGE =
    'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/204'
// The live page's main heading.
const SUMMARY_HEADING = '204 No Content'
const COMPOSE_PAGE =
    'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/206'
// arXiv 1706.03762v7, as content-viewer/read-pdf.e2e.ts opens it.
const PAPER_URL = 'https://arxiv.org/pdf/1706.03762v7'
const PAPER_TITLE = 'Attention Is All You Need'

/**
 * Prerequisite: an OpenRouter account connected through Settings, as a
 * person does (the connection itself is covered by the agent-chat and
 * ai-runtime scenarios).
 */
async function connectOpenRouter(app: WebApp, screen: Screen): Promise<void> {
    const settings = new SettingsAiPageObject(app, screen)
    await settings.goto()
    await expect(settings.noLinkedAccountsMessage).toBeVisible()
    await settings.connectApiKey('OpenRouter', providerApiKey('openrouter'))
    await expect(settings.addProviderDialog).toBeHidden()
}

/** Setup evidence: the connection is stored before the action under test. */
async function connectionStatuses(account: TestAccount): Promise<string[]> {
    return (
        await serviceRows<{ status: string }>('ai_runtime_connections', {
            user_id: `eq.${account.id}`,
            select: 'status',
        })
    ).map((row) => row.status)
}

async function threadIds(account: TestAccount): Promise<string[]> {
    return (await readChatThreads(account)).map((thread) => thread.id)
}

/** The one chat thread the action added, once it is stored. */
async function newThreadId(
    account: TestAccount,
    before: string[],
): Promise<string> {
    let added: string[] = []
    await expect
        .poll(
            async () => {
                added = (await threadIds(account)).filter(
                    (id) => !before.includes(id),
                )
                return added.length
            },
            { timeout: 30_000 },
        )
        .toBe(1)
    return added[0]!
}

/** The thread's user and assistant messages, as id and role. */
async function chatMessages(account: TestAccount, threadId: string) {
    return (await readChatMessages(account, threadId))
        .filter((message) => ['user', 'assistant'].includes(message.role))
        .map((message) => ({
            id: message.id,
            role: message.role,
            hasText: message.text.trim().length > 0,
        }))
}

/** Waits until the summary's request and its non-empty answer are stored. */
async function storedSummary(account: TestAccount, threadId: string) {
    await expect
        .poll(
            async () =>
                (await chatMessages(account, threadId)).map((message) => [
                    message.role,
                    message.hasText,
                ]),
            { timeout: 30_000 },
        )
        .toEqual([
            ['user', true],
            ['assistant', true],
        ])
    return chatMessages(account, threadId)
}

async function setUp(
    app: WebApp,
    browser: Browser,
    screen: Screen,
    account: TestAccount,
) {
    await signIn(app, browser, account)
    await connectOpenRouter(app, screen)
    await expect
        .poll(() => connectionStatuses(account), { timeout: 30_000 })
        .toContain('connected')
    return {
        viewer: new ViewerPageObject(app, screen, browser),
        chat: new AskChatPageObject(app, screen, browser),
    }
}

describe('AI on a phone reopens the chat that is already open', () => {
    test(
        'AI in the footer of a web page summarises it, and AI again after Notes shows the same chat',
        { timeout: 300_000 },
        async ({ app, browser, screen, accounts }) => {
            const account = await accounts.create()
            const saved = await savePage(account, SUMMARY_PAGE)
            const { viewer, chat } = await setUp(app, browser, screen, account)
            await viewer.openOnPhone(saved.id)
            await expect(viewer.phoneFooterButton('Ask')).toBeVisible({
                timeout: 30_000,
            })
            // The person sees the page before tapping Ask.
            await expect(viewer.documentText(SUMMARY_HEADING)).toBeVisible({
                timeout: 30_000,
            })
            const before = await threadIds(account)

            await viewer.phoneFooterButton('Ask').click()

            await chat.waitForFinishedAnswers(1)
            await expect(chat.errorAlert).toBeHidden()
            const threadId = await newThreadId(account, before)
            const messages = await storedSummary(account, threadId)

            await viewer.closePhoneRouteSheet()
            await viewer.phoneFooterButton('Notes').click()
            await expect(viewer.noteEditor).toBeVisible()
            await expect(chat.finishedAnswerActions).toBeHidden()

            await viewer.closePhoneRouteSheet()
            await viewer.phoneFooterButton('Ask').click()

            // Visible: the same chat, still one finished answer, none
            // streaming.
            await chat.waitForFinishedAnswers(1)
            await expect(chat.stopButton).toBeHidden()
            await expect(chat.finishedAnswerActions).toHaveCount(1)
            // Persisted: no new thread, and the thread's messages are the
            // same ones.
            expect(
                (await threadIds(account)).filter((id) => !before.includes(id)),
            ).toEqual([threadId])
            expect(await chatMessages(account, threadId)).toEqual(messages)
        },
    )

    test(
        'Shift-tap on AI with no open chat opens the composer with the page referenced and sends nothing',
        { timeout: 300_000 },
        async ({ app, browser, screen, accounts }) => {
            const account = await accounts.create()
            const saved = await savePage(account, COMPOSE_PAGE)
            const { viewer, chat } = await setUp(app, browser, screen, account)
            await viewer.openOnPhone(saved.id)
            await expect(viewer.phoneFooterButton('Ask')).toBeVisible({
                timeout: 30_000,
            })
            const before = await threadIds(account)

            await viewer.shiftTapPhoneFooterAi()

            await expect(chat.messageField).toBeVisible({ timeout: 20_000 })
            await expect(chat.referenceChip(saved.title!)).toBeVisible()
            await expect(chat.stopButton).toBeHidden()
            await expect(chat.finishedAnswerActions).toHaveCount(0)
            // Persisted: nothing was asked, so no chat thread was made.
            expect(await threadIds(account)).toEqual(before)
        },
    )
})

describe('Ask AI beside a PDF reopens the chat that is already open', () => {
    test(
        'Ask AI in the sidebar summarises the PDF, and Ask AI again after Notes and Search shows the same chat',
        { timeout: 300_000 },
        async ({ app, browser, screen, accounts }) => {
            const account = await accounts.create()
            // Saving is not the action under test here.
            const saved = await savePage(account, PAPER_URL)
            const { viewer, chat } = await setUp(app, browser, screen, account)
            await viewer.open(saved.id)
            await expect(viewer.title(PAPER_TITLE)).toBeVisible()
            await expect(viewer.nextPageButton).toBeVisible({ timeout: 30_000 })
            const before = await threadIds(account)

            await viewer.sidebarActionButton('Ask AI').click()
            await chat.waitForFinishedAnswers(1)
            await expect(chat.errorAlert).toBeHidden()
            const threadId = await newThreadId(account, before)
            const messages = await storedSummary(account, threadId)

            await viewer.sidebarActionButton('Show notes').click()
            await expect(chat.finishedAnswerActions).toBeHidden()
            await viewer.sidebarActionButton('My Library').click()
            await expect(chat.finishedAnswerActions).toBeHidden()

            await viewer.sidebarActionButton('Ask AI').click()

            await chat.waitForFinishedAnswers(1)
            await expect(chat.stopButton).toBeHidden()
            await expect(chat.finishedAnswerActions).toHaveCount(1)
            expect(
                (await threadIds(account)).filter((id) => !before.includes(id)),
            ).toEqual([threadId])
            expect(await chatMessages(account, threadId)).toEqual(messages)
        },
    )
})
