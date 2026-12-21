import type { Locator, Screen } from 'e2e'

/**
 * A real reddit.com post page with the "Save to Memex" button the extension
 * puts into the post's action row (inside Reddit's own open shadow roots,
 * which role queries pierce). The button's accessible name follows its
 * state: "Save to Memex", then "Saved to Memex!" once saved, or the error
 * text ("Error saving post") on failure. Locates by role and name only;
 * never asserts.
 */
export class ExtensionRedditPageObject {
    readonly saveToMemex: Locator
    readonly savedToMemex: Locator
    readonly saveError: Locator
    /**
     * Reddit's block pages, shown instead of the post: the reCAPTCHA "Prove
     * your humanity" check or "You've been blocked by network security".
     */
    readonly botCheckHeading: Locator

    constructor(screen: Screen) {
        this.saveToMemex = screen.getByRole('button', {
            name: 'Save to Memex',
            exact: true,
        })
        this.savedToMemex = screen.getByRole('button', {
            name: 'Saved to Memex!',
            exact: true,
        })
        this.saveError = screen.getByRole('button', 'Error saving post')
        this.botCheckHeading = screen
            .getByRole('heading', { name: 'Prove your humanity', exact: true })
            .or(screen.getByText(/blocked by network security/i))
    }

    /**
     * Whether Reddit answered with a block page instead of the post: a source failure, never a product result.
     */
    async isBotCheck(): Promise<boolean> {
        return this.botCheckHeading
            .waitFor({ state: 'visible', timeout: 10_000 })
            .then(() => true)
            .catch(() => false)
    }
}
