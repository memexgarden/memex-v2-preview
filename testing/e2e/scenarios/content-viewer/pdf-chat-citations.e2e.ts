import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { createCitedPdfChatThread, signIn, test } from '../../fixtures.ts'
import { AskChatPageObject } from '../../page-objects/ask-chat-page-object.ts'
import { ViewerPageObject } from '../../page-objects/viewer-page-object.ts'

// A real chat from production (testing/e2e/captures/agent-chat-cited-pdf-turn.json)
// whose answer cites passages of the Great Founder Theory PDF. A citation
// stores only its passage's text and pages; opening it must find the
// passage in the PDF and scroll there.
const PDF_PAGES = 183
const CHAT_TITLE =
    'Summarize the key ideas of this page in a clear and concise bullet list.'

describe('open AI chat citations in the PDF reader', () => {
    test(
        'opening a citation moves the reader to its passage, also one that runs across a page break',
        { timeout: 300_000 },
        async ({ app, browser, screen, accounts }) => {
            const account = await accounts.create()
            const thread = await createCitedPdfChatThread(account)
            await signIn(app, browser, account)
            const viewer = new ViewerPageObject(app, screen, browser)
            await viewer.open(thread.pdfId)
            await expect(viewer.pageCount(PDF_PAGES)).toBeVisible({
                timeout: 90_000,
            })
            await expect(viewer.pdfPageField).toHaveValue('1')

            const chat = new AskChatPageObject(app, screen, browser)
            await viewer
                .sidebarActionButton('Ask AI')
                .click({ modifiers: ['Shift'] })
            await chat.historyButton.click()
            // The reader's history names each chat after its source first.
            await chat.sourceHistoryThread(thread.pdfTitle, CHAT_TITLE).click()

            // Citation 2: one page (156), far from the first page.
            // Citation 3: from page 97 across the break to page 98.
            // Citation 4: back towards the start (page 9).
            const cases = [
                { citation: 2, passage: thread.citedPassages[1]! },
                { citation: 3, passage: thread.citedPassages[2]! },
                { citation: 4, passage: thread.citedPassages[3]! },
            ]
            expect(cases.map((c) => c.passage.pageStart)).toEqual([156, 97, 9])
            expect(cases[1]!.passage.pageEnd).toBe(98)

            for (const { citation, passage } of cases) {
                await chat.citation(citation).click()

                // Visible: the reader moves to the page the passage starts on.
                // (Its highlight has no accessible handle, and EmbedPDF paints
                // pages in tiles with no signal when done, so a screenshot of
                // it is not stable.)
                await expect(viewer.pdfPageField).toHaveValue(
                    String(passage.pageStart),
                    { timeout: 15_000 },
                )
            }
        },
    )
})
