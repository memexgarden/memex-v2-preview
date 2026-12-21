import type { Browser } from '@e2e-dev/web'
import { expect } from 'e2e'
import { test, type ExtensionTestUser } from '../../../extension/fixtures.ts'
import type { ExtensionHarness } from '../../../extension/helpers.ts'
import { highlightTextOnPageAsAccount } from '../../../extension/highlight-fixtures.ts'
import { ExtensionHighlightTooltipPageObject } from '../../../page-objects/extension-highlight-tooltip-page-object.ts'
import {
    ExtensionHostPageObject,
    type HighlightMarkBox,
} from '../../../page-objects/extension-host-page-object.ts'

// The first paragraph runs through inline code and two links, so a highlight
// of it is painted in several marks (one per text piece).
const PAGE =
    'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/429'
const PARAGRAPH = 'Too Many Requests'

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

/** Highlight marks split at inline elements; compare their words only. */
const words = (text: string) => text.replace(/\s+/g, '')

/**
 * A selected highlight keeps the shape it had before: each mark keeps its
 * line and its height, no mark gets an outline or an underline, and the
 * whole passage is filled in one colour.
 */
function expectSameShapeWhenSelected(
    before: HighlightMarkBox[],
    selected: HighlightMarkBox[],
): void {
    expect(selected.map((mark) => mark.text)).toEqual(
        before.map((mark) => mark.text),
    )
    selected.forEach((mark, index) => {
        expect(mark.focused).toBe(true)
        expect(Math.abs(mark.top - before[index]!.top)).toBeLessThan(0.5)
        expect(Math.abs(mark.height - before[index]!.height)).toBeLessThan(0.5)
        expect(mark.outlineWidth).toBe(0)
        expect(mark.borderBottomWidth).toBe(0)
        // Linked words keep their link colour, not the fill's.
        if (mark.inLink) expect(mark.color).not.toBe(mark.backgroundColor)
    })
    expect(new Set(selected.map((mark) => mark.backgroundColor)).size).toBe(1)
    expect(selected[0]!.backgroundColor).not.toBe(before[0]!.backgroundColor)
}

