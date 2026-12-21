import type { Locator, Screen } from 'e2e'

/**
 * A real x.com post page, signed out of X, with the extension installed. The
 * extension adds no control here: it listens to X's own action buttons and
 * answers with its save notification in the in-page UI. Locates by role and
 * name only; never asserts.
 */
export class ExtensionXPostPageObject {
    /**
     * X's Bookmark button on the post the page opened. Its name carries the
     * count and the state ("2 Bookmarks. Bookmark"); the opened post is the
     * first post on its own page.
     */
    readonly bookmark: Locator
    /** The extension's save notification after a post was saved. */
    readonly savedNotification: Locator

    constructor(screen: Screen, inPage: Locator) {
        this.bookmark = screen
            .getByRole('button', { name: /(^|\. )Bookmark$/ })
            .first()
        this.savedNotification = inPage.getByText('Saved Tweet to Memex', {
            exact: true,
        })
    }
}
