import { expect } from 'e2e'
import { test } from '../../../extension/fixtures.ts'
import { ExtensionHighlightTooltipPageObject } from '../../../page-objects/extension-highlight-tooltip-page-object.ts'
import { ExtensionHostPageObject } from '../../../page-objects/extension-host-page-object.ts'
import { ExtensionRibbonPageObject } from '../../../page-objects/extension-ribbon-page-object.ts'

// The account's highlights on a page, by their quote (the highlighted words).
const PAGE_HIGHLIGHTS_SQL = `
    select selector.metadata->>'quote' as quote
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

/** Highlight marks split at inline elements; compare their words only. */
const words = (text: string) => text.replace(/\s+/g, '')

test('with the auto-highlighter on, a selection becomes a highlight by itself; turned off, a selection only shows the toolbar', async ({
    browser,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    const pageUrl =
        'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/409'
    const params = [signedInExtension.id, pageUrl]
    const quotes = async () =>
        (
            await extensionDb.query<{ quote: string }>(
                PAGE_HIGHLIGHTS_SQL,
                params,
            )
        ).map((row) => row.quote)
    expect(await quotes()).toEqual([])

    await extension.openWebsite(browser, pageUrl)
    const host = new ExtensionHostPageObject(browser)
    const ribbon = new ExtensionRibbonPageObject(
        extension.inPage(browser),
        browser,
    )
    const tooltip = new ExtensionHighlightTooltipPageObject(
        extension.inPage(browser),
    )

    // Turn it on (Alt+H, H with nothing selected): the ribbon shows its switch.
    await ribbon.toggleAutoHighlighterByShortcut()
    await ribbon.openAutoHighlighterControls()
    await expect(ribbon.deactivateAutoHighlighter).toBeChecked()
    await ribbon.leave()

    // A selection is highlighted without pressing anything else.
    const first = await host.dragSelectFirstLine(host.paragraph(0))
    expect(first.trim().length).toBeGreaterThan(10)
    await expect(host.highlights.first()).toBeVisible()
    await expect
        .poll(async () =>
            words((await host.highlights.allTextContents()).join('')),
        )
        .toBe(words(first))
    await expect.poll(quotes, { timeout: 15_000 }).toEqual([first])

    // Turn it off with its switch: the next selection only shows the toolbar.
    await ribbon.openAutoHighlighterControls()
    await ribbon.deactivateAutoHighlighter.tap()
    await expect(ribbon.deactivateAutoHighlighter).toBeHidden()
    await ribbon.leave()
    const second = await host.dragSelectFirstLine(host.paragraph(1), 300)
    expect(second.trim().length).toBeGreaterThan(10)
    await expect(tooltip.highlight).toBeVisible()
    await expect
        .poll(async () =>
            words((await host.highlights.allTextContents()).join('')),
        )
        .toBe(words(first))
    expect(await quotes()).toEqual([first])
})
