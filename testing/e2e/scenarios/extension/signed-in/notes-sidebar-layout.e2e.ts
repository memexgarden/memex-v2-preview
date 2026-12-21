import { expect } from 'e2e'
import { test } from '../../../extension/fixtures.ts'
import { ExtensionHighlightTooltipPageObject } from '../../../page-objects/extension-highlight-tooltip-page-object.ts'
import { ExtensionHostPageObject } from '../../../page-objects/extension-host-page-object.ts'
import { ExtensionSidebarPageObject } from '../../../page-objects/extension-sidebar-page-object.ts'

const PAGE =
    'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/431'

const PAGE_HIGHLIGHTS_SQL = `
    select annotation.id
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

test('the notes sidebar header spans its width and a note quote starts right after its colour bar', async ({
    browser,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    const params = [signedInExtension.id, PAGE]
    expect(await extensionDb.query(PAGE_HIGHLIGHTS_SQL, params)).toHaveLength(0)

    // Prerequisite: a highlight on the page, made the usual way, so the
    // notes list shows a note with a quote.
    await extension.openWebsite(browser, PAGE)
    const host = new ExtensionHostPageObject(browser)
    const tooltip = new ExtensionHighlightTooltipPageObject(
        extension.inPage(browser),
    )
    const selected = (
        await host.dragSelectFirstLine(host.firstParagraph, 300)
    ).trim()
    expect(selected.length).toBeGreaterThan(10)
    await tooltip.highlight.tap()
    await expect
        .poll(
            async () =>
                (await extensionDb.query(PAGE_HIGHLIGHTS_SQL, params)).length,
        )
        .toBe(1)
    await browser.keyboard.press('Escape')
    const quoteStart = selected.slice(0, 12)

    // The action: open the page's notes.
    await browser.keyboard.press('Alt+n')
    const sidebar = new ExtensionSidebarPageObject(extension.inPage(browser))
    await expect(sidebar.showNotes).toHaveAttribute('aria-pressed', 'true')
    await expect(sidebar.note(quoteStart)).toBeVisible()
    await expect(sidebar.notesTitle).toBeVisible()
    await expect(sidebar.exportNotes).toBeVisible()

    // The header's title and "Export" sit at the edges of the notes below,
    // not pushed towards the middle.
    const insets = await sidebar.headerInsets(quoteStart)
    expect(Math.abs(insets.title)).toBeLessThanOrEqual(16)
    expect(Math.abs(insets.export)).toBeLessThanOrEqual(16)

    // The quote's colour bar is flush with the quote box's left edge: the
    // words start one bar and one gap (4 + 12 px) after it.
    const quoteInset = await sidebar.quoteTextInset(quoteStart)
    expect(quoteInset).toBeGreaterThan(4)
    expect(quoteInset).toBeLessThanOrEqual(16)
})
