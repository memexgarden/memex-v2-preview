import { expect } from 'e2e'
import {
    createExtensionTestAccount,
    highlightPassageAsAccount,
    readPageHighlightColorForAccount,
    test,
} from '../../../extension/fixtures.ts'
import { ExtensionHighlightTooltipPageObject } from '../../../page-objects/extension-highlight-tooltip-page-object.ts'
import { ExtensionHostPageObject } from '../../../page-objects/extension-host-page-object.ts'

// The account's text highlights on a page: the selector its highlight
// annotation references, the account's colour for it and its quote (the
// highlighted words). Text selectors are shared by everyone who highlights
// the same passage; each account's colour is on its own library row and the
// shared row's colour applies only when the account has none.
const PAGE_SELECTORS_SQL = `
    select selector.id,
           selector.metadata->>'quote' as quote,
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

const PAGE_SELECTOR_DETAILS_SQL = `
    select selector.id,
           selector.external_id,
           page.id as page_id,
           selector.metadata->>'quote' as quote,
           selector.metadata->>'prefix' as prefix,
           selector.metadata->>'suffix' as suffix,
           (selector.metadata->>'start')::int as start,
           (selector.metadata->>'end')::int as "end"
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

type SelectorRow = { id: string; quote: string; color: number }
type SelectorDetailRow = {
    id: string
    external_id: string
    page_id: string
    quote: string
    prefix: string | null
    suffix: string | null
    start: number | null
    end: number | null
}

const STATUS_PAGES =
    'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status'

/** Highlight marks split at inline elements; compare their words only. */
const words = (text: string) => text.replace(/\s+/g, '')

