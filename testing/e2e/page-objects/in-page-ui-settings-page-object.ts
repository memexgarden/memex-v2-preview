import type { Locator } from 'e2e'

/**
 * The Settings dialog as the extension shows it on a website (inside the
 * in-page UI; build it on `extension.inPage(browser)`), and its "In-page
 * UI" section: the corner trigger's position and size and the sidebar mode.
 * Locates by role and name only; never asserts.
 */
export class InPageUiSettingsPageObject {
    readonly dialog: Locator
    readonly inPageUiSection: Locator
    readonly close: Locator
    readonly triggerPosition: Locator
    readonly triggerSize: Locator
    readonly sidebarMode: Locator

    constructor(readonly inPage: Locator) {
        this.dialog = inPage.getByRole('dialog', 'Settings')
        this.inPageUiSection = this.dialog
            .getByRole('navigation', 'Settings sections')
            .getByRole('button', { name: 'In-page UI', exact: true })
        this.close = this.dialog.getByRole('button', 'Close settings')
        this.triggerPosition = this.dialog.getByRole(
            'combobox',
            'Sidebar position',
        )
        this.triggerSize = this.dialog.getByRole('combobox', 'Sidebar size')
        this.sidebarMode = this.dialog.getByRole('combobox', 'Sidebar mode')
    }

    /** An option of the open select list, by its label ("Top", "Large", ...). */
    option(label: string): Locator {
        return this.inPage.getByRole('option', { name: label, exact: true })
    }

    /** Opens a select of this section and picks one of its options. */
    async choose(select: Locator, label: string): Promise<void> {
        await select.tap()
        await this.option(label).tap()
    }
}