test('a selected highlight that runs through links and code keeps the height and line of every part, in one colour', async ({
    browser,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    const params = [signedInExtension.id, PAGE]
    expect(await extensionDb.query(PAGE_HIGHLIGHTS_SQL, params)).toHaveLength(0)

    // Prerequisite: a highlight across the code and the first link, made the
    // usual way.
    await extension.openWebsite(browser, PAGE)
    const host = new ExtensionHostPageObject(browser)
    const tooltip = new ExtensionHighlightTooltipPageObject(
        extension.inPage(browser),
    )
    const selected = await host.dragSelectFirstLine(
        host.paragraphWith(PARAGRAPH),
        700,
    )
    expect(selected).toContain('client error response')
    await tooltip.highlight.tap()
    await expect
        .poll(async () =>
            words((await host.highlights.allTextContents()).join('')),
        )
        .toBe(words(selected))
    await expect
        .poll(
            async () =>
                (await extensionDb.query(PAGE_HIGHLIGHTS_SQL, params)).length,
        )
        .toBe(1)
    await browser.keyboard.press('Escape')
    await expect(tooltip.toolbar).toBeHidden()
    const before = await host.highlightMarkBoxes()
    expect(before.some((mark) => mark.inLink)).toBe(true)
    expect(before.some((mark) => !mark.inLink)).toBe(true)

    // The action: click the highlight (on words outside the link, which
    // would open the link).
    await host.clickHighlight('status code')
    await expect
        .poll(async () =>
            (await host.highlightMarkBoxes()).every((mark) => mark.focused),
        )
        .toBe(true)

    expectSameShapeWhenSelected(before, await host.highlightMarkBoxes())
})

test('a selected highlight that wraps onto a second line keeps the height and line of every part', async ({
    browser,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    const pageUrl =
        'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/413'
    const params = [signedInExtension.id, pageUrl]
    expect(await extensionDb.query(PAGE_HIGHLIGHTS_SQL, params)).toHaveLength(0)

    await extension.openWebsite(browser, pageUrl)
    const host = new ExtensionHostPageObject(browser)
    const tooltip = new ExtensionHighlightTooltipPageObject(
        extension.inPage(browser),
    )
    const selected = await host.dragSelectIntoSecondLine('Content Too Large')
    expect(selected).toContain('client error response')
    await tooltip.highlight.tap()
    await expect
        .poll(async () =>
            words((await host.highlights.allTextContents()).join('')),
        )
        .toBe(words(selected))
    await expect
        .poll(
            async () =>
                (await extensionDb.query(PAGE_HIGHLIGHTS_SQL, params)).length,
        )
        .toBe(1)
    await browser.keyboard.press('Escape')
    await expect(tooltip.toolbar).toBeHidden()
    const before = await host.highlightMarkBoxes()
    // The passage is painted on more than one line.
    const top = Math.min(...before.map((mark) => mark.top))
    const bottom = Math.max(...before.map((mark) => mark.top + mark.height))
    const lineHeight = Math.min(...before.map((mark) => mark.height))
    expect(bottom - top).toBeGreaterThan(1.5 * lineHeight)

    await host.clickHighlight('status code')
    await expect
        .poll(async () =>
            (await host.highlightMarkBoxes()).every((mark) => mark.focused),
        )
        .toBe(true)

    expectSameShapeWhenSelected(before, await host.highlightMarkBoxes())
})

// The account's colour of each text highlight on a page (see
// highlight-colour-and-delete.e2e.ts): its own library row's colour, else the
// shared selector's.
const PAGE_HIGHLIGHT_COLORS_SQL = `
    select selector.id,
           coalesce(
               library.highlight_color,
               (selector.metadata->>'color')::int
           ) as color
    from content_entities annotation
    join content_entities_relationships ref
      on ref.source_id = annotation.id and ref.relationship_type = 'reference'
    join content_entities selector
      on selector.id = ref.target_id
     and selector.type = 'selector'
     and selector.metadata->>'selector_type' = 'text_selector'
    left join user_content_entities library
      on library.user_id = annotation.user_id
     and library.content_id = selector.id
    join content_entities page
      on page.id = (selector.metadata->>'target_id')::uuid
    where annotation.type = 'annotation'
      and annotation.user_id = $1
      and page.metadata->>'url' = $2`

/**
 * Opens `pageUrl` with its first paragraph highlighted in the default colour
 * for the signed-in account, saved through the app's API (prerequisite).
 */
async function openWithFirstParagraphHighlighted(
    browser: Browser,
    extension: ExtensionHarness,
    user: ExtensionTestUser,
    pageUrl: string,
) {
    await extension.openWebsite(browser, pageUrl)
    const host = new ExtensionHostPageObject(browser)
    const quote = (await host.firstParagraph.textContent()) ?? ''
    expect(words(quote).length).toBeGreaterThan(10)
    const saved = await highlightTextOnPageAsAccount(
        extension.namespace,
        user,
        { url: pageUrl, quote },
    )
    await extension.openWebsite(browser, pageUrl)
    await expect
        .poll(async () =>
            words((await host.highlights.allTextContents()).join('')),
        )
        .toBe(words(quote))
    return { host, selectorId: saved.selectorId }
}

test('a selected highlight whose colour is changed from its toolbar stays selected, in the selected fill of the new colour', async ({
    browser,
    extension,
    signedInExtension,
    extensionDb,
    evidence,
}) => {
    const pageUrl =
        'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/415'
    const params = [signedInExtension.id, pageUrl]
    expect(
        await extensionDb.query(PAGE_HIGHLIGHT_COLORS_SQL, params),
    ).toHaveLength(0)

    const { host, selectorId } = await openWithFirstParagraphHighlighted(
        browser,
        extension,
        signedInExtension,
        pageUrl,
    )
    const tooltip = new ExtensionHighlightTooltipPageObject(
        extension.inPage(browser),
    )
    const plainOldColour = (await host.highlightMarkBoxes())[0]!.backgroundColor

    await host.highlights.first().tap()
    await expect
        .poll(async () =>
            (await host.highlightMarkBoxes()).every((mark) => mark.focused),
        )
        .toBe(true)
    const selectedFill = (await host.highlightMarkBoxes())[0]!.backgroundColor

    await expect(tooltip.colors).toBeVisible()
    await tooltip.colors.tap()
    await tooltip.colorOption('Green').tap()

    await expect
        .poll(async () =>
            [selectedFill, plainOldColour].includes(
                (await host.highlightMarkBoxes())[0]!.backgroundColor,
            ),
        )
        .toBe(false)
    await evidence.capture(
        'selected-highlight-after-colour-change',
        host.firstParagraph,
        {
            measure: {
                highlight: host.highlights.first(),
                toolbar: tooltip.toolbar,
            },
        },
    )
    const afterChange = await host.highlightMarkBoxes()
    expect(afterChange.every((mark) => mark.focused)).toBe(true)
    await expect
        .poll(async () =>
            (
                await extensionDb.query<{ id: string; color: number }>(
                    PAGE_HIGHLIGHT_COLORS_SQL,
                    params,
                )
            ).map((row) => [row.id, row.color]),
        )
        .toEqual([[selectorId, 2]])

    // Unselected, the highlight shows the plain new colour; the selected
    // fill after the change is the stronger one, not that plain colour.
    await host.mainHeading.tap()
    await expect
        .poll(async () =>
            (await host.highlightMarkBoxes()).some((mark) => mark.focused),
        )
        .toBe(false)
    const plainNewColour = (await host.highlightMarkBoxes())[0]!.backgroundColor
    expect(afterChange[0]!.backgroundColor).not.toBe(plainNewColour)

    // Selecting the green highlight again paints the same fill as after the
    // change.
    await host.highlights.first().tap()
    await expect
        .poll(async () =>
            (await host.highlightMarkBoxes()).every((mark) => mark.focused),
        )
        .toBe(true)
    expect(
        (await host.highlightMarkBoxes()).map((mark) => mark.backgroundColor),
    ).toEqual(afterChange.map((mark) => mark.backgroundColor))
})

test('a selected highlight is deselected by a click elsewhere on the page', async ({
    browser,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    const pageUrl =
        'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/416'
    const params = [signedInExtension.id, pageUrl]
    expect(await extensionDb.query(PAGE_HIGHLIGHTS_SQL, params)).toHaveLength(0)

    const { host } = await openWithFirstParagraphHighlighted(
        browser,
        extension,
        signedInExtension,
        pageUrl,
    )
    const tooltip = new ExtensionHighlightTooltipPageObject(
        extension.inPage(browser),
    )
    await host.highlights.first().tap()
    await expect
        .poll(async () =>
            (await host.highlightMarkBoxes()).every((mark) => mark.focused),
        )
        .toBe(true)
    await expect(tooltip.colors).toBeVisible()

    await host.mainHeading.tap()

    await expect
        .poll(async () =>
            (await host.highlightMarkBoxes()).some((mark) => mark.focused),
        )
        .toBe(false)
})

// Mozilla's PDF.js demo viewer: a web page that draws a PDF (the TraceMonkey
// paper) on page canvases under a transparent text layer, so the extension
// paints its highlights as shapes over the canvas.
const PDFJS_VIEWER = 'https://mozilla.github.io/pdf.js/web/viewer.html'
const PDF_TITLE = 'Trace-based Just-in-Time Type Specialization for Dynamic'

test('a selected PDF highlight whose colour is changed from its toolbar stays selected, in the selected fill of the new colour', async ({
    browser,
    extension,
    signedInExtension,
    extensionDb,
    evidence,
}) => {
    const params = [signedInExtension.id, PDFJS_VIEWER]
    expect(
        await extensionDb.query(PAGE_HIGHLIGHT_COLORS_SQL, params),
    ).toHaveLength(0)

    await extension.openWebsite(browser, PDFJS_VIEWER)
    const host = new ExtensionHostPageObject(browser)
    const title = host.textOnPage(PDF_TITLE)
    await expect(title).toBeVisible({ timeout: 30_000 })
    const { selectorId } = await highlightTextOnPageAsAccount(
        extension.namespace,
        signedInExtension,
        { url: PDFJS_VIEWER, quote: PDF_TITLE },
    )
    await extension.openWebsite(browser, PDFJS_VIEWER)
    await expect
        .poll(async () =>
            words((await host.highlights.allTextContents()).join('')),
        )
        .toBe(words(PDF_TITLE))
    await expect
        .poll(async () => (await host.pdfHighlightShapes()).length)
        .toBeGreaterThan(0)
    const plainOldColour = (await host.pdfHighlightShapes())[0]!.fill
    const tooltip = new ExtensionHighlightTooltipPageObject(
        extension.inPage(browser),
    )

    await host.highlights.first().tap()
    await expect
        .poll(async () =>
            (await host.pdfHighlightShapes()).every(
                (shape) => shape.selectedFill != null,
            ),
        )
        .toBe(true)
    const selectedFill = (await host.pdfHighlightShapes())[0]!.selectedFill

    await expect(tooltip.colors).toBeVisible()
    await tooltip.colors.tap()
    await tooltip.colorOption('Green').tap()

    // Visible: the shape took the new colour, and its selected copy stays,
    // in a fill that is neither the old selected fill nor the plain colour.
    await expect
        .poll(async () => (await host.pdfHighlightShapes())[0]!.fill)
        .not.toBe(plainOldColour)
    await evidence.capture(
        'selected-pdf-highlight-after-colour-change',
        title,
        {
            measure: {
                highlight: host.highlights.first(),
                toolbar: tooltip.toolbar,
            },
        },
    )
    const afterChange = await host.pdfHighlightShapes()
    expect(afterChange.every((shape) => shape.selectedFill != null)).toBe(true)
    expect(afterChange[0]!.selectedFill).not.toBe(selectedFill)
    expect(afterChange[0]!.selectedFill).not.toBe(afterChange[0]!.fill)
    await expect
        .poll(async () =>
            (
                await extensionDb.query<{ id: string; color: number }>(
                    PAGE_HIGHLIGHT_COLORS_SQL,
                    params,
                )
            ).map((row) => [row.id, row.color]),
        )
        .toEqual([[selectorId, 2]])

    // Selected again after a click elsewhere, it paints the same fill as
    // right after the change.
    await host.textOnPage('Andreas Gal').tap()
    await expect
        .poll(async () =>
            (await host.pdfHighlightShapes()).some(
                (shape) => shape.selectedFill != null,
            ),
        )
        .toBe(false)
    await host.highlights.first().tap()
    await expect
        .poll(async () =>
            (await host.pdfHighlightShapes()).map(
                (shape) => shape.selectedFill,
            ),
        )
        .toEqual(afterChange.map((shape) => shape.selectedFill))
})
