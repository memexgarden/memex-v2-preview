import type { Browser } from '@e2e-dev/web'
import type { Locator, Screen } from 'e2e'

/**
 * A real arxiv.org page with the links the extension adds to it: "Save to
 * Memex" and "View in Memex" next to "View PDF" on an abstract page, and a
 * "memex" link next to each paper's PDF link on a listing page. These links
 * live in arXiv's own page (not in the extension's shadow root). Locates by
 * role and name only; never asserts.
 */
export class ExtensionArxivPageObject {
    readonly viewPdf: Locator
    readonly saveToMemex: Locator
    readonly savedToMemex: Locator
    readonly viewInMemex: Locator
    /** "memex" links that the extension adds to a listing page. */
    readonly listingMemexLinks: Locator
    /** arXiv's own "pdf" links of a listing page, one per paper. */
    readonly listingPdfLinks: Locator

    constructor(
        screen: Screen,
        private readonly browser: Browser,
    ) {
        const link = (name: string) =>
            screen.getByRole('link', { name, exact: true })
        this.viewPdf = link('View PDF')
        this.saveToMemex = link('Save to Memex')
        this.savedToMemex = link('Saved to Memex')
        this.viewInMemex = link('View in Memex')
        this.listingMemexLinks = link('memex')
        this.listingPdfLinks = screen.getByRole('link', { name: /^pdf$/i })
    }

    /** The absolute address `link` points at, as the page resolves it. */
    async linkAddress(link: Locator): Promise<string> {
        const href = await link.getAttribute('href')
        if (!href) {
            throw new Error('The link has no address')
        }
        return new URL(href, await this.browser.url()).toString()
    }
}
