import type { Browser } from '@e2e-dev/web'
import { expect } from 'e2e'
import { connectOpenRouterInSettings } from '../../../../extension/ai-provider-fixtures.ts'
import {
    test,
    type ExtensionDatabase,
    type ExtensionTestUser,
} from '../../../../extension/fixtures.ts'
import {
    openRibbon,
    type ExtensionHarness,
} from '../../../../extension/helpers.ts'
import { ExtensionFloatingPanelPageObject } from '../../../../page-objects/extension-floating-panel-page-object.ts'
import { ExtensionHighlightTooltipPageObject } from '../../../../page-objects/extension-highlight-tooltip-page-object.ts'
import { ExtensionHostPageObject } from '../../../../page-objects/extension-host-page-object.ts'
import { ExtensionSidebarChatPageObject } from '../../../../page-objects/extension-sidebar-chat-page-object.ts'
import { ExtensionSidebarPageObject } from '../../../../page-objects/extension-sidebar-page-object.ts'

// Live provider (OpenRouter, the account's own key entered in Settings).
// Assertions are structural only: threads, messages, runs and references,
// never the answer's wording. Real public MDN pages, one per scenario.
const SUMMARY_PAGE =
    'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/202'
const SELECTION_PAGE =
    'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/203'
const NO_PROVIDER_PAGE =
    'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/205'

const THREADS_SQL = `
    select ce.id
    from user_content_entities uce
    join content_entities ce on ce.id = uce.content_id
    where uce.user_id = $1 and ce.type = 'chatThread'
    order by uce.created_at`

const MESSAGES_SQL = `
    select role, length(coalesce(content::text, '')) as length
    from chat_thread_messages
    where thread_id = $1
      and coalesce(is_draft, false) = false
      and role in ('user', 'assistant')
    order by sequence`

const RUNS_SQL = `
    select distinct e.status
    from ai_runtime_executions e
    join chat_thread_messages m on m.agent_run_id = e.id::text
    where m.thread_id = $1`

// What the thread references: a saved page (by url) or a selector (by its
// type and the url of the page it points at).
const THREAD_REFERENCES_SQL = `
    select target.type,
           coalesce(target.metadata->>'url', page.metadata->>'url') as url,
           target.metadata->>'quote' as quote
    from content_entities_relationships rel
    join content_entities target on target.id = rel.target_id
    left join content_entities page
      on page.id = (target.metadata->>'target_id')::uuid
    where rel.source_id = $1`

const CONNECTIONS_SQL = `
    select provider, status from ai_runtime_connections where user_id = $1`

async function threadIds(db: ExtensionDatabase, user: ExtensionTestUser) {
    return (await db.query<{ id: string }>(THREADS_SQL, [user.id])).map(
        (row) => row.id,
    )
}

