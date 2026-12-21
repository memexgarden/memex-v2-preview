import type { Browser } from '@e2e-dev/web'
import type { Locator, Screen } from 'e2e'

export type SidebarLayoutName = 'Side by side' | 'Sidebar overlay' | 'Floating'

/**
 * The floating panel that Ask AI opens on a desktop website: a non-modal
 * dialog named "Memex" at the bottom right, inside the extension's shadow
 * root. Its header holds the ribbon's view buttons (same names as in the
 * ribbon), "Sidebar layout" and "Close"; the header's empty space is the
 * drag handle. Build it on `extension.inPage(browser)`. Locates by role and
 * name only; never asserts.
 */
export class ExtensionFloatingPanelPageObject {
    readonly panel: Locator
    readonly savePage: Locator
    /** "Notes", or "Notes (n)" once the page has notes. */
    readonly notes: Locator
    readonly search: Locator
    readonly addTags: Locator
    readonly ask: Locator
    readonly layout: Locator
    readonly close: Locator

    constructor(
        readonly inPage: Locator,
        private readonly browser: Browser,
    ) {
        this.panel = inPage.getByRole('dialog', { name: 'Memex', exact: true })
        const button = (name: string | RegExp) =>
            this.panel.getByRole('button', {
                name,
                exact: typeof name === 'string',
            })
        this.savePage = button('Save Page')
        this.notes = button(/^Notes( \(\d+\))?$/)
        this.search = button('Search')
        this.addTags = button('Add Tags')
        this.ask = button('Ask')
        this.layout = button(/^Sidebar layout: /)
        this.close = button('Close')
    }

    /** The layout menu that "Sidebar layout" opens (panel or docked rail). */
    get layoutMenu(): Locator {
        return this.inPage.getByRole('menu', {
            name: 'Sidebar layout',
            exact: true,
        })
    }

    /** A row of the layout menu; `aria-checked` marks the current layout. */
    layoutOption(name: SidebarLayoutName): Locator {
        return this.layoutMenu.getByRole('menuitemradio', { name, exact: true })
    }

    async chooseLayout(name: SidebarLayoutName): Promise<void> {
        await this.layout.tap()
        await this.layoutOption(name).tap()
    }

    /** Shift+click on the header's "Ask": the chat composer, nothing sent. */
    async askWithShift(): Promise<void> {
        await this.ask.click({ modifiers: ['Shift'] })
    }

    /** The panel's box on screen (CSS pixels of the viewport). */
    async box(): Promise<{
        x: number
        y: number
        width: number
        height: number
    }> {
        const box = await this.panel.boundingBox()
        if (!box) throw new Error('The floating panel has no box')
        return box
    }

    /**
     * The panel as the accessibility tree reads it: the lines of dialog
     * "Memex" in the screen's `tree()`. Inert content is left out here, while a role
     * query still matches it (and `toBeHidden` goes by paint, not the tree).
     */
    async accessibilityTree(screen: Screen): Promise<string> {
        const lines = (await screen.tree()).split('\n')
        const start = lines.findIndex((line) => /\bdialog "Memex"/.test(line))
        if (start < 0) throw new Error('No dialog "Memex" in the screen tree')
        const indent = (line: string) => line.length - line.trimStart().length
        const end = lines.findIndex(
            (line, index) =>
                index > start &&
                line.trim() !== '' &&
                indent(line) <= indent(lines[start]),
        )
        return lines.slice(start, end < 0 ? undefined : end).join('\n')
    }

    /**
     * Drags the panel by its header's empty space (between the view buttons
     * and "Sidebar layout"), `dx`/`dy` pixels, the way a person does.
     */
    async dragHeaderBy(dx: number, dy: number): Promise<void> {
        const left = await this.ask.boundingBox()
        const right = await this.layout.boundingBox()
        if (!left || !right) {
            throw new Error('The floating panel header buttons have no box')
        }
        const x = (left.x + left.width + right.x) / 2
        const y = left.y + left.height / 2
        await this.dragFrom(x, y, dx, dy)
    }

    /** Presses on a header button and moves the pointer as for a drag. */
    async dragButtonBy(button: Locator, dx: number, dy: number): Promise<void> {
        const box = await button.boundingBox()
        if (!box) throw new Error('The header button has no box')
        await this.dragFrom(
            box.x + box.width / 2,
            box.y + box.height / 2,
            dx,
            dy,
        )
    }

    private async dragFrom(
        x: number,
        y: number,
        dx: number,
        dy: number,
    ): Promise<void> {
        const mouse = this.browser.mouse
        await mouse.move(x, y)
        await mouse.down()
        await mouse.move(x + dx / 2, y + dy / 2)
        await mouse.move(x + dx, y + dy)
        await mouse.up()
    }
}
