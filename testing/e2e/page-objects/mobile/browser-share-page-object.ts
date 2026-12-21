import type { Device } from '@e2e-dev/mobile'
import type { Locator, Screen } from 'e2e'
import { appId, platform } from '../../mobile/fixtures.ts'

const SAFARI = 'com.apple.mobilesafari'
const CHROME = 'com.android.chrome'
const ANDROID_SHARE_SHEET = 'com.android.intentresolver'

/**
 * The device's own browser (Safari on iOS, Chrome on Android) and its system
 * share sheet, used the way a person shares a page into Memex.
 */
export class BrowserSharePageObject {
    readonly #screen: Screen
    readonly #device: Device

    constructor(screen: Screen, device: Device) {
        this.#screen = screen
        this.#device = device
    }

    get browserApp(): string {
        return platform === 'ios' ? SAFARI : CHROME
    }

    /** Opens the page in the browser; the session then observes the browser. */
    async openPage(url: string): Promise<void> {
        await this.#device.openApp(this.browserApp)
        await this.#device.openLink(url, { app: this.browserApp })
    }

    /** The share sheet's "Memex" target. */
    get memexTarget(): Locator {
        return this.#screen.getByText('Memex', { exact: true })
    }

    /**
     * Opens the page in the browser, shares it to Memex through the browser's
     * own share menu, and observes the app again, which the share opened.
     */
    async sharePage(url: string): Promise<void> {
        await this.openPage(url)
        await this.shareToMemex()
        await this.#device.openApp(appId)
    }

    /** Browser menu → Share → Memex. */
    async shareToMemex(): Promise<void> {
        if (platform === 'ios') {
            await this.#screen.getByRole('button', 'Page Menu').tap()
            await this.#screen.getByTestId('ShareButton').tap()
            await this.#tapIosShareTarget()
            return
        }
        // Other Memex builds on the device (a dev client, the store app) list
        // their own "Memex" targets, so try each until the build under test
        // is the app the share opened.
        for (let index = 0; ; index++) {
            await this.#openChromeShareSheet()
            const targets = this.memexTarget
            await targets.first().waitFor({ state: 'visible', timeout: 15_000 })
            const count = await targets.count()
            if (index >= count) {
                throw new Error(`No "Memex" share target opened ${appId}.`)
            }
            await targets.nth(index).tap()
            const opened = await this.#appAfterShare()
            if (opened === appId) return
            await this.#device.openApp(CHROME)
        }
    }

    /** The app the share sheet handed over to, read until it is no longer the sheet or the browser (15 s). */
    async #appAfterShare(): Promise<string | undefined> {
        const deadline = Date.now() + 15_000
        let current: string | undefined
        do {
            current = (await this.#device.foregroundApp()).bundleId
            if (current !== CHROME && current !== ANDROID_SHARE_SHEET)
                return current
        } while (Date.now() < deadline)
        return current
    }

    async #openChromeShareSheet(): Promise<void> {
        // Its name changes ("Customize and control Google Chrome", "Update
        // available. More options"); its resource id does not.
        await this.#screen
            .getByTestId('com.android.chrome:id/menu_button')
            .tap()
        await this.#screen.getByText('Share…').tap()
    }

    /**
     * iOS 27 renders the share sheet in a remote view, and XCTest reports the
     * frames of its cells relative to that view (origin 0,0) instead of the
     * screen, so a plain tap on the cell lands on the page behind the sheet.
     * The sheet is pinned to the bottom centre of the screen, so the cell's
     * screen position is its reported position plus the sheet's offset.
     */
    async #tapIosShareTarget(): Promise<void> {
        await this.memexTarget.waitFor({ state: 'visible', timeout: 15_000 })
        const memexCell = this.#device.locator('role=cell label="Memex"')
        const cell = await memexCell.boundingBox()
        // The activity list holding the target spans the whole remote sheet.
        const sheet = await this.#device
            .locator('role=collection')
            .filter({ has: memexCell })
            .boundingBox()
        const window = await this.#device
            .locator('role=window')
            .first()
            .boundingBox()
        if (!cell || !sheet || !window) {
            throw new Error(
                'The share sheet reported no frames for its Memex target.',
            )
        }
        // Measured on iOS 27: the sheet floats 8 pt above the bottom edge.
        const left = (window.width - sheet.width) / 2
        const top = window.height - sheet.height - 8
        await this.#screen.tapAt({
            x: left + cell.x + cell.width / 2,
            y: top + cell.y + cell.height / 2,
        })
    }
}
