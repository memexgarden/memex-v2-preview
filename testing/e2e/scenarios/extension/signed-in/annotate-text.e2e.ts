import { expect } from 'e2e'
import { test } from '../../../extension/fixtures.ts'
import { openRibbon } from '../../../extension/helpers.ts'
import { ExtensionHighlightTooltipPageObject } from '../../../page-objects/extension-highlight-tooltip-page-object.ts'
import { ExtensionHostPageObject } from '../../../page-objects/extension-host-page-object.ts'
import { ExtensionSidebarPageObject } from '../../../page-objects/extension-sidebar-page-object.ts'

// Notes by the account on the page that quote a passage: the annotation's
// text and the quote of the text selector it references.
const PAGE_NOTES_SQL = `
    select annotation.id,
           annotation.metadata->>'text' as text,
           selector.metadata->>'quote' as quote
    from content_entities annotation
    join content_entities_relationships ref
      on ref.source_id = annotation.id and ref.relationship_type = 'reference'
    join content_entities selector
      on selector.id = ref.target_id
     and selector.type = 'selector'
     and selector.metadata->>'selector_type' = 'text_selector'
    join content_entities page
      on page.id = (selector.metadata->>'target_id')::uuid
    where annotation.type = 'annotation'
      and annotation.user_id = $1
      and page.metadata->>'url' = $2`

const words = (text: string) => text.replace(/\s+/g, '')

for (const variant of [
    {
        how: 'the selection toolbar',
        pageUrl:
            'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/203',
    },
    {
        how: 'the Alt+A shortcut',
        pageUrl:
            'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/205',
    },
]) {
    test(`a person writes a note on a selected passage with ${variant.how}`, async ({
        browser,
        extension,
        signedInExtension,
        extensionDb,
    }) => {
        const { pageUrl } = variant
        const params = [signedInExtension.id, pageUrl]
        expect(await extensionDb.query(PAGE_NOTES_SQL, params)).toHaveLength(0)

        await extension.openWebsite(browser, pageUrl)
        const noteText = await browser.title()
        const host = new ExtensionHostPageObject(browser)
        const tooltip = new ExtensionHighlightTooltipPageObject(
            extension.inPage(browser),
        )
        const sidebar = new ExtensionSidebarPageObject(
            extension.inPage(browser),
        )
        const selected = await host.dragSelectFirstLine(host.firstParagraph)
        expect(selected.trim().length).toBeGreaterThan(10)
        if (variant.how === 'the selection toolbar') {
            await expect(tooltip.toolbar).toBeVisible()
            await tooltip.note.tap()
        } else {
            await browser.keyboard.press('Alt+a')
        }

        // The note editor opens in the sidebar, quoting the passage.
        await expect(sidebar.noteEditor).toBeVisible()
        await expect(sidebar.noteEditor).toContainText(
            selected.trim().slice(0, 20),
        )
        await sidebar.writeAndSaveNote(noteText)

        // Visible: the note is listed with its text, the passage is highlighted.
        await expect(sidebar.note(noteText)).toBeVisible()
        await expect(host.highlights.first()).toBeVisible()

        // Persisted: one note on this page, quoting the selection, with the text.
        await expect
            .poll(async () => {
                const rows = await extensionDb.query<{
                    text: string | null
                    quote: string
                }>(PAGE_NOTES_SQL, params)
                return rows.map((row) => ({
                    quote: words(row.quote),
                    hasText: (row.text ?? '').includes(noteText),
                }))
            })
            .toEqual([{ quote: words(selected), hasText: true }])

        // After a reload the page shows the note count and the highlight.
        await extension.openWebsite(browser, pageUrl)
        await expect(host.highlights.first()).toBeVisible()
        const ribbon = await openRibbon(browser, extension)
        await expect(ribbon.notesWithCount(1)).toBeVisible()
        await ribbon.notesWithCount(1).tap()
        await expect(sidebar.note(noteText)).toBeVisible()
    })
}