test('a person changes the colour of a highlight and the new colour is kept after a reload', async ({
    browser,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    const pageUrl = `${STATUS_PAGES}/404`
    const params = [signedInExtension.id, pageUrl]
    expect(await extensionDb.query(PAGE_SELECTORS_SQL, params)).toHaveLength(0)

    // Prerequisite: a highlight on the page, made the usual way.
    await extension.openWebsite(browser, pageUrl)
    const host = new ExtensionHostPageObject(browser)
    const tooltip = new ExtensionHighlightTooltipPageObject(
        extension.inPage(browser),
    )
    const selected = await host.dragSelectFirstLine(host.firstParagraph)
    expect(selected.trim().length).toBeGreaterThan(10)
    await tooltip.highlight.tap()
    await expect
        .poll(async () =>
            (
                await extensionDb.query<SelectorRow>(PAGE_SELECTORS_SQL, params)
            ).map((row) => row.quote),
        )
        .toEqual([selected])
    const [created] = await extensionDb.query<SelectorRow>(
        PAGE_SELECTORS_SQL,
        params,
    )
    expect(created!.color).not.toBe(2)
    const before = await host.firstHighlightBackground()

    // The action: click the highlight, open its colours, pick "Green".
    await browser.keyboard.press('Escape')
    await expect(tooltip.toolbar).toBeHidden()
    await host.highlights.first().tap()
    await expect(tooltip.colors).toBeVisible()
    await tooltip.colors.tap()
    await tooltip.colorOption('Green').tap()

    // Visible: the mark is painted in another colour.
    await expect.poll(() => host.firstHighlightBackground()).not.toBe(before)
    const after = await host.firstHighlightBackground()
    // Persisted: the same highlight now has the second colour (Green).
    await expect
        .poll(async () =>
            (
                await extensionDb.query<SelectorRow>(PAGE_SELECTORS_SQL, params)
            ).map((row) => [row.id, row.color]),
        )
        .toEqual([[created!.id, 2]])

    // After a reload the highlight comes back in the new colour.
    await extension.openWebsite(browser, pageUrl)
    await expect.poll(() => host.firstHighlightBackground()).toBe(after)
})

test('a second account highlighting the same passage still gets the default colour after the first account changed theirs', async ({
    browser,
    extension,
    extensionNamespace,
    signedInExtension,
    extensionDb,
}) => {
    // A page no other signed-in scenario highlights (auto-highlighter uses
    // 409), so this account has no selector on it yet.
    const pageUrl = `${STATUS_PAGES}/410`
    const params = [signedInExtension.id, pageUrl]
    expect(await extensionDb.query(PAGE_SELECTORS_SQL, params)).toHaveLength(0)

    // First account: highlight a passage through the extension UI, then change
    // its colour to Green (2).
    await extension.openWebsite(browser, pageUrl)
    const pageTitle = await browser.title()
    const host = new ExtensionHostPageObject(browser)
    const tooltip = new ExtensionHighlightTooltipPageObject(
        extension.inPage(browser),
    )
    const selected = await host.dragSelectFirstLine(host.firstParagraph)
    expect(selected.trim().length).toBeGreaterThan(10)
    await tooltip.highlight.tap()
    await expect
        .poll(async () =>
            (
                await extensionDb.query<SelectorRow>(PAGE_SELECTORS_SQL, params)
            ).map((row) => row.quote),
        )
        .toEqual([selected])
    const [created] = await extensionDb.query<SelectorDetailRow>(
        PAGE_SELECTOR_DETAILS_SQL,
        params,
    )
    const before = await host.firstHighlightBackground()

    await browser.keyboard.press('Escape')
    await expect(tooltip.toolbar).toBeHidden()
    await host.highlights.first().tap()
    await expect(tooltip.colors).toBeVisible()
    await tooltip.colors.tap()
    await tooltip.colorOption('Green').tap()

    await expect.poll(() => host.firstHighlightBackground()).not.toBe(before)
    const greenBg = await host.firstHighlightBackground()
    await expect
        .poll(async () =>
            readPageHighlightColorForAccount(
                extensionNamespace,
                signedInExtension,
                {
                    pageId: created!.page_id,
                    selectorId: created!.id,
                },
            ),
        )
        .toBe(2)

    // Second account: highlight the exact same passage with the default colour.
    const secondAccount = await createExtensionTestAccount(extensionNamespace)
    const secondHighlight = await highlightPassageAsAccount(
        extensionNamespace,
        secondAccount,
        {
            pageId: created!.page_id,
            pageUrl,
            pageTitle,
            selector: {
                id: created!.id,
                externalId: created!.external_id,
                quote: created!.quote,
                prefix: created!.prefix,
                suffix: created!.suffix,
                start: created!.start,
                end: created!.end,
                color: 1,
            },
        },
    )
    // Shared selector dedup stays intact across accounts.
    expect(secondHighlight.selectorId).toBe(created!.id)

    // Cross-user isolation: second account gets default colour (1), while
    // first account keeps Green (2) in storage, RPC, and after reload.
    await expect
        .poll(async () =>
            readPageHighlightColorForAccount(
                extensionNamespace,
                secondAccount,
                {
                    pageId: created!.page_id,
                    selectorId: created!.id,
                },
            ),
        )
        .toBe(1)
    await expect
        .poll(async () =>
            (
                await extensionDb.query<SelectorRow>(PAGE_SELECTORS_SQL, [
                    secondAccount.id,
                    pageUrl,
                ])
            ).map((row) => [row.id, row.color]),
        )
        .toEqual([[created!.id, 1]])
    expect(
        await readPageHighlightColorForAccount(
            extensionNamespace,
            signedInExtension,
            {
                pageId: created!.page_id,
                selectorId: created!.id,
            },
        ),
    ).toBe(2)

    await extension.openWebsite(browser, pageUrl)
    await expect.poll(() => host.firstHighlightBackground()).toBe(greenBg)
})

test('a person deletes a highlight from its toolbar and it stays gone after a reload', async ({
    browser,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    const pageUrl = `${STATUS_PAGES}/405`
    const params = [signedInExtension.id, pageUrl]
    expect(await extensionDb.query(PAGE_SELECTORS_SQL, params)).toHaveLength(0)

    await extension.openWebsite(browser, pageUrl)
    const host = new ExtensionHostPageObject(browser)
    const tooltip = new ExtensionHighlightTooltipPageObject(
        extension.inPage(browser),
    )
    const selected = await host.dragSelectFirstLine(host.firstParagraph)
    expect(selected.trim().length).toBeGreaterThan(10)
    await tooltip.highlight.tap()
    await expect
        .poll(
            async () =>
                (
                    await extensionDb.query<SelectorRow>(
                        PAGE_SELECTORS_SQL,
                        params,
                    )
                ).length,
        )
        .toBe(1)

    // The action: click the highlight and delete it.
    await browser.keyboard.press('Escape')
    await expect(tooltip.toolbar).toBeHidden()
    await host.highlights.first().tap()
    await expect(tooltip.deleteHighlight).toBeVisible()
    await tooltip.deleteHighlight.tap()

    // Visible: the mark is gone from the page.
    await expect(host.highlights).toHaveCount(0)
    // Persisted: the highlight is gone.
    await expect
        .poll(
            async () =>
                (
                    await extensionDb.query<SelectorRow>(
                        PAGE_SELECTORS_SQL,
                        params,
                    )
                ).length,
        )
        .toBe(0)
    // After a reload the page shows no highlight.
    await extension.openWebsite(browser, pageUrl)
    await expect(host.highlights).toHaveCount(0)
})

test('undo removes the highlight just made, and "Delete immediately" deletes it for good', async ({
    browser,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    const pageUrl = `${STATUS_PAGES}/406`
    const params = [signedInExtension.id, pageUrl]
    expect(await extensionDb.query(PAGE_SELECTORS_SQL, params)).toHaveLength(0)

    await extension.openWebsite(browser, pageUrl)
    const host = new ExtensionHostPageObject(browser)
    const tooltip = new ExtensionHighlightTooltipPageObject(
        extension.inPage(browser),
    )
    const selected = await host.dragSelectFirstLine(host.firstParagraph)
    expect(selected.trim().length).toBeGreaterThan(10)
    await tooltip.highlight.tap()
    await expect
        .poll(
            async () =>
                (
                    await extensionDb.query<SelectorRow>(
                        PAGE_SELECTORS_SQL,
                        params,
                    )
                ).length,
        )
        .toBe(1)

    // The action: undo (Cmd/Ctrl+Z) right after making the highlight.
    await browser.keyboard.press('ControlOrMeta+z')
    await expect(tooltip.undoNotice).toBeVisible()
    await expect(host.highlights).toHaveCount(0)
    await tooltip.deleteImmediately.tap()

    await expect(tooltip.undoNotice).toBeHidden()
    await expect
        .poll(
            async () =>
                (
                    await extensionDb.query<SelectorRow>(
                        PAGE_SELECTORS_SQL,
                        params,
                    )
                ).length,
        )
        .toBe(0)
    await extension.openWebsite(browser, pageUrl)
    await expect(host.highlights).toHaveCount(0)
})

test('redo after an undo brings the highlight back and keeps it', async ({
    browser,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    const pageUrl = `${STATUS_PAGES}/421`
    const params = [signedInExtension.id, pageUrl]
    expect(await extensionDb.query(PAGE_SELECTORS_SQL, params)).toHaveLength(0)

    await extension.openWebsite(browser, pageUrl)
    const host = new ExtensionHostPageObject(browser)
    const tooltip = new ExtensionHighlightTooltipPageObject(
        extension.inPage(browser),
    )
    const selected = await host.dragSelectFirstLine(host.firstParagraph)
    expect(selected.trim().length).toBeGreaterThan(10)
    await tooltip.highlight.tap()
    await expect
        .poll(
            async () =>
                (
                    await extensionDb.query<SelectorRow>(
                        PAGE_SELECTORS_SQL,
                        params,
                    )
                ).length,
        )
        .toBe(1)

    await browser.keyboard.press('ControlOrMeta+z')
    await expect(tooltip.undoNotice).toBeVisible()
    await expect(host.highlights).toHaveCount(0)
    // The action: redo (Cmd/Ctrl+Shift+Z).
    await browser.keyboard.press('ControlOrMeta+Shift+z')

    await expect(tooltip.undoNotice).toBeHidden()
    await expect
        .poll(async () =>
            words((await host.highlights.allTextContents()).join('')),
        )
        .toBe(words(selected))
    // Persisted: a reload (which ends any pending undo) shows it again and
    // the highlight is still stored.
    await extension.openWebsite(browser, pageUrl)
    await expect(host.highlights.first()).toBeVisible()
    expect(
        (await extensionDb.query<SelectorRow>(PAGE_SELECTORS_SQL, params)).map(
            (row) => row.quote,
        ),
    ).toEqual([selected])
})