test('without a connected AI provider, "Ask" on a page asks the person to connect one', async ({
    browser,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    // Starting state: the account has no AI provider yet.
    expect(
        await extensionDb.query(CONNECTIONS_SQL, [signedInExtension.id]),
    ).toEqual([])
    const threadsBefore = await threadIds(extensionDb, signedInExtension)

    await extension.openWebsite(browser, NO_PROVIDER_PAGE)
    const ribbon = await openRibbon(browser, extension)
    await ribbon.ask.tap()

    const chat = new ExtensionSidebarChatPageObject(extension.inPage(browser))
    await expect(chat.connectAiPrompt.first()).toBeVisible({ timeout: 20_000 })
    // Nothing was asked: no chat thread was made.
    expect(await threadIds(extensionDb, signedInExtension)).toEqual(
        threadsBefore,
    )
})

test('"Ask" in the Memex actions summarises the page in the sidebar chat, and asking again while the page stays open reuses that chat', async ({
    app,
    browser,
    screen,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    await connectOpenRouterInSettings(
        app,
        screen,
        extension.namespace,
        extensionDb,
        signedInExtension,
    )
    const threadsBefore = await threadIds(extensionDb, signedInExtension)

    await extension.openWebsite(browser, SUMMARY_PAGE)
    const ribbon = await openRibbon(browser, extension)
    await ribbon.ask.tap()

    const chat = new ExtensionSidebarChatPageObject(extension.inPage(browser))
    // Visible: a finished answer in the sidebar chat, without an error.
    await chat.waitForFinishedAnswers(1)
    await expect(chat.errorAlert).toBeHidden()

    // Persisted: exactly one new chat thread with the request and one
    // non-empty answer, a completed run, and the page as its reference.
    let threadId = ''
    await expect
        .poll(async () => {
            const after = await threadIds(extensionDb, signedInExtension)
            const added = after.filter((id) => !threadsBefore.includes(id))
            threadId = added[0] ?? ''
            return added.length
        })
        .toBe(1)
    await expect
        .poll(async () =>
            (
                await extensionDb.query<{ role: string; length: number }>(
                    MESSAGES_SQL,
                    [threadId],
                )
            ).map((row) => [row.role, Number(row.length) > 2]),
        )
        .toEqual([
            ['user', true],
            ['assistant', true],
        ])
    await expect
        .poll(async () =>
            (
                await extensionDb.query<{ status: string }>(RUNS_SQL, [
                    threadId,
                ])
            ).map((row) => row.status),
        )
        .toEqual(['completed'])
    const references = await extensionDb.query<{ url: string | null }>(
        THREAD_REFERENCES_SQL,
        [threadId],
    )
    expect(references.map((row) => row.url)).toContain(SUMMARY_PAGE)

    // Asking again while the page stays open (same page load) opens that
    // chat instead of a new one. The reuse is per sidebar session: after a
    // reload, Ask starts a new summary (dashboard-editor-commands-logic.ts,
    // skipIfAgentThreadExists).
    // Ask opens the chat in the floating panel; close that.
    await new ExtensionFloatingPanelPageObject(
        extension.inPage(browser),
        browser,
    ).close.tap()
    await expect(chat.messageField).toBeHidden()
    await browser.keyboard.press('Alt+k')
    await expect(chat.messageField).toBeVisible({ timeout: 20_000 })
    await chat.waitForFinishedAnswers(1)
    await expect(chat.stopButton).toBeHidden()
    await expect(chat.finishedAnswers).toHaveCount(1)
    expect(
        (await threadIds(extensionDb, signedInExtension)).filter(
            (id) => !threadsBefore.includes(id),
        ),
    ).toEqual([threadId])
})

test('"Ask AI" on a selected passage sends the passage with the question and keeps it as the chat\'s reference', async ({
    app,
    browser,
    screen,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    await connectOpenRouterInSettings(
        app,
        screen,
        extension.namespace,
        extensionDb,
        signedInExtension,
    )
    const threadsBefore = await threadIds(extensionDb, signedInExtension)

    await extension.openWebsite(browser, SELECTION_PAGE)
    const host = new ExtensionHostPageObject(browser)
    const tooltip = new ExtensionHighlightTooltipPageObject(
        extension.inPage(browser),
    )
    const selected = (
        await host.dragSelectFirstLine(host.firstParagraph)
    ).trim()
    expect(selected.length).toBeGreaterThan(10)
    await expect(tooltip.toolbar).toBeVisible()
    await tooltip.askAI.tap()

    const chat = new ExtensionSidebarChatPageObject(extension.inPage(browser))
    await expect(chat.messageField).toBeVisible({ timeout: 20_000 })
    const question = 'What does this passage say, in one sentence?'
    await chat.ask(question)

    // Visible: the sent message and a finished answer.
    await expect(
        chat.messages.filter({ hasText: question }).first(),
    ).toBeVisible()
    await chat.waitForFinishedAnswers(1)
    await expect(chat.errorAlert).toBeHidden()

    // Persisted: one new thread whose user message is the question, with a
    // completed run and the selected passage of this page as its reference.
    let threadId = ''
    await expect
        .poll(async () => {
            const added = (
                await threadIds(extensionDb, signedInExtension)
            ).filter((id) => !threadsBefore.includes(id))
            threadId = added[0] ?? ''
            return added.length
        })
        .toBe(1)
    await expect
        .poll(async () =>
            (
                await extensionDb.query<{ status: string }>(RUNS_SQL, [
                    threadId,
                ])
            ).map((row) => row.status),
        )
        .toEqual(['completed'])
    const references = await extensionDb.query<{
        type: string
        url: string | null
        quote: string | null
    }>(THREAD_REFERENCES_SQL, [threadId])
    const words = (text: string) => text.replace(/\s+/g, ' ').trim()
    expect(
        references.some(
            (row) =>
                row.url === SELECTION_PAGE &&
                row.quote != null &&
                words(row.quote) === words(selected),
        ),
    ).toBe(true)
})

// ---------------------------------------------------------------------------
// Every way to ask about a page. "Insta ask" (Ask, Alt+K, the sidebar's
// "Ask AI") sends the page with the default prompt at once; "normal ask"
// (the same with Shift, or "Ask AI" on a selection) only opens the composer
// with the reference. These scenarios check the client side: which editor is
// filled, and that the message is sent from it. Whether the run reaches the
// server or answers is not part of them, so a later response error ("Response
// interrupted …") is neither expected nor ruled out.
// ---------------------------------------------------------------------------

const HOTKEY_PAGE =
    'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/400'
const ACTION_BAR_NOTES_PAGE =
    'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/401'
const ACTION_BAR_SEARCH_PAGE =
    'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/402'
const SHIFT_RIBBON_PAGE =
    'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/404'
const SHIFT_HOTKEY_PAGE =
    'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/405'
const SHIFT_ACTION_BAR_PAGE =
    'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/406'
const SELECTION_HOTKEY_PAGE =
    'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/407'
const THREAD_SELECTION_PAGE =
    'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/408'
const THREAD_HIGHLIGHT_PAGE =
    'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/410'
const LAST_EDITOR_PAGE =
    'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/411'

// The default prompt an instant ask sends with the page, copied from an
// observed run's trace.md (the sent user message of the Alt+K scenario).
const DEFAULT_PROMPT =
    'Summarize the key ideas of this page in a clear and concise bullet list.'

const words = (text: string) => text.replace(/\s+/g, ' ').trim()

/** The start of a selected passage, as its reference chip names it. */
const passageStart = (selected: string) => words(selected).slice(0, 20)

/**
 * Insta ask: exactly one sent user message in the chat log with the page
 * chip and the default prompt, the composer holds no unsent copy of the
 * prompt, and the send did not fail ("Could not send message").
 */
async function expectInstaAskSent(
    chat: ExtensionSidebarChatPageObject,
    pageTitle: string,
): Promise<void> {
    await expect(chat.userMessages).toHaveCount(1, { timeout: 30_000 })
    const sent = chat.userMessages.first()
    await expect(sent).toContainText(DEFAULT_PROMPT)
    await expect(chat.referenceIn(sent, pageTitle)).toBeVisible()
    // The prompt is only in the sent message, not left as a draft.
    await expect(chat.chatEditorsWithText(DEFAULT_PROMPT)).toHaveCount(1)
    await expect(chat.sendFailedAlert).toHaveCount(0)
}

/** Normal ask: the composer holds `reference` and nothing was sent. */
async function expectComposerWithReference(
    chat: ExtensionSidebarChatPageObject,
    reference: string,
): Promise<void> {
    await expect(chat.messageField).toBeVisible({ timeout: 20_000 })
    await expect(chat.referenceIn(chat.messageField, reference)).toBeVisible()
    await expect(chat.userMessages).toHaveCount(0)
}

test('Alt+K with nothing selected summarises the page in the sidebar chat', async ({
    app,
    browser,
    screen,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    await connectOpenRouterInSettings(
        app,
        screen,
        extension.namespace,
        extensionDb,
        signedInExtension,
    )
    await extension.openWebsite(browser, HOTKEY_PAGE)
    const pageTitle = await browser.title()
    await browser.keyboard.press('Alt+k')

    const chat = new ExtensionSidebarChatPageObject(extension.inPage(browser))
    await expectInstaAskSent(chat, pageTitle)
})

test('"Ask AI" in the sidebar actions while the sidebar shows Notes summarises the page, and asking again shows that chat', async ({
    app,
    browser,
    screen,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    await connectOpenRouterInSettings(
        app,
        screen,
        extension.namespace,
        extensionDb,
        signedInExtension,
    )
    await extension.openWebsite(browser, ACTION_BAR_NOTES_PAGE)
    const pageTitle = await browser.title()
    const sidebar = new ExtensionSidebarPageObject(extension.inPage(browser))
    await browser.keyboard.press('Alt+n')
    await expect(sidebar.noteEditor).toBeVisible({ timeout: 20_000 })
    await sidebar.askAI.tap()

    const chat = new ExtensionSidebarChatPageObject(extension.inPage(browser))
    await expectInstaAskSent(chat, pageTitle)

    // Back to Notes and "Ask AI" again: the same chat, nothing sent again
    // and no new draft with the prompt.
    await sidebar.showNotes.tap()
    await expect(sidebar.noteEditor).toBeVisible()
    await sidebar.askAI.tap()
    await expect(chat.userMessages).toHaveCount(1, { timeout: 20_000 })
    await expect(
        chat.referenceIn(chat.userMessages.first(), pageTitle),
    ).toBeVisible()
    await expect(chat.chatEditorsWithText(DEFAULT_PROMPT)).toHaveCount(1)
    await expect(chat.sendFailedAlert).toHaveCount(0)
})

test('"Ask AI" in the sidebar actions while the sidebar shows Search summarises the page', async ({
    app,
    browser,
    screen,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    await connectOpenRouterInSettings(
        app,
        screen,
        extension.namespace,
        extensionDb,
        signedInExtension,
    )
    await extension.openWebsite(browser, ACTION_BAR_SEARCH_PAGE)
    const pageTitle = await browser.title()
    const sidebar = new ExtensionSidebarPageObject(extension.inPage(browser))
    await browser.keyboard.press('Alt+f')
    await expect(sidebar.myLibrary).toHaveAttribute('aria-pressed', 'true', {
        timeout: 20_000,
    })
    await expect(sidebar.librarySearch).toBeVisible()
    await sidebar.askAI.tap()

    const chat = new ExtensionSidebarChatPageObject(extension.inPage(browser))
    await expectInstaAskSent(chat, pageTitle)
})

test('Shift with "Ask" in the Memex actions opens the composer with the page and sends nothing', async ({
    app,
    browser,
    screen,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    await connectOpenRouterInSettings(
        app,
        screen,
        extension.namespace,
        extensionDb,
        signedInExtension,
    )
    await extension.openWebsite(browser, SHIFT_RIBBON_PAGE)
    const pageTitle = await browser.title()
    const ribbon = await openRibbon(browser, extension)
    await ribbon.askWithShift()

    const chat = new ExtensionSidebarChatPageObject(extension.inPage(browser))
    await expectComposerWithReference(chat, pageTitle)
})

test('Shift+Alt+K opens the composer with the page and sends nothing', async ({
    app,
    browser,
    screen,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    await connectOpenRouterInSettings(
        app,
        screen,
        extension.namespace,
        extensionDb,
        signedInExtension,
    )
    await extension.openWebsite(browser, SHIFT_HOTKEY_PAGE)
    const pageTitle = await browser.title()
    await browser.keyboard.press('Alt+Shift+k')

    const chat = new ExtensionSidebarChatPageObject(extension.inPage(browser))
    await expectComposerWithReference(chat, pageTitle)
})

test('Shift with "Ask AI" in the sidebar actions while the sidebar shows Notes opens the composer with the page and sends nothing', async ({
    app,
    browser,
    screen,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    await connectOpenRouterInSettings(
        app,
        screen,
        extension.namespace,
        extensionDb,
        signedInExtension,
    )
    await extension.openWebsite(browser, SHIFT_ACTION_BAR_PAGE)
    const pageTitle = await browser.title()
    const sidebar = new ExtensionSidebarPageObject(extension.inPage(browser))
    await browser.keyboard.press('Alt+n')
    await expect(sidebar.noteEditor).toBeVisible({ timeout: 20_000 })
    await sidebar.openChatWithoutAsking()

    const chat = new ExtensionSidebarChatPageObject(extension.inPage(browser))
    await expectComposerWithReference(chat, pageTitle)
})

test('Alt+K with a passage selected opens the composer with the passage and sends nothing', async ({
    app,
    browser,
    screen,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    await connectOpenRouterInSettings(
        app,
        screen,
        extension.namespace,
        extensionDb,
        signedInExtension,
    )
    await extension.openWebsite(browser, SELECTION_HOTKEY_PAGE)
    const host = new ExtensionHostPageObject(browser)
    const selected = (
        await host.dragSelectFirstLine(host.firstParagraph)
    ).trim()
    expect(selected.length).toBeGreaterThan(10)
    await browser.keyboard.press('Alt+k')

    const chat = new ExtensionSidebarChatPageObject(extension.inPage(browser))
    await expectComposerWithReference(chat, passageStart(selected))
})

/**
 * Prerequisite through the UI: a chat about the page is open in the sidebar,
 * started with "Ask" (its sent message is enough; the answer does not
 * matter).
 */
async function startChatAboutPage(
    browser: Browser,
    extension: ExtensionHarness,
    chat: ExtensionSidebarChatPageObject,
): Promise<void> {
    const pageTitle = await browser.title()
    const ribbon = await openRibbon(browser, extension)
    await ribbon.ask.tap()
    await expect(chat.userMessages).toHaveCount(1, { timeout: 30_000 })
    await expect(
        chat.referenceIn(chat.userMessages.first(), pageTitle),
    ).toBeVisible()
}

/**
 * The passage chip is in the follow-up composer below the chat and not in
 * the chat log, which still holds its one sent message.
 */
async function expectPassageInFollowUpComposer(
    chat: ExtensionSidebarChatPageObject,
    passage: string,
): Promise<void> {
    await expect(chat.referenceIn(chat.messageField, passage)).toBeVisible({
        timeout: 20_000,
    })
    await expect(chat.referenceIn(chat.chatLog, passage)).toHaveCount(0)
    await expect(chat.userMessages).toHaveCount(1)
}

test('"Ask AI" on a selection while a chat is open adds the passage to that chat\'s follow-up composer', async ({
    app,
    browser,
    screen,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    await connectOpenRouterInSettings(
        app,
        screen,
        extension.namespace,
        extensionDb,
        signedInExtension,
    )
    await extension.openWebsite(browser, THREAD_SELECTION_PAGE)
    const chat = new ExtensionSidebarChatPageObject(extension.inPage(browser))
    await startChatAboutPage(browser, extension, chat)

    const host = new ExtensionHostPageObject(browser)
    const tooltip = new ExtensionHighlightTooltipPageObject(
        extension.inPage(browser),
    )
    const selected = (
        await host.dragSelectFirstLine(host.firstParagraph)
    ).trim()
    expect(selected.length).toBeGreaterThan(10)
    await expect(tooltip.toolbar).toBeVisible()
    await tooltip.askAI.tap()

    // The passage is in the follow-up composer below the same chat, not in
    // the chat log: its one sent message is still the only one, unchanged.
    await expectPassageInFollowUpComposer(chat, passageStart(selected))
})

test('"Ask AI" on an existing highlight while a chat is open adds the highlight to that chat\'s follow-up composer', async ({
    app,
    browser,
    screen,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    test.fail(
        'Product bug, 3 of 3 runs on 2026-12-09: "Ask AI" in the toolbar of a clicked highlight adds no reference to any chat editor; the follow-up composer stays empty',
    )
    await connectOpenRouterInSettings(
        app,
        screen,
        extension.namespace,
        extensionDb,
        signedInExtension,
    )
    await extension.openWebsite(browser, THREAD_HIGHLIGHT_PAGE)
    const host = new ExtensionHostPageObject(browser)
    const tooltip = new ExtensionHighlightTooltipPageObject(
        extension.inPage(browser),
    )
    // Prerequisite through the UI: a highlight on the page.
    const selected = (
        await host.dragSelectFirstLine(host.firstParagraph)
    ).trim()
    expect(selected.length).toBeGreaterThan(10)
    await expect(tooltip.toolbar).toBeVisible()
    await tooltip.highlight.tap()
    await expect(host.highlights.first()).toBeVisible()

    const chat = new ExtensionSidebarChatPageObject(extension.inPage(browser))
    await startChatAboutPage(browser, extension, chat)

    await host.clickHighlight(words(selected).split(' ')[0]!)
    await expect(tooltip.toolbar).toBeVisible()
    await tooltip.askAI.tap()

    await expectPassageInFollowUpComposer(chat, passageStart(selected))
})

test('"Ask AI" on a selection adds the passage to the AI editor last used: a sent message being edited, not the composer', async ({
    app,
    browser,
    screen,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    await connectOpenRouterInSettings(
        app,
        screen,
        extension.namespace,
        extensionDb,
        signedInExtension,
    )
    await extension.openWebsite(browser, LAST_EDITOR_PAGE)
    const chat = new ExtensionSidebarChatPageObject(extension.inPage(browser))
    await startChatAboutPage(browser, extension, chat)

    // The person starts editing the sent message: its editor is the last
    // AI editor they used. ("Edit message" shows once the ask's run ended,
    // whether it answered or failed.)
    await expect(chat.editMessage(0)).toBeVisible({ timeout: 60_000 })
    await chat.editMessage(0).tap()
    const editedField = chat.userMessages.first()
    await editedField.tap()

    const host = new ExtensionHostPageObject(browser)
    const tooltip = new ExtensionHighlightTooltipPageObject(
        extension.inPage(browser),
    )
    const selected = (
        await host.dragSelectFirstLine(host.firstParagraph)
    ).trim()
    expect(selected.length).toBeGreaterThan(10)
    await expect(tooltip.toolbar).toBeVisible()
    await tooltip.askAI.tap()

    const passage = passageStart(selected)
    await expect(chat.referenceIn(editedField, passage)).toBeVisible({
        timeout: 20_000,
    })
    await expect(chat.referenceIn(chat.messageField, passage)).toHaveCount(0)
})
