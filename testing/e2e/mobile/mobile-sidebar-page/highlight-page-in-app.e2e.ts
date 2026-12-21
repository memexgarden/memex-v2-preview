// Workflow: highlight-and-annotate-page-in-app (testing/e2e/coverage-plan/mobile.md).
import { describe } from '@e2e-dev/mobile'
import { expect } from 'e2e'
import { launchSignedIn, savePage, test } from '../fixtures.ts'
import { InAppBrowserPageObject } from '../../page-objects/mobile/in-app-browser-page-object.ts'
import { MobileDashboardPageObject } from '../../page-objects/mobile/mobile-dashboard-page-object.ts'

const ARTICLE_URL = 'https://en.wikipedia.org/wiki/Photosynthesis'
// A run of plain text (no link) in the live article's lead sentence, high
// enough on a phone screen to sit above the Memex footer.
const LEAD_TEXT = ', such as most'

interface EntityRow {
    id: string
    type: string
    metadata: Record<string, unknown>
}

interface RelationshipRow {
    source_id: string
    target_id: string
}

/** Every string value in a JSON tree. */
function strings(value: unknown): string[] {
    if (typeof value === 'string') return [value]
    if (Array.isArray(value)) return value.flatMap(strings)
    if (value && typeof value === 'object')
        return Object.values(value).flatMap(strings)
    return []
}

describe('highlight a page in the in-app browser', () => {
    test('a long-press selection saved as a highlight is listed in Notes, stored for the page, and still there after reopening', async ({
        app,
        device,
        screen,
        accounts,
        backend,
    }) => {
        const account = await accounts.create()
        const saved = await savePage(account, ARTICLE_URL)
        if (!saved.title)
            throw new Error(`${ARTICLE_URL} was saved without a title.`)
        const dashboard = new MobileDashboardPageObject(screen)
        const browser = new InAppBrowserPageObject(screen, device)
        await launchSignedIn(app, device, screen, account)
        await dashboard.openInAppBrowser(saved.title)
        await expect(browser.pageText(LEAD_TEXT)).toBeVisible({
            timeout: 60_000,
        })
        const annotationsBefore = await backend.rows<EntityRow>(
            account,
            'content_entities',
            {
                type: 'eq.annotation',
            },
        )

        await browser.selectWordIn(LEAD_TEXT)
        await expect(browser.highlightButton).toBeVisible()
        // Allow one line, the gap and half a toolbar, but reject a docked toolbar.
        await expect
            .poll(() => browser.selectionDistance(LEAD_TEXT))
            .toBeLessThan(64)
        await browser.highlightButton.tap()

        // Persisted: exactly one new annotation, linked to this page.
        let annotation: EntityRow | undefined
        await expect
            .poll(
                async () => {
                    const rows = await backend.rows<EntityRow>(
                        account,
                        'content_entities',
                        {
                            type: 'eq.annotation',
                        },
                    )
                    const known = new Set(
                        annotationsBefore.map((row) => row.id),
                    )
                    const created = rows.filter((row) => !known.has(row.id))
                    annotation = created[0]
                    return created.length
                },
                { timeout: 30_000 },
            )
            .toBe(1)
        const links = await backend.rows<RelationshipRow>(
            account,
            'content_entities_relationships',
            { source_id: `eq.${annotation!.id}` },
        )
        expect(links.map((link) => link.target_id)).toContain(saved.id)
        // The quote lives on the text selector the annotation references.
        const selectorIds = links
            .map((link) => link.target_id)
            .filter((id) => id !== saved.id)
        expect(selectorIds).toHaveLength(1)
        const [selector] = await backend.rows<EntityRow>(
            account,
            'content_entities',
            {
                id: `eq.${selectorIds[0]}`,
            },
        )
        // The quote is a word the reader selected in the live text.
        const words = LEAD_TEXT.split(/[^\p{L}]+/u).filter(Boolean)
        const quote = strings(selector!.metadata).find((value) =>
            words.includes(value.trim()),
        )
        expect(
            quote,
            `selector metadata: ${JSON.stringify(selector!.metadata)}`,
        ).toBeDefined()

        // Visible: the highlight is listed in Notes with its quote.
        await browser.notesButton.tap()
        await expect(browser.textReferenceButtons).toHaveCount(1)
        await expect(browser.notesQuote(quote!.trim())).toBeVisible()

        // Reopen: the stored highlight comes back with the page.
        // Close the open Notes panel first, then leave the page.
        await browser.closeSidebarPanel()
        await expect(browser.textReferenceButtons).toHaveCount(0, {
            timeout: 30_000,
        })
        await expect(browser.page(saved.title)).toBeVisible()
        await browser.backButton.tap()
        await expect(browser.page(saved.title)).toBeHidden({ timeout: 30_000 })
        await expect(dashboard.visibleResultTitle(saved.title)).toBeVisible()
        await dashboard.visibleResultTitle(saved.title).tap()
        await dashboard.annotateAction.tap()
        await expect(browser.pageText(LEAD_TEXT)).toBeVisible({
            timeout: 60_000,
        })
        await browser.notesButton.tap()
        await expect(browser.textReferenceButtons).toHaveCount(1)
        await expect(browser.notesQuote(quote!.trim())).toBeVisible()
    })
})
