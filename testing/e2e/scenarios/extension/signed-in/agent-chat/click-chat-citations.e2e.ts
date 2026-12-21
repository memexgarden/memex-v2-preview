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
import { ExtensionHighlightTooltipPageObject } from '../../../../page-objects/extension-highlight-tooltip-page-object.ts'
import {
    ExtensionHostPageObject,
    type HighlightMarkStyle,
} from '../../../../page-objects/extension-host-page-object.ts'
import { ExtensionSidebarChatPageObject } from '../../../../page-objects/extension-sidebar-chat-page-object.ts'
import { ExtensionSidebarPageObject } from '../../../../page-objects/extension-sidebar-page-object.ts'
import { SettingsAiPageObject } from '../../../../page-objects/settings-ai-page-object.ts'

// A real chat from production (testing/e2e/captures/agent-chat-cited-page-turn.json):
// the summary of this page whose answer cites passages of it. The chat is
// stored as a prerequisite; the tested action is opening it from the page's
// chat history and opening its citations.
const PAGE = 'https://en.wikipedia.org/wiki/Raymond_Benson'
const PAGE_TITLE = 'Raymond Benson - Wikipedia'
const CHAT_TITLE =
    'Summarize the key ideas of this page in a clear and concise bullet list.'
// Words of the captured answer, to know the right chat is open.
const ANSWER_WORDS =
    /best known for writing James Bond novels from 1997 to 2003/
// The two cited passages these cases open (their chips' names start so),
// and a sentence inside each one.
const BEDSIDE_PASSAGE = 'In 1984, Benson wrote'
const BEDSIDE_SENTENCE = 'resigned from writing Bond books'
const REPRINT_PASSAGE = 'On August 12, 2023'
// A paragraph no answer cites, for the hand-made highlight.
const OWN_PARAGRAPH = 'Benson was born in Midland'

const CITED_QUOTE_SQL = `
    select metadata->>'quote' as quote
    from content_entities
    where type = 'selector' and metadata->>'selector_type' = 'text_chunk'
      and external_id = 'en.wikipedia.org--wiki--Raymond_Benson'
      and metadata->>'quote' like $1 || '%'`

const CONNECTIONS_SQL = `
    select status from ai_runtime_connections where user_id = $1`

const words = (text: string) => text.replace(/\s+/g, ' ').trim()

function rgb(color: string): [number, number, number, number] {
    const match =
        /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/.exec(color)
    if (!match) throw new Error(`Not an rgb() colour: ${color}`)
    return [
        Number(match[1]),
        Number(match[2]),
        Number(match[3]),
        match[4] == null ? 1 : Number(match[4]),
    ]
}

function luminance(color: string): number {
    const channel = (value: number) => {
        const c = value / 255
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    }
    const [r, g, b] = rgb(color)
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

/** WCAG contrast ratio of two opaque colours. */
function contrast(a: string, b: string): number {
    const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
    return (light! + 0.05) / (dark! + 0.05)
}

function hue(color: string): number {
    const [r, g, b] = rgb(color).map((value) => value / 255) as [
        number,
        number,
        number,
    ]
    const max = Math.max(r, g, b)
    const min = Math.min(r, g, b)
    if (max === min) return 0
    const d = max - min
    const h =
        max === r
            ? ((g - b) / d + (g < b ? 6 : 0)) / 6
            : max === g
              ? ((b - r) / d + 2) / 6
              : ((r - g) / d + 4) / 6
    return h * 360
}

/**
 * Prerequisite: the account has a connected AI account (entered through the
 * web app's Settings; the chat asks for one before it shows anything).
 */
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
    // The list stays over the answer after a pick; a click elsewhere (on
    // the page's title) closes it, as for a person.
    await new ExtensionHostPageObject(browser).mainHeading.click()
    await expect(chat.historyThread(PAGE_TITLE, CHAT_TITLE)).toBeHidden()
    return chat
}

