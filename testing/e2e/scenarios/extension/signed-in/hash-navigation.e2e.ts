import { expect } from 'e2e'
import { test } from '../../../extension/fixtures.ts'
import { ExtensionHighlightTooltipPageObject } from '../../../page-objects/extension-highlight-tooltip-page-object.ts'
import { ExtensionHostPageObject } from '../../../page-objects/extension-host-page-object.ts'
import { ExtensionRibbonPageObject } from '../../../page-objects/extension-ribbon-page-object.ts'

// Every library entry of the account for this page, with or without a hash.
const SAVED_PAGES_SQL = `
    select ce.metadata->>'url' as url
    from user_content_entities uce
    join content_entities ce on ce.id = uce.content_id
    where uce.user_id = $1 and ce.metadata->>'url' like $2
      and coalesce(ce.metadata->>'unsaved', 'false') <> 'true'`

// The account's highlights on the page (by the page's URL without a hash).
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

test('after jumping to a section of the page, saving and highlighting still apply to the page itself', async ({
    browser,
    screen,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    // Observed 2026-12-08, open question for Oliver: after a jump to
    // "#examples" the save and the highlight go to a separate library page
    // ".../417#examples" (the fragment is kept in the saved URL), so the
    // bare page stays unsaved. Marked as failing until he decides whether a
    // section jump is the same page (this scenario) or a page of its own.
    test.fail(
        true,
        'a #section jump saves and highlights a separate "#section" page (open question)',
    )
    const pageUrl =
        'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/417'
    const savedParams = [signedInExtension.id, `${pageUrl}%`]
    const highlightParams = [signedInExtension.id, pageUrl]
    expect(await extensionDb.query(SAVED_PAGES_SQL, savedParams)).toHaveLength(
        0,
    )
    expect(
        await extensionDb.query(PAGE_HIGHLIGHTS_SQL, highlightParams),
    ).toHaveLength(0)

    await extension.openWebsite(browser, pageUrl)
    const host = new ExtensionHostPageObject(browser)
    const ribbon = new ExtensionRibbonPageObject(
        extension.inPage(browser),
        browser,
    )
    const tooltip = new ExtensionHighlightTooltipPageObject(
        extension.inPage(browser),
    )

    // The person jumps to "Examples" from the page's own table of contents.
    await screen
        .getByRole('link', { name: 'Examples', exact: true })
        .first()
        .tap()
    await browser.waitForURL(`${pageUrl}#examples`)

    // Memex is still there and saves the page, not a separate "#examples" page.
    await ribbon.open()
    await ribbon.savePage.tap()
    await expect(ribbon.saved).toBeVisible()
    await expect
        .poll(async () =>
            (
                await extensionDb.query<{ url: string }>(
                    SAVED_PAGES_SQL,
                    savedParams,
                )
            ).map((row) => row.url),
        )
        .toEqual([pageUrl])
    await ribbon.leave()

    // A highlight made in the jumped-to state belongs to the page.
    const selected = await host.dragSelectFirstLine(host.firstParagraph)
    expect(selected.trim().length).toBeGreaterThan(10)
    await tooltip.highlight.tap()
    await expect
        .poll(async () =>
            words((await host.highlights.allTextContents()).join('')),
        )
        .toBe(words(selected))
    await expect
        .poll(async () =>
            (
                await extensionDb.query<{ quote: string }>(
                    PAGE_HIGHLIGHTS_SQL,
                    highlightParams,
                )
            ).map((row) => row.quote),
        )
        .toEqual([selected])

    // Back to the top of the page: still saved, highlight still shown.
    await browser.back()
    await browser.waitForURL(pageUrl)
    await ribbon.open()
    await expect(ribbon.saved).toBeVisible()
    await expect(host.highlights.first()).toBeVisible()

    // Opening the page at the section address directly shows the same state.
    await extension.openWebsite(browser, `${pageUrl}#examples`)
    await ribbon.open()
    await expect(ribbon.saved).toBeVisible()
    await expect
        .poll(async () =>
            words((await host.highlights.allTextContents()).join('')),
        )
        .toBe(words(selected))
    expect(await extensionDb.query(SAVED_PAGES_SQL, savedParams)).toHaveLength(
        1,
    )
})
