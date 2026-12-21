import { expect } from 'e2e'
import { test } from '../../../../extension/fixtures.ts'
import { ExtensionArxivPageObject } from '../../../../page-objects/extension-arxiv-page-object.ts'

// A real arXiv paper (computer vision, non-political). The PDF address and
// the title come from the live abstract page, never from this file.
const ABSTRACT_URL = 'https://arxiv.org/abs/1512.03385'
// A real arXiv listing page (recent computer-vision papers).
const LISTING_URL = 'https://arxiv.org/list/cs.CV/recent'

const SAVED_SQL = `
    select ce.id, ce.type, ce.metadata->>'url' as url
    from user_content_entities uce
    join content_entities ce on ce.id = uce.content_id
    where uce.user_id = $1 and ce.metadata->>'url' = $2`

test('a person saves an arXiv paper with "Save to Memex" on its abstract page', async ({
    browser,
    screen,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    await extension.openWebsite(browser, ABSTRACT_URL)
    const arxiv = new ExtensionArxivPageObject(screen, browser)
    await expect(arxiv.saveToMemex).toBeVisible()
    await expect(arxiv.viewInMemex).toBeVisible()
    // The paper's PDF, as arXiv's own "View PDF" link names it.
    const pdfUrl = await arxiv.linkAddress(arxiv.viewPdf)
    const params = [signedInExtension.id, pdfUrl]
    expect(await extensionDb.query(SAVED_SQL, params)).toHaveLength(0)

    await arxiv.saveToMemex.tap()

    // Visible: the link now says the paper is saved.
    await expect(arxiv.savedToMemex).toBeVisible()
    // Persisted: this click put the paper's PDF in the account's library.
    await expect
        .poll(
            async () =>
                (
                    await extensionDb.query<{ type: string }>(SAVED_SQL, params)
                ).map((row) => row.type),
            { timeout: 60_000 },
        )
        .toEqual(['pdf'])
})

test('"View in Memex" opens the paper in the Memex reader of the signed-in instance', async ({
    browser,
    screen,
    extension,
    signedInExtension,
}) => {
    void signedInExtension
    await extension.openWebsite(browser, ABSTRACT_URL)
    const arxiv = new ExtensionArxivPageObject(screen, browser)
    await expect(arxiv.viewInMemex).toBeVisible()
    const pdfUrl = await arxiv.linkAddress(arxiv.viewPdf)
    const expectedReaderUrl = `${extension.namespace.serverOrigin}/read/${encodeURIComponent(pdfUrl)}`
    await expect(arxiv.viewInMemex).toHaveAttribute('href', expectedReaderUrl)

    await arxiv.viewInMemex.tap()

    // A new tab on the Memex instance opens the reader for this paper.
    await expect
        // oxlint-disable-next-line memex/return-await
        .poll(async () => await extension.openTabUrls(), { timeout: 15_000 })
        .toContain(expectedReaderUrl)
})

test('a listing page gets a "memex" link next to every paper', async ({
    browser,
    screen,
    extension,
    signedInExtension,
}) => {
    void signedInExtension
    await extension.openWebsite(browser, LISTING_URL)
    const arxiv = new ExtensionArxivPageObject(screen, browser)
    await expect(arxiv.listingMemexLinks.first()).toBeVisible()
    await expect
        .poll(() => arxiv.listingMemexLinks.count())
        .toBe(await arxiv.listingPdfLinks.count())
})