/**
 * The highlight marks of the passage that `quote` is, as painted. Marks
 * whose words also occur in `otherQuote` (a short link text both passages
 * share, for example) are left out, so each mark belongs to one passage.
 */
async function passageMarks(
    host: ExtensionHostPageObject,
    quote: string,
    otherQuote?: string,
): Promise<HighlightMarkStyle[]> {
    const passage = words(quote)
    const other = otherQuote == null ? null : words(otherQuote)
    return (await host.highlightMarkStyles()).filter((mark) => {
        const text = words(mark.text)
        return (
            text !== '' &&
            passage.includes(text) &&
            (other == null || !other.includes(text))
        )
    })
}

async function citedQuote(
    db: ExtensionDatabase,
    passageStart: string,
): Promise<string> {
    const [row] = await db.query<{ quote: string }>(CITED_QUOTE_SQL, [
        passageStart,
    ])
    if (!row) throw new Error(`No cited passage starts with "${passageStart}"`)
    return row.quote
}

/**
 * What a focused citation must look like: every mark of the passage is
 * focused, its background is a solid colour of the highlight's own hue,
 * its text is black on it (linked words keep their link colour, still
 * readable on it), and it has no outline, which would paint over the
 * neighbouring marks' words and make the passage's parts uneven.
 */
function expectFocusedCitationColours(
    marks: HighlightMarkStyle[],
    highlightHue: number,
): void {
    expect(marks.length).toBeGreaterThan(0)
    for (const mark of marks) {
        expect(mark.focused).toBe(true)
        expect(rgb(mark.backgroundColor)[3]).toBe(1)
        expect(Math.abs(hue(mark.backgroundColor) - highlightHue)).toBeLessThan(
            10,
        )
        if (mark.inLink) {
            // Linked words keep the page's link colour, readable on it.
            expect(mark.color).not.toBe('rgb(255, 255, 255)')
            expect(
                contrast(mark.backgroundColor, mark.color),
            ).toBeGreaterThanOrEqual(3)
        } else {
            expect(mark.color).toBe('rgb(0, 0, 0)')
        }
        expect(mark.outlineStyle).toBe('none')
    }
}

