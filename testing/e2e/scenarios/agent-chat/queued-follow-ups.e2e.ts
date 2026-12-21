import type { Browser, WebApp } from '@e2e-dev/web'
import { describe } from '@e2e-dev/web'
import { expect, type Screen } from 'e2e'
import {
    providerApiKey,
    readAiRunErrors,
    readAiRunUserMessages,
    readAiRuns,
    readChatMessages,
    readChatMessagesWithVisibility,
    signIn,
    type TestAccount,
    test,
} from '../../fixtures.ts'
import { AskChatPageObject } from '../../page-objects/ask-chat-page-object.ts'
import { SettingsAiPageObject } from '../../page-objects/settings-ai-page-object.ts'

// Live provider (OpenRouter, Memex's default chat model). A long essay keeps
// the first reply streaming long enough to queue, edit, steer or stop during
// it; the follow-ups ask for one sentence so their own replies end quickly.
const LONG_QUESTION =
    'Write a 1500-word essay about the life cycle of tardigrades, with headings.'
const LONGER_QUESTION =
    'Write a 2500-word essay about the life cycle of tardigrades, with headings and a section for each life stage.'
const SIZE = 'In one sentence, how big is an adult tardigrade?'
const HABITAT = 'In one sentence, where do tardigrades live?'
const FOOD = 'In one sentence, what do tardigrades eat?'
const LIFESPAN = 'In one sentence, how long does a tardigrade live?'
const MOULTING = 'In one sentence, how often does a tardigrade moult?'
const DRAFT = 'Draft about tardigrade eggs, not sent yet'

// The widths of the UI check screenshots (phone and desktop).
const VIEWPORTS = [
    { width: 390, height: 844 },
    { width: 1280, height: 800 },
] as const

interface Setup {
    account: TestAccount
    ask: AskChatPageObject
}

async function signedInWithOpenRouter(
    app: WebApp,
    browser: Browser,
    screen: Screen,
    account: TestAccount,
): Promise<Setup> {
    await signIn(app, browser, account)
    const settings = new SettingsAiPageObject(app, screen)
    const ask = new AskChatPageObject(app, screen, browser)
    await settings.goto()
    // Settings has finished loading the (still empty) account list.
    await expect(settings.noLinkedAccountsMessage).toBeVisible()
    await settings.connectApiKey('OpenRouter', providerApiKey('openrouter'))
    await expect(settings.addProviderDialog).toBeHidden()
    await ask.goto()
    return { account, ask }
}

/** Asks the long question and waits until its reply is streaming. */
async function startLongReply(
    ask: AskChatPageObject,
    question = LONG_QUESTION,
): Promise<void> {
    await ask.ask(question)
    await expect(ask.stopButton).toBeVisible()
}

/** The stored conversation of the open chat: its user and assistant rows. */
async function conversation(account: TestAccount, threadId: string) {
    return (await readChatMessages(account, threadId)).filter((message) =>
        ['user', 'assistant'].includes(message.role),
    )
}

/** Text without Markdown, spacing and punctuation, for comparing text. */
function lettersAndDigits(text: string): string {
    return text.replace(/[^\p{L}\p{N}]/gu, '')
}

async function storedUserTexts(account: TestAccount, threadId: string) {
    return (await conversation(account, threadId))
        .filter((message) => message.role === 'user')
        .map((message) => message.text)
}

