import type { Browser } from '@e2e-dev/web'
import type { Locator, Screen } from 'e2e'

/**
 * A real youtube.com video page with the action bar the extension puts under
 * the player ("Add Note", "Snapshot", "Summarize", "Transcript", playback
 * speed), plus the transcript the bar opens in the extension's sidebar.
 *
 * The bar is mounted into YouTube's page in the extension's own container
 * `#memex-youtube-interface` (its one CSS anchor, like the in-page UI host);
 * everything inside it is located by role and name. Never asserts.
 */
export class ExtensionYoutubePageObject {
    readonly actionBar: Locator
    /** "Add Note" with the current timestamp in its name. */
    readonly addNote: Locator
    readonly snapshot: Locator
    readonly summarize: Locator
    readonly transcript: Locator
    readonly playbackSpeed: Locator
    readonly increaseSpeed: Locator
    readonly decreaseSpeed: Locator
    /** YouTube's own cookie consent dialog (shown to signed-out EU visitors). */
    readonly rejectCookies: Locator
    /** The transcript in the extension sidebar. */
    readonly searchTranscript: Locator
    /** Transcript segments: each one seeks the video to its start. */
    readonly transcriptSegments: Locator
    /** What the transcript view shows when loading it failed. */
    readonly transcriptNotLoaded: Locator

    constructor(screen: Screen, browser: Browser, inPage: Locator) {
        this.actionBar = browser.locator('#memex-youtube-interface')
        this.addNote = this.actionBar.getByRole('button', { name: /^Add Note/ })
        this.snapshot = this.actionBar.getByRole('button', {
            name: /^Snapshot/,
        })
        this.summarize = this.actionBar.getByRole('button', {
            name: /^Summarize/,
        })
        this.transcript = this.actionBar.getByRole('button', {
            name: 'Transcript',
            exact: true,
        })
        this.playbackSpeed = this.actionBar.getByLabel(/^Playback speed: /)
        this.increaseSpeed = this.actionBar.getByRole(
            'button',
            'Increase speed',
        )
        this.decreaseSpeed = this.actionBar.getByRole(
            'button',
            'Decrease speed',
        )
        // The consent dialog names its button by its aria-label ("Reject
        // the use of cookies and other data for the purposes described"),
        // the consent page by its text ("Reject all").
        this.rejectCookies = screen
            .getByRole('button', {
                name: /^Reject (all$|the use of cookies)/i,
            })
            .first()
        this.searchTranscript = inPage.getByRole('textbox', 'Search transcript')
        this.transcriptSegments = inPage.getByRole('button', {
            name: /^Seek to /,
        })
        this.transcriptNotLoaded = inPage.getByText('Transcript not loaded', {
            exact: true,
        })
    }

    /**
     * Waits until the transcript shows its first segment or fails to load,
     * whichever comes first, and throws with the shown error in the second
     * case (a blocked provider fails in seconds, not at the timeout).
     */
    async waitForTranscript(timeoutMs: number): Promise<void> {
        await this.transcriptSegments
            .first()
            .or(this.transcriptNotLoaded)
            .first()
            .waitFor({ state: 'visible', timeout: timeoutMs })
        if (await this.transcriptNotLoaded.isVisible()) {
            // The reason shown under it is in the attempt's trace.md screen.
            throw new Error(
                'The transcript view shows "Transcript not loaded" instead of segments',
            )
        }
    }

    /**
     * Declines YouTube's cookie dialog the way a person does, when YouTube
     * shows it (it covers the page and the extension's bar).
     */
    async declineCookiesIfAsked(): Promise<void> {
        const shown = await this.rejectCookies
            .waitFor({ state: 'visible', timeout: 10_000 })
            .then(() => true)
            .catch(() => false)
        if (shown) {
            await this.rejectCookies.tap()
            await this.rejectCookies.waitFor({ state: 'hidden' })
        }
    }
}
