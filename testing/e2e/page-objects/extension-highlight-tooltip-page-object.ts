import type { Locator } from 'e2e'

/**
 * The toolbar the extension shows over a text selection or a clicked
 * highlight ("Highlight selection actions"), inside the in-page UI. Build it
 * on `extension.inPage(browser)`. Locates by role and name only; never asserts.
 */
export class ExtensionHighlightTooltipPageObject {
    readonly toolbar: Locator
    /** On a new selection: keep it as a highlight. */
    readonly highlight: Locator
    /** On a new selection: highlight it and open the note editor. */
    readonly note: Locator
    /** On an existing highlight: open the note editor for it. */
    readonly addNote: Locator
    readonly askAI: Locator
    /** On an existing highlight: remove it. */
    readonly deleteHighlight: Locator
    readonly colors: Locator

    constructor(readonly inPage: Locator) {
        this.toolbar = inPage.getByRole(
            'toolbar',
            'Highlight selection actions',
        )
        this.highlight = this.toolbar.getByRole('button', {
            name: 'Highlight',
            exact: true,
        })
        this.note = this.toolbar.getByRole('button', {
            name: 'Note',
            exact: true,
        })
        this.addNote = this.toolbar.getByRole('button', {
            name: 'Add Note',
            exact: true,
        })
        this.askAI = this.toolbar.getByRole('button', {
            name: 'Ask',
            exact: true,
        })
        this.deleteHighlight = this.toolbar.getByRole(
            'button',
            'Delete highlight',
        )
        this.colors = this.toolbar.getByRole('button', 'Open highlight colors')
    }

    /**
     * A colour in the open highlight colour list, by its label ("Yellow",
     * "Green", ...). The list opens in a popover outside the toolbar.
     */
    colorOption(label: string): Locator {
        return this.inPage.getByRole('button', {
            name: new RegExp(`^${label}\\b`),
        })
    }

    /** The countdown notice after an undo ("Undo 1 highlight (10s)"). */
    get undoNotice(): Locator {
        return this.inPage
            .getByRole('status')
            .filter({ hasText: /^Undo \d+ highlights?/ })
    }

    /** In the undo notice: delete the undone highlights now. */
    get deleteImmediately(): Locator {
        return this.inPage.getByRole('button', 'Delete immediately')
    }
}
