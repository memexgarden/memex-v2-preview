import type { Locator, Screen } from 'e2e'

/**
 * The "Result template" editor that a result card's "Edit copy template"
 * opens: per content type, copy results as the Memex embed card or as custom
 * Markdown with placeholders. Locates by role, label and text only; never
 * asserts.
 */
export class ResultTemplateEditorPageObject {
    readonly #screen: Screen

    constructor(screen: Screen) {
        this.#screen = screen
    }

    /** "Copy" in an open result card menu. */
    get copyMenuItem(): Locator {
        return this.#screen.getByRole('menuitem', { name: /^Copy\b/ })
    }

    /** The "More options" submenu entry beside the hovered "Copy" row. */
    get moreCopyOptions(): Locator {
        return this.#screen
            .getByRole('menuitem', { name: 'More options', exact: true })
            .first()
    }

    get editCopyTemplate(): Locator {
        return this.#screen.getByRole('menuitem', {
            name: 'Edit copy template',
            exact: true,
        })
    }

    /**
     * From an open result card menu: "Copy" row → "More options" →
     * "Edit copy template", the way a person reaches it (the last step by
     * keyboard: mouse clicks on this hover-revealed submenu were unreliable in
     * the headless browser, see the scenario's note).
     */
    async open(): Promise<void> {
        await this.copyMenuItem.hover()
        await this.moreCopyOptions.press('Enter')
        await this.editCopyTemplate.press('Enter')
    }

    get heading(): Locator {
        return this.#screen.getByRole('heading', {
            name: 'Result template',
            exact: true,
        })
    }

    get embedCard(): Locator {
        return this.#screen.getByRole('radio', {
            name: 'Embed card',
            exact: true,
        })
    }

    get customMarkdown(): Locator {
        return this.#screen.getByRole('radio', {
            name: 'Custom Markdown',
            exact: true,
        })
    }

    get templateField(): Locator {
        return this.#screen.getByRole('textbox', {
            name: 'Markdown result template',
            exact: true,
        })
    }

    /** "Insert {{placeholder}}" of one available placeholder. */
    insertPlaceholder(placeholder: string): Locator {
        return this.#screen.getByRole('button', {
            name: `Insert {{${placeholder}}}`,
            exact: true,
        })
    }

    get saveTemplate(): Locator {
        return this.#screen.getByRole('button', {
            name: 'Save template',
            exact: true,
        })
    }

    get cancel(): Locator {
        return this.#screen.getByRole('button', { name: 'Cancel', exact: true })
    }
}