test('opening a citation from the page chat history scrolls to its passage and focuses it in its own highlight colour, the same in light and dark theme', async ({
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
    const quote = await citedQuote(extensionDb, BEDSIDE_PASSAGE)

    // Prerequisite: a hand-made highlight on another paragraph, made the
    // usual way; it shows the account's highlight colour.
    await extension.openWebsite(browser, PAGE)
    const host = new ExtensionHostPageObject(browser)
    const tooltip = new ExtensionHighlightTooltipPageObject(
        extension.inPage(browser),
    )
    const selected = (
        await host.dragSelectFirstLine(host.paragraphWith(OWN_PARAGRAPH))
    ).trim()
    expect(selected.length).toBeGreaterThan(10)
    await tooltip.highlight.tap()
    await expect(host.highlightOf('Benson was born').first()).toBeVisible()
    await browser.keyboard.press('Escape')
    const ownMark = async () =>
        (await host.highlightMarkStyles()).find((mark) =>
            words(selected).includes(words(mark.text)),
        )
    const ownBefore = await ownMark()
    expect(ownBefore).toBeDefined()
    const highlightHue = hue(ownBefore!.backgroundColor)

    const chat = await openCitedChat(browser, extension)
    await chat.openReference(BEDSIDE_PASSAGE)

    // Visible: the cited passage is highlighted, in view and focused.
    await expect
        .poll(async () => {
            const marks = await passageMarks(host, quote)
            return marks.some((mark) => mark.inView && mark.focused)
        })
        .toBe(true)
    const light = await passageMarks(host, quote)
    // The marks are the cited passage's words, from its start.
    const marked = words(light.map((mark) => mark.text).join(' '))
    expect(marked.startsWith(BEDSIDE_PASSAGE)).toBe(true)
    expect(marked).toContain(BEDSIDE_SENTENCE)
    expect(light.some((mark) => mark.inLink)).toBe(true)
    expectFocusedCitationColours(light, highlightHue)
    // Its text reads black, not white, where the user saw the bug.
    expect(await host.textColorOf(BEDSIDE_SENTENCE)).toBe('rgb(0, 0, 0)')
    await expect(host.highlightOf(BEDSIDE_PASSAGE).first()).toHaveScreenshot(
        'focused-citation.png',
        { maxDiffPixelRatio: 0.02 },
    )

    // The hand-made highlight keeps its colours.
    const ownAfter = await ownMark()
    expect(ownAfter?.backgroundColor).toBe(ownBefore!.backgroundColor)
    expect(ownAfter?.color).toBe(ownBefore!.color)

    // The Memex theme does not change the focused citation's colours.
    const sidebar = new ExtensionSidebarPageObject(extension.inPage(browser))
    await sidebar.changeTheme.click()
    const themeBefore =
        (await sidebar
            .themeChoice('System theme')
            .getAttribute('aria-pressed')) === 'true'
            ? 'System theme'
            : 'Light theme'
    await sidebar.themeChoice('Dark theme').click()
    // The choices close once one is picked; reopened, Dark is the one.
    await sidebar.changeTheme.click()
    await expect(sidebar.themeChoice('Dark theme')).toHaveAttribute(
        'aria-pressed',
        'true',
    )
    await sidebar.changeTheme.click()
    await expect(sidebar.themeChoice('Dark theme')).toBeHidden()
    await chat.openReference(BEDSIDE_PASSAGE)
    await expect
        .poll(async () =>
            (await passageMarks(host, quote)).some((mark) => mark.focused),
        )
        .toBe(true)
    const dark = await passageMarks(host, quote)
    expect(dark.map((mark) => [mark.backgroundColor, mark.color])).toEqual(
        light.map((mark) => [mark.backgroundColor, mark.color]),
    )
    await expect(host.highlightOf(BEDSIDE_PASSAGE).first()).toHaveScreenshot(
        'focused-citation.png',
        { maxDiffPixelRatio: 0.02 },
    )
    // Back to the theme the shared profile had.
    await sidebar.changeTheme.click()
    await sidebar.themeChoice(themeBefore).click()
})

test('opening a second citation moves the focus there and leaves the first passage readable', async ({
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
    const firstQuote = await citedQuote(extensionDb, BEDSIDE_PASSAGE)
    const secondQuote = await citedQuote(extensionDb, REPRINT_PASSAGE)

    await extension.openWebsite(browser, PAGE)
    const host = new ExtensionHostPageObject(browser)
    const chat = await openCitedChat(browser, extension)
    await chat.openReference(BEDSIDE_PASSAGE)
    await expect
        .poll(async () =>
            (await passageMarks(host, firstQuote, secondQuote)).some(
                (mark) => mark.focused && mark.inView,
            ),
        )
        .toBe(true)
    const highlightHue = hue(
        (await passageMarks(host, firstQuote, secondQuote))[0]!.backgroundColor,
    )

    await chat.openReference(REPRINT_PASSAGE)

    // Visible: the second passage is in view and focused in its colours.
    await expect
        .poll(async () =>
            (await passageMarks(host, secondQuote, firstQuote)).some(
                (mark) => mark.focused && mark.inView,
            ),
        )
        .toBe(true)
    expectFocusedCitationColours(
        await passageMarks(host, secondQuote, firstQuote),
        highlightHue,
    )
    // The first passage is no longer focused and its text is readable on
    // the page's white background (the bug painted it white).
    expect(
        (await passageMarks(host, firstQuote, secondQuote)).some(
            (mark) => mark.focused,
        ),
    ).toBe(false)
    const firstColor = await host.textColorOf(BEDSIDE_SENTENCE)
    expect(firstColor).not.toBeNull()
    expect(contrast(firstColor!, 'rgb(255, 255, 255)')).toBeGreaterThanOrEqual(
        4.5,
    )
})
