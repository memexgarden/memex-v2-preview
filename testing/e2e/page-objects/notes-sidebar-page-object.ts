import type { Locator, Screen } from 'e2e'

/**
 * The notes sidebar of a page: the "Note editor" field, the list of notes
 * and the controls of a note being edited. The same sidebar opens from a
 * result card ("Show Notes" / "Add Notes"), in the reader and in the
 * extension.
 */
export class NotesSidebarPageObject {
    readonly #screen: Screen

    constructor(screen: Screen) {
        this.#screen = screen
    }

    /** The field that writes a new note on the page. */
    get newNoteEditor(): Locator {
        return this.#screen
            .getByRole('textbox', { name: 'Note editor', exact: true })
            .first()
    }

    /** Every note editor on screen: the new-note field and any note in edit. */
    get editors(): Locator {
        return this.#screen.getByRole('textbox', {
            name: 'Note editor',
            exact: true,
        })
    }

    get saveNoteButton(): Locator {
        return this.#screen.getByRole('button', {
            name: 'Save note',
            exact: true,
        })
    }

    get cancelEditButton(): Locator {
        return this.#screen.getByRole('button', {
            name: 'Cancel Edit',
            exact: true,
        })
    }

    get deleteNoteButton(): Locator {
        return this.#screen.getByRole('button', {
            name: 'Delete Note',
            exact: true,
        })
    }

    get emptyState(): Locator {
        return this.#screen.getByText('No notes yet', { exact: true })
    }

    /** A saved note in the list, found by its text. */
    note(text: string): Locator {
        return this.#screen.getByText(text, { exact: true })
    }

    /** The confirmation that a note delete asks for. */
    get deleteConfirmation(): Locator {
        return this.#screen.getByRole('alertdialog', {
            name: 'Delete note',
            exact: true,
        })
    }

    async confirmDelete(): Promise<void> {
        await this.deleteConfirmation
            .getByRole('button', { name: 'Delete', exact: true })
            .click()
    }

    async cancelDelete(): Promise<void> {
        await this.deleteConfirmation
            .getByRole('button', { name: 'Cancel', exact: true })
            .click()
    }

    /** The editor of the note that is open for editing. */
    get editingEditor(): Locator {
        return this.editors.last()
    }

    /**
     * The card of the note open for editing. The new-note field outside the
     * list has its own "Save note" and "Cancel Edit" buttons.
     */
    get editingNoteCard(): Locator {
        return this.#screen.getByRole('article').filter({
            has: this.#screen.getByRole('textbox', {
                name: 'Note editor',
                exact: true,
            }),
        })
    }

    async saveEditedNote(): Promise<void> {
        await this.editingNoteCard
            .getByRole('button', { name: 'Save note', exact: true })
            .click()
    }

    async cancelEditedNote(): Promise<void> {
        await this.editingNoteCard
            .getByRole('button', { name: 'Cancel Edit', exact: true })
            .click()
    }

    /** Replaces the whole text of the note being edited. */
    async replaceEditedText(previous: string, text: string): Promise<void> {
        // The editor takes the note's text once it has mounted.
        await this.editingEditor
            .filter({ hasText: previous })
            .waitFor({ state: 'visible' })
        await this.editingEditor.focus()
        await this.editingEditor.press('ControlOrMeta+a')
        await this.editingEditor.press('Backspace')
        await this.editingEditor.pressSequentially(text)
    }

    /** The picker that `@` or "Add reference" opens. */
    get referencePicker(): Locator {
        return this.#screen.getByRole('dialog', {
            name: 'Find a reference',
            exact: true,
        })
    }

    /** A saved item offered in the reference picker, by its title. */
    referenceOption(title: string): Locator {
        return this.referencePicker.getByRole('article', {
            name: title,
            exact: true,
        })
    }

    async writeNewNote(text: string): Promise<void> {
        await this.newNoteEditor.pressSequentially(text)
    }

    async saveNote(): Promise<void> {
        await this.saveNoteButton.click()
    }

    /** The card of a saved note in the list, found by its text. */
    noteCard(text: string): Locator {
        return this.#screen.getByRole('article').filter({ hasText: text })
    }

    /**
     * The age a note card shows ("1m ago") once the backend confirmed its
     * save; a note that is still on its way shows none.
     */
    noteSavedAge(text: string): Locator {
        return this.noteCard(text).getByText(/^\d+m ago$/)
    }

    /** The reference chip of a linked item inside a saved note. */
    referenceChip(noteText: string, title: string): Locator {
        return this.noteCard(noteText).getByRole('button', {
            name: `Open page: ${title}`,
            exact: true,
        })
    }

    /** The preview card a reference opens: the referenced item's card. */
    referencePreviewCard(title: string): Locator {
        return this.#screen
            .getByRole('dialog')
            .getByRole('article', { name: title, exact: true })
    }

    noteActionsButton(text: string): Locator {
        return this.noteCard(text).getByRole('button', {
            name: 'Actions',
            exact: true,
        })
    }

    /** A command in a note's open actions menu, such as "Edit" or "Delete". */
    menuItem(label: string): Locator {
        return this.#screen.getByRole('menuitem', {
            name: new RegExp(`^${label}\\b`),
        })
    }

    async chooseNoteAction(text: string, action: string): Promise<void> {
        await this.noteCard(text).hover()
        await this.noteActionsButton(text).click()
        await this.menuItem(action).click()
    }

    /** Opens a saved note for editing from its actions menu. */
    async openNote(text: string): Promise<void> {
        await this.chooseNoteAction(text, 'Edit')
    }
}
