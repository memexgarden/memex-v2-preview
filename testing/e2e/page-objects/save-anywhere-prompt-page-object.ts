import type { Locator, Screen } from 'e2e'

/**
 * The card the dashboard slides in a few seconds after it loads, pointing a
 * person to the ways of saving content they do not use yet (browser
 * extension, mobile apps). Its title depends on what the web app detects.
 * Locates by accessible text only; never asserts.
 */
export class SaveAnywherePromptPageObject {
    /** Shown when the browser extension is installed but the app was never used. */
    readonly onTheGo: Locator
    /** Shown when neither the extension nor the app is used. */
    readonly fromAnywhere: Locator
    /** Shown when the app is used but the extension is not installed. */
    readonly fromYourBrowser: Locator
    readonly installExtension: Locator
    readonly ios: Locator
    readonly android: Locator

    constructor(readonly screen: Screen) {
        this.onTheGo = screen.getByText('Save content on the go', {
            exact: true,
        })
        this.fromAnywhere = screen.getByText('Save content from anywhere', {
            exact: true,
        })
        this.fromYourBrowser = screen.getByText(
            'Save content from your browser',
            { exact: true },
        )
        this.installExtension = screen.getByRole(
            'button',
            'Install browser extension',
        )
        this.ios = screen.getByRole('button', { name: 'iOS', exact: true })
        this.android = screen.getByRole('button', {
            name: 'Android',
            exact: true,
        })
    }
}