describe('queued follow-ups while a reply streams', () => {
    test(
        'queues a follow-up and sends it when the reply ends',
        { timeout: 360_000 },
        async ({ app, browser, screen, accounts }) => {
            const { account, ask } = await signedInWithOpenRouter(
                app,
                browser,
                screen,
                await accounts.create(),
            )
            await startLongReply(ask)

            await ask.queueFollowUp(SIZE)

            await expect(ask.queuedMessage(1, 1)).toContainText(SIZE)
            await expect(ask.queuedMessages).toHaveCount(1)
            await expect(ask.messageField).not.toContainText(SIZE)
            // Not sent while the reply streams.
            await expect(ask.stopButton).toBeVisible()
            expect((await readAiRuns(account)).length).toBe(1)

            await ask.waitForFinishedAnswers(2, 300_000)
            await expect(ask.queuedFollowUps).toBeHidden()
            await expect(ask.sentMessage(SIZE)).toBeVisible()
            const threadId = await ask.openChatSessionId()
            expect(threadId).toBeTruthy()
            // Persisted: the queued message is the next user turn, answered.
            await expect
                .poll(
                    async () =>
                        (await conversation(account, threadId!)).map(
                            (message) => message.role,
                        ),
                    { timeout: 30_000 },
                )
                .toEqual(['user', 'assistant', 'user', 'assistant'])
            const messages = await conversation(account, threadId!)
            expect(messages[0]!.text).toBe(LONG_QUESTION)
            expect(messages[2]!.text).toBe(SIZE)
            expect(messages[3]!.text.trim()).not.toBe('')
            const runs = await readAiRuns(account)
            expect(runs.map((run) => run.status)).toEqual([
                'completed',
                'completed',
            ])
            expect(messages[2]!.agent_run_id).toBe(runs[1]!.id)
        },
    )

    test(
        'removes one of several queued follow-ups and sends only the rest',
        { timeout: 420_000 },
        async ({ app, browser, screen, accounts }) => {
            const { account, ask } = await signedInWithOpenRouter(
                app,
                browser,
                screen,
                await accounts.create(),
            )
            await startLongReply(ask)
            await ask.queueFollowUp(SIZE)
            await ask.queueFollowUp(HABITAT)
            await ask.queueFollowUp(FOOD)
            await expect(ask.queuedMessages).toHaveCount(3)
            await expect(ask.queuedMessage(2, 3)).toContainText(HABITAT)

            await ask.queuedMessageRemoveButton(2, 3).click()

            await expect(ask.queuedMessages).toHaveCount(2)
            await expect(ask.queuedMessage(1, 2)).toContainText(SIZE)
            await expect(ask.queuedMessage(2, 2)).toContainText(FOOD)
            await expect(ask.queuedFollowUps).not.toContainText(HABITAT)

            await ask.waitForFinishedAnswers(3, 360_000)
            await expect(ask.queuedFollowUps).toBeHidden()
            await expect(ask.sentMessage(HABITAT)).toHaveCount(0)
            const threadId = await ask.openChatSessionId()
            await expect
                .poll(() => storedUserTexts(account, threadId!), {
                    timeout: 30_000,
                })
                .toEqual([LONG_QUESTION, SIZE, FOOD])
            await expect
                .poll(
                    async () =>
                        (await readAiRuns(account)).map((run) => run.status),
                    { timeout: 30_000 },
                )
                .toEqual(['completed', 'completed', 'completed'])
        },
    )

    test(
        'shows the first queued follow-ups of a long queue and all on request',
        { timeout: 300_000 },
        async ({ app, browser, screen, accounts }) => {
            const { ask } = await signedInWithOpenRouter(
                app,
                browser,
                screen,
                await accounts.create(),
            )
            await startLongReply(ask)
            await ask.queueFollowUp(SIZE)
            await ask.queueFollowUp(HABITAT)
            await ask.queueFollowUp(FOOD)
            await ask.queueFollowUp(LIFESPAN)

            // Four queued: the first two show, with a button for the rest.
            await expect(ask.queuedMessages).toHaveCount(2)
            await expect(ask.queuedMessage(1, 4)).toContainText(SIZE)
            await expect(ask.queuedMessage(2, 4)).toContainText(HABITAT)
            await expect(ask.showAllQueuedButton(4)).toHaveAttribute(
                'aria-expanded',
                'false',
            )

            await ask.showAllQueuedButton(4).click()

            await expect(ask.queuedMessages).toHaveCount(4)
            await expect(ask.queuedMessage(3, 4)).toContainText(FOOD)
            await expect(ask.queuedMessage(4, 4)).toContainText(LIFESPAN)
            await expect(ask.showFewerQueuedButton).toHaveAttribute(
                'aria-expanded',
                'true',
            )

            await ask.showFewerQueuedButton.click()

            await expect(ask.queuedMessages).toHaveCount(2)
            await expect(ask.showAllQueuedButton(4)).toBeVisible()
            // Still queued, not sent.
            await expect(ask.stopButton).toBeVisible()
        },
    )

    test(
        'reorders queued follow-ups by drag and sends them in the new order',
        { timeout: 420_000 },
        async ({ app, browser, screen, accounts }) => {
            const { account, ask } = await signedInWithOpenRouter(
                app,
                browser,
                screen,
                await accounts.create(),
            )
            await startLongReply(ask)
            await ask.queueFollowUp(SIZE)
            await ask.queueFollowUp(HABITAT)
            await expect(ask.queuedMessage(1, 2)).toContainText(SIZE)
            await expect(ask.queuedMessage(2, 2)).toContainText(HABITAT)

            await ask.moveQueuedMessage(2, 1, 2)

            await expect(ask.queuedMessage(1, 2)).toContainText(HABITAT)
            await expect(ask.queuedMessage(2, 2)).toContainText(SIZE)
            await expect(ask.errorAlert).toHaveCount(0)

            await ask.waitForFinishedAnswers(3, 360_000)
            const threadId = await ask.openChatSessionId()
            await expect
                .poll(() => storedUserTexts(account, threadId!), {
                    timeout: 30_000,
                })
                .toEqual([LONG_QUESTION, HABITAT, SIZE])
        },
    )

    test(
        'sends a queued follow-up and a new draft into the running reply (steer)',
        { timeout: 360_000 },
        async ({ app, browser, screen, accounts }) => {
            const { account, ask } = await signedInWithOpenRouter(
                app,
                browser,
                screen,
                await accounts.create(),
            )
            await startLongReply(ask)
            await ask.queueFollowUp(SIZE)
            await expect(ask.queuedMessage(1, 1)).toContainText(SIZE)

            // "Send now" on the queued row.
            await ask.queuedMessageSendNowButton(1, 1).click()

            await expect(ask.queuedFollowUps).toBeHidden({ timeout: 30_000 })
            await expect(ask.stopButton).toBeVisible()
            const [run] = await readAiRuns(account)
            await expect
                .poll(
                    async () =>
                        (await readAiRunUserMessages(account, run!.id)).filter(
                            (message) => message.text === SIZE,
                        ).length,
                    { timeout: 30_000 },
                )
                .toBe(1)

            // The default send while the reply streams steers it.
            await ask.typeMessage(HABITAT)
            await expect(ask.steerButton).toBeVisible()
            await ask.steerButton.click()

            await expect(ask.messageField).not.toContainText(HABITAT)
            await expect(ask.queuedFollowUps).toBeHidden({ timeout: 30_000 })
            await ask.waitForFinishedAnswers(1, 300_000)
            // Persisted: both went into the one running turn, in order; no
            // further turn was started for them.
            const steered = (
                await readAiRunUserMessages(account, run!.id)
            ).filter((message) => message.messageId.includes(':steer:'))
            expect(steered.map((message) => message.text)).toEqual([
                SIZE,
                HABITAT,
            ])
            await expect
                .poll(
                    async () =>
                        (await readAiRuns(account)).map((r) => [
                            r.id,
                            r.status,
                        ]),
                    { timeout: 30_000 },
                )
                .toEqual([[run!.id, 'completed']])
            // One turn: the question and its one answer, no new user turn;
            // the reply shows the two messages that steered it, in order.
            await expect(ask.messageArticles).toHaveCount(2)
            await expect(ask.steeredMessages).toHaveCount(2)
            await expect(ask.steeredMessages.nth(0)).toContainText('Steer')
            await expect(ask.steeredMessages.nth(0)).toContainText(SIZE)
            await expect(ask.steeredMessages.nth(1)).toContainText(HABITAT)
            await expect(
                ask.steeredMessagesIn(ask.messageArticles.nth(1)),
            ).toHaveCount(2)
            await ask.steeredMessage(SIZE).scrollIntoView()
            await app.screenshot('steered-message-1280-light')
            // The chat stores the steered messages as signal rows of that
            // run, between the question and its answer.
            const threadId = await ask.openChatSessionId()
            await expect
                .poll(
                    async () =>
                        (await conversation(account, threadId!)).map(
                            (message) => message.role,
                        ),
                    { timeout: 30_000 },
                )
                .toEqual(['user', 'assistant'])
            const stored = await readChatMessages(account, threadId!)
            expect(stored[0]).toMatchObject({
                role: 'user',
                text: LONG_QUESTION,
            })
            const steeredRows = stored.filter(
                (message) =>
                    message.role === 'signal' &&
                    [SIZE, HABITAT].includes(message.text),
            )
            expect(steeredRows.map((message) => message.text)).toEqual([
                SIZE,
                HABITAT,
            ])
            for (const row of steeredRows) {
                expect(row.agent_run_id).toBe(run!.id)
            }
            expect(stored.at(-1)!.role).toBe('assistant')
            // A reload shows them in the reply again.
            await browser.reload()
            await expect(ask.messageArticles).toHaveCount(2)
            await expect(
                ask.steeredMessagesIn(ask.messageArticles.nth(1)),
            ).toHaveCount(2)
            await expect(ask.steeredMessages.nth(0)).toContainText(SIZE)
            await expect(ask.steeredMessages.nth(1)).toContainText(HABITAT)
        },
    )

    test(
        'stops a reply, stores the run as cancelled and keeps the composer usable',
        { timeout: 300_000 },
        async ({ app, browser, screen, accounts }) => {
            const { account, ask } = await signedInWithOpenRouter(
                app,
                browser,
                screen,
                await accounts.create(),
            )
            await startLongReply(ask)

            await ask.stopButton.click()

            await expect(ask.stopButton).toBeHidden({ timeout: 30_000 })
            await expect(ask.sentMessage(LONG_QUESTION)).toBeVisible()
            await ask.typeMessage('Thanks')
            await expect(ask.sendButton).toBeEnabled()
            await expect
                .poll(
                    async () =>
                        (await readAiRuns(account)).map((run) => run.status),
                    { timeout: 30_000 },
                )
                .toEqual(['cancelled'])
            const threadId = await ask.openChatSessionId()
            expect(await storedUserTexts(account, threadId!)).toEqual([
                LONG_QUESTION,
            ])
        },
    )

    test(
        'keeps the part of the answer that streamed in before Stop',
        { timeout: 300_000 },
        async ({ app, browser, screen, accounts }) => {
            const { account, ask } = await signedInWithOpenRouter(
                app,
                browser,
                screen,
                await accounts.create(),
            )
            await startLongReply(ask)
            const answer = ask.messageArticles.nth(1)
            // Part of the answer shows while the reply still runs.
            await expect
                .poll(
                    async () =>
                        (await ask.stopButton.isVisible())
                            ? ((await answer.textContent()) ?? '').trim().length
                            : -1,
                    { timeout: 120_000 },
                )
                .toBeGreaterThan(300)
            // A piece of what has streamed so far, clear of the activity
            // label at the top and of the still-growing end.
            const streamed = (await answer.textContent())!.trim()
            const partial = streamed.slice(-90, -50)

            await ask.stopButton.click()

            await expect(ask.stopButton).toBeHidden({ timeout: 30_000 })
            await expect(ask.messageArticles.nth(1)).toContainText(partial)
            await ask.typeMessage('Thanks')
            await expect(ask.sendButton).toBeEnabled()
            await expect
                .poll(
                    async () =>
                        (await readAiRuns(account)).map((run) => run.status),
                    { timeout: 30_000 },
                )
                .toEqual(['cancelled'])
            const threadId = await ask.openChatSessionId()
            expect(await storedUserTexts(account, threadId!)).toEqual([
                LONG_QUESTION,
            ])
            // A reload still shows what had streamed in.
            await browser.reload()
            await expect(ask.sentMessage(LONG_QUESTION)).toBeVisible()
            await expect(ask.messageArticles.nth(1)).toContainText(partial)
            // Persisted: the stopped turn has exactly one shown answer, and
            // it keeps what had streamed in. The screen shows rendered
            // Markdown and the row stores its source, so both are compared
            // by their letters and digits only. The run's cancelled error is
            // stored as an internal row that the chat never shows.
            await expect
                .poll(
                    async () =>
                        (
                            await readChatMessagesWithVisibility(
                                account,
                                threadId!,
                            )
                        )
                            .filter(
                                (message) =>
                                    message.role === 'assistant' &&
                                    message.visibility === 'conversation',
                            )
                            .map((message) =>
                                lettersAndDigits(message.text).includes(
                                    lettersAndDigits(partial),
                                ),
                            ),
                    { timeout: 30_000 },
                )
                .toEqual([true])
            const [run] = await readAiRuns(account)
            expect(await readAiRunErrors(account, run!.id)).toEqual([
                { code: 'cancelled', message: 'Execution cancelled' },
            ])
        },
    )

    test(
        'edits queued follow-ups in the composer and sends the edited text',
        { timeout: 480_000 },
        async ({ app, browser, screen, accounts }) => {
            const { account, ask } = await signedInWithOpenRouter(
                app,
                browser,
                screen,
                await accounts.create(),
            )
            await startLongReply(ask, LONGER_QUESTION)
            await ask.queueFollowUp(SIZE)
            await ask.queueFollowUp(HABITAT)
            await expect(ask.queuedMessages).toHaveCount(2)
            await ask.typeMessage(DRAFT)

            await ask.queuedMessageEditButton(1, 2).click()

            await expect(ask.queuedMessage(1, 2)).toHaveAttribute(
                'aria-current',
                'true',
            )
            await expect(ask.messageField).toContainText(SIZE)
            await expect(ask.messageField).not.toContainText(DRAFT)
            await expect(ask.updateQueuedMessageButton).toBeVisible()
            // UI check: the queue with an edited row, both widths and themes.
            for (const colorScheme of ['light', 'dark'] as const) {
                await browser.emulateMedia({ colorScheme })
                for (const viewport of VIEWPORTS) {
                    await browser.setViewport(viewport)
                    await ask.queuedFollowUps.scrollIntoView()
                    await expect(ask.queuedMessage(1, 2)).toBeVisible()
                    await app.screenshot(
                        `queue-edit-${viewport.width}-${colorScheme}`,
                    )
                }
            }
            await browser.emulateMedia({ colorScheme: 'light' })
            await browser.setViewport({ width: 1280, height: 720 })

            // Cancel puts the thread draft back.
            await ask.queuedMessageCancelEditButton(1, 2).click()
            await expect(ask.messageField).toContainText(DRAFT)
            await expect(ask.queuedMessage(1, 2)).not.toHaveAttribute(
                'aria-current',
                'true',
            )
            await expect(ask.queuedMessage(1, 2)).toContainText(SIZE)

            // Edit and update the first one.
            await ask.queuedMessageEditButton(1, 2).click()
            await expect(ask.messageField).toContainText(SIZE)
            await ask.replaceMessage(LIFESPAN)
            await ask.updateQueuedMessageButton.click()
            await expect(ask.queuedMessage(1, 2)).toContainText(LIFESPAN)
            await expect(ask.messageField).toContainText(DRAFT)

            // Alt+ArrowUp in the empty composer edits the last one.
            await ask.clearMessage()
            await ask.editLatestQueuedMessageByKeyboard()
            await expect(ask.queuedMessage(2, 2)).toHaveAttribute(
                'aria-current',
                'true',
            )
            await expect(ask.messageField).toContainText(HABITAT)
            await ask.replaceMessage(MOULTING)
            await ask.updateQueuedMessageButton.click()
            await expect(ask.queuedMessage(2, 2)).toContainText(MOULTING)
            await expect(ask.messageField).not.toContainText(MOULTING)
            // The reply was still streaming the whole time.
            await expect(ask.stopButton).toBeVisible()

            await ask.waitForFinishedAnswers(3, 420_000)
            const threadId = await ask.openChatSessionId()
            await expect
                .poll(() => storedUserTexts(account, threadId!), {
                    timeout: 30_000,
                })
                .toEqual([LONGER_QUESTION, LIFESPAN, MOULTING])
        },
    )

    test(
        'keeps the text typed in the composer while a queued follow-up is sent',
        { timeout: 360_000 },
        async ({ app, browser, screen, accounts }) => {
            const { account, ask } = await signedInWithOpenRouter(
                app,
                browser,
                screen,
                await accounts.create(),
            )
            await startLongReply(ask)
            await ask.queueFollowUp(SIZE)
            await expect(ask.queuedMessages).toHaveCount(1)

            await ask.typeMessage(DRAFT)

            await ask.waitForFinishedAnswers(2, 300_000)
            await expect(ask.sentMessage(SIZE)).toBeVisible()
            await expect(ask.messageField).toContainText(DRAFT)
            const threadId = await ask.openChatSessionId()
            await expect
                .poll(() => storedUserTexts(account, threadId!), {
                    timeout: 30_000,
                })
                .toEqual([LONG_QUESTION, SIZE])
        },
    )
})
