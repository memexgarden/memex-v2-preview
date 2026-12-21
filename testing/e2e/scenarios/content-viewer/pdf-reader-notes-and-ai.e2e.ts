import type { Browser, WebApp } from '@e2e-dev/web'
import { describe } from '@e2e-dev/web'
import { expect, type Screen } from 'e2e'
import {
    addNote,
    type BackendProbe,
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
import { NotesSidebarPageObject } from '../../page-objects/notes-sidebar-page-object.ts'
import { SettingsAiPageObject } from '../../page-objects/settings-ai-page-object.ts'
import { ViewerPageObject } from '../../page-objects/viewer-page-object.ts'

// arXiv 1706.03762v7, as content-viewer/read-pdf.e2e.ts opens it: the title
// printed on the paper's first page, and its page count.
const PAPER_URL = 'https://arxiv.org/pdf/1706.03762v7'
const PAPER_TITLE = 'Attention Is All You Need'
const PAPER_PAGES = 15
const DESKTOP_VIEWPORT = { width: 1440, height: 900 }

/** The ids of the notes stored on a page (annotations linked to it). */
async function noteIdsOf(
    backend: BackendProbe,
    account: TestAccount,
    pageId: string,
): Promise<string[]> {
    const links = await backend.rows<{ source_id: string }>(
        account,
        'content_entities_relationships',
        { select: 'source_id', target_id: `eq.${pageId}` },
    )
    if (links.length === 0) return []
    const rows = await backend.rows<{ id: string }>(
        account,
        'content_entities',
        {
            select: 'id',
            type: 'eq.annotation',
            id: `in.(${links.map((link) => link.source_id).join(',')})`,
        },
    )
    return rows.map((row) => row.id)
}

async function noteJson(
    backend: BackendProbe,
    account: TestAccount,
    noteId: string,
): Promise<string> {
    const rows = await backend.rows<Record<string, unknown>>(
        account,
        'content_entities',
        { select: '*', id: `eq.${noteId}` },
    )
    return JSON.stringify(rows[0] ?? null)
}

/** Opens the saved paper in the reader at a desktop size, signed in. */
async function openPaper(
    app: WebApp,
    browser: Browser,
    screen: Screen,
    paperId: string,
): Promise<ViewerPageObject> {
    await browser.setViewport(DESKTOP_VIEWPORT)
    const viewer = new ViewerPageObject(app, screen, browser)
    await viewer.open(paperId)
    return viewer
}

describe('notes beside a PDF in the reader', () => {
    test(
        'opening the PDF shows its pages and, beside them, the notes already on it',
        { timeout: 300_000 },
        async ({ app, browser, screen, accounts }) => {
            const account = await accounts.create()
            // Saving the paper and its note is not the action under test.
            const saved = await savePage(account, PAPER_URL)
            const existing = await addNote(
                account,
                saved.id,
                'Read the attention section first',
            )
            await signIn(app, browser, account)
            const notes = new NotesSidebarPageObject(screen)

            const viewer = await openPaper(app, browser, screen, saved.id)

            await expect(viewer.title(PAPER_TITLE)).toBeVisible()
            await expect(viewer.nextPageButton).toBeVisible({ timeout: 30_000 })
            await expect(viewer.pageCount(PAPER_PAGES)).toBeVisible()
            await expect(notes.newNoteEditor).toBeVisible({ timeout: 30_000 })
            await expect(notes.note(existing.text)).toBeVisible()
        },
    )

    test(
        'a note written beside the PDF is stored on the PDF and shows after a reload',
        { timeout: 300_000 },
        async ({ app, browser, screen, accounts, backend }) => {
            const account = await accounts.create()
            const saved = await savePage(account, PAPER_URL)
            await signIn(app, browser, account)
            const notes = new NotesSidebarPageObject(screen)
            const viewer = await openPaper(app, browser, screen, saved.id)
            await expect(viewer.nextPageButton).toBeVisible({ timeout: 30_000 })
            await expect(notes.emptyState).toBeVisible({ timeout: 30_000 })
            const before = await noteIdsOf(backend, account, saved.id)
            const text = 'Compare multi-head attention with recurrence'

            await notes.writeNewNote(text)
            await notes.saveNote()

            await expect(notes.note(text)).toBeVisible()
            await expect
                .poll(
                    async () =>
                        (await noteIdsOf(backend, account, saved.id)).length,
                    { timeout: 30_000 },
                )
                .toBe(before.length + 1)
            const [created] = (
                await noteIdsOf(backend, account, saved.id)
            ).filter((id) => !before.includes(id))
            expect(await noteJson(backend, account, created!)).toContain(text)
            // Leaving before the backend answers asks first; the saved age
            // shows once it has answered.
            await notes.noteCard(text).hover()
            await expect(notes.noteSavedAge(text)).toBeVisible()

            await browser.reload()

            await expect(viewer.nextPageButton).toBeVisible({ timeout: 30_000 })
            await expect(notes.note(text)).toBeVisible({ timeout: 30_000 })
        },
    )
})

// Live provider (OpenRouter, the account's own key entered in Settings).
// Assertions are structural only: threads, messages, references and finished
// answers, never the answer's wording.

/**
 * Prerequisite: an OpenRouter account connected through Settings, as a person
 * does (the connection itself is covered by the agent-chat and ai-runtime
 * scenarios).
 */
async function connectOpenRouter(
    app: WebApp,
    screen: Screen,
    account: TestAccount,
): Promise<void> {
    const settings = new SettingsAiPageObject(app, screen)
    await settings.goto()
    await expect(settings.noLinkedAccountsMessage).toBeVisible()
    await settings.connectApiKey('OpenRouter', providerApiKey('openrouter'))
    await expect(settings.addProviderDialog).toBeHidden()
    await expect
        .poll(
            async () =>
                (
                    await serviceRows<{ status: string }>(
                        'ai_runtime_connections',
                        { user_id: `eq.${account.id}`, select: 'status' },
                    )
                ).map((row) => row.status),
            { timeout: 30_000 },
        )
        .toContain('connected')
}

async function threadIds(account: TestAccount): Promise<string[]> {
    return (await readChatThreads(account)).map((thread) => thread.id)
}

describe('the AI chat beside a PDF', () => {
    test(
        'a question asked about the PDF is answered and the chat keeps the PDF as its reference',
        { timeout: 300_000 },
        async ({ app, browser, screen, accounts, backend }) => {
            const account = await accounts.create()
            const saved = await savePage(account, PAPER_URL)
            await signIn(app, browser, account)
            await connectOpenRouter(app, screen, account)
            const chat = new AskChatPageObject(app, screen, browser)
            const viewer = await openPaper(app, browser, screen, saved.id)
            await expect(viewer.nextPageButton).toBeVisible({ timeout: 30_000 })
            const before = await threadIds(account)

            // Shift with "Ask AI" opens the chat with the PDF attached and
            // sends nothing.
            await viewer
                .sidebarActionButton('Ask AI')
                .click({ modifiers: ['Shift'] })
            await expect(chat.messageField).toBeVisible({ timeout: 20_000 })
            await expect(chat.referenceChip(saved.title!)).toBeVisible()
            const question = 'Which architecture does this paper propose?'
            await chat.ask(question)

            // Visible: the question and one finished answer, no error.
            await expect(chat.sentMessage(question)).toBeVisible()
            await chat.waitForFinishedAnswers(1)
            await expect(chat.errorAlert).toBeHidden()

            // Persisted: one new chat whose question and answer are stored
            // and which references the PDF.
            let threadId = ''
            await expect
                .poll(
                    async () => {
                        const added = (await threadIds(account)).filter(
                            (id) => !before.includes(id),
                        )
                        threadId = added[0] ?? ''
                        return added.length
                    },
                    { timeout: 30_000 },
                )
                .toBe(1)
            await expect
                .poll(
                    async () =>
                        (await readChatMessages(account, threadId))
                            .filter((message) =>
                                ['user', 'assistant'].includes(message.role),
                            )
                            .map((message) => [
                                message.role,
                                message.role === 'user'
                                    ? message.text.includes(question)
                                    : message.text.trim().length > 0,
                            ]),
                    { timeout: 30_000 },
                )
                .toEqual([
                    ['user', true],
                    ['assistant', true],
                ])
            const references = await backend.rows<{ target_id: string }>(
                account,
                'content_entities_relationships',
                { select: 'target_id', source_id: `eq.${threadId}` },
            )
            expect(references.map((row) => row.target_id)).toContain(saved.id)
        },
    )
})
