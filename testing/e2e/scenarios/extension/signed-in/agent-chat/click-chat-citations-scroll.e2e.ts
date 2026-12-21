import type { Browser, WebApp } from '@e2e-dev/web'
import { expect, type Screen } from 'e2e'
import {
    createCitedPageChatThreadAsAccount,
    extensionProviderApiKey,
    test,
    type ExtensionDatabase,
    type ExtensionTestUser,
} from '../../../../extension/fixtures.ts'
import type { ExtensionHarness } from '../../../../extension/helpers.ts'
import { ExtensionHostPageObject } from '../../../../page-objects/extension-host-page-object.ts'
import { ExtensionSidebarChatPageObject } from '../../../../page-objects/extension-sidebar-chat-page-object.ts'
import { ExtensionSidebarPageObject } from '../../../../page-objects/extension-sidebar-page-object.ts'
import { SettingsAiPageObject } from '../../../../page-objects/settings-ai-page-object.ts'

// A real chat from production (testing/e2e/captures/agent-chat-cited-page-turn.json)
// whose answer cites passages of this page. Citation 1 is in the infobox
// table and citation 6 in a list: their passages start in text the page
// does not show (a <style> element, a hidden link), so the page used not to
// scroll to them. Citation 2 is a plain paragraph that always worked.
const PAGE = 'https://en.wikipedia.org/wiki/Raymond_Benson'
const PAGE_TITLE = 'Raymond Benson - Wikipedia'
const CHAT_TITLE =
    'Summarize the key ideas of this page in a clear and concise bullet list.'
const ANSWER_WORDS =
    /best known for writing James Bond novels from 1997 to 2003/

const CONNECTIONS_SQL = `
    select status from ai_runtime_connections where user_id = $1`

/** Prerequisite: the chat needs a connected AI account before it shows. */
async function connectOpenRouter(
    app: WebApp,
    screen: Screen,
    extension: ExtensionHarness,
    db: ExtensionDatabase,
    user: ExtensionTestUser,
): Promise<void> {
    const rows = await db.query<{ status: string }>(CONNECTIONS_SQL, [user.id])
    if (rows.some((row) => row.status === 'connected')) return
    const settings = new SettingsAiPageObject(app, screen)
    await settings.goto()
    await settings.connectApiKey(
        'OpenRouter',
        extensionProviderApiKey(extension.namespace, 'openrouter'),
    )
    await expect(settings.addProviderDialog).toBeHidden()
}

/** Opens the page's sidebar chat and, from its history, the cited chat. */
async function openCitedChat(
    browser: Browser,
    extension: ExtensionHarness,
): Promise<ExtensionSidebarChatPageObject> {
    await browser.keyboard.press('Alt+n')
    const sidebar = new ExtensionSidebarPageObject(extension.inPage(browser))
    await expect(sidebar.askAI).toBeVisible({ timeout: 20_000 })
    await sidebar.openChatWithoutAsking()
    const chat = new ExtensionSidebarChatPageObject(extension.inPage(browser))
    await expect(chat.historyButton).toBeVisible({ timeout: 20_000 })
    await chat.historyButton.click()
    await chat.historyThread(PAGE_TITLE, CHAT_TITLE).click()
    await expect(extension.inPage(browser).getByText(ANSWER_WORDS)).toBeVisible(
        { timeout: 20_000 },
    )
    // The list stays over the answer after a pick; a click on the page's
    // title closes it, as for a person.
    await new ExtensionHostPageObject(browser).mainHeading.click()
    await expect(chat.historyThread(PAGE_TITLE, CHAT_TITLE)).toBeHidden()
    return chat
}

/** The texts of the focused (opened) citation's highlight marks. */
async function focusedTexts(host: ExtensionHostPageObject): Promise<string[]> {
    const marks = await host.highlightMarkStyles()
    return marks.filter((mark) => mark.focused).map((mark) => mark.text)
}

/**
 * Whether a newly focused passage shows in the window: a focused mark in
 * view that was not focused before (the previous citation stays focused
 * until the next one opens).
 */
async function newFocusedPassageInView(
    host: ExtensionHostPageObject,
    focusedBefore: string[],
): Promise<boolean> {
    const marks = await host.highlightMarkStyles()
    return marks.some(
        (mark) =>
            mark.focused && mark.inView && !focusedBefore.includes(mark.text),
    )
}

test('opening a citation scrolls the page to its passage, also for passages in a table or a list', async ({
    app,
    browser,
    screen,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    await connectOpenRouter(
        app,
        screen,
        extension,
        extensionDb,
        signedInExtension,
    )
    await createCitedPageChatThreadAsAccount(
        extension.namespace,
        signedInExtension,
    )
    await extension.openWebsite(browser, PAGE)
    const host = new ExtensionHostPageObject(browser)
    const chat = await openCitedChat(browser, extension)

    const cases: Array<{
        citation: number
        scrollAway: () => Promise<void>
    }> = [
        // Infobox table at the top: start from the page's end.
        { citation: 1, scrollAway: () => host.scrollToPageEnd() },
        // List far down the page: start from the top.
        { citation: 6, scrollAway: () => host.scrollToPageTop() },
        // Plain paragraph: start from the page's end.
        { citation: 2, scrollAway: () => host.scrollToPageEnd() },
    ]

    for (const { citation, scrollAway } of cases) {
        await scrollAway()
        const focusedBefore = await focusedTexts(host)

        await chat.referenceNumber(citation).click()

        // Visible: the cited passage is highlighted, focused and in view.
        await expect
            .poll(() => newFocusedPassageInView(host, focusedBefore), {
                message: `citation ${citation}: its passage is not in view`,
                timeout: 10_000,
            })
            .toBe(true)
    }
})
