import type { Locator, Screen } from 'e2e'
import { PHONE_VIEWPORT } from './phone-dashboard-page-object.ts'

/**
 * A bottom sheet of the phone layout (the coss drawer that replaces menus and
 * popovers on a phone). Sheets are dialogs named by their menu, such as
 * "Sort results", "Search filters" or "Account menu"; a result card's actions
 * sheet has no title and keeps the default name "Memex bottom sheet".
 */
export class BottomSheetPageObject {
    readonly #screen: Screen

    constructor(screen: Screen) {
        this.#screen = screen
    }

    /** A sheet by its accessible name. */
    sheet(name: string): Locator {
        return this.#screen.getByRole('dialog', { name, exact: true })
    }

    /** Waitable geometry check that excludes a drawer still sliding into view. */
    async settledEdge(
        name: string,
        viewportHeight: number,
    ): Promise<'top' | 'bottom' | null> {
        const box = await this.sheet(name).boundingBox()
        if (!box || box.height <= 0) return null
        if (Math.abs(box.y) < 1) return 'top'
        if (Math.abs(box.y + box.height - viewportHeight) < 1) return 'bottom'
        return null
    }

    /** The actions sheet a tap on a result card opens. */
    get cardActionsSheet(): Locator {
        return this.sheet('Memex bottom sheet')
    }

    /** An action row of the card actions sheet, such as "Delete" or "Copy URL". */
    cardAction(name: string): Locator {
        return this.cardActionsSheet.getByRole('button', { name, exact: true })
    }

    /** A menu item inside a named sheet, such as "Newest" in "Sort results". */
    menuItem(sheetName: string, item: string): Locator {
        return this.sheet(sheetName).getByRole('menuitem', {
            name: item,
            exact: true,
        })
    }

    async chooseCardAction(name: string): Promise<void> {
        await this.cardAction(name).click()
    }

    /**
     * Drags the open sheet back to the edge it slid in from, as a finger
     * would (a pointer drag in the web engine). The trigger center must be in
     * the top fifth for a sheet to slide in from the top.
     */
    async swipeAway(sheetName: string): Promise<void> {
        const box = await this.sheet(sheetName).boundingBox()
        if (!box) throw new Error(`The sheet "${sheetName}" is not on screen.`)
        const x = Math.round(PHONE_VIEWPORT.width / 2)
        const fromTop = box.y + box.height / 2 < PHONE_VIEWPORT.height / 2
        // Start inside the open sheet, 40 px from its inner edge.
        const start = fromTop
            ? box.height - 40
            : PHONE_VIEWPORT.height - box.height + 40
        const end = fromTop ? 10 : PHONE_VIEWPORT.height - 10
        await this.#screen.swipe({
            from: { x, y: Math.round(start) },
            to: { x, y: end },
            duration: 250,
        })
    }

    /**
     * Drags a sheet at the bottom edge down by its bar. For a sheet with a
     * text field at its top, where `swipeAway` would start on the field and
     * select text.
     */
    async dragBarAway(sheetName: string): Promise<void> {
        const box = await this.sheet(sheetName).boundingBox()
        if (!box) throw new Error(`The sheet "${sheetName}" is not on screen.`)
        const x = Math.round(PHONE_VIEWPORT.width / 2)
        await this.#screen.swipe({
            from: { x, y: Math.round(box.y) + 10 },
            to: { x, y: PHONE_VIEWPORT.height - 10 },
            duration: 250,
        })
    }

    /** Dismisses the open sheet with the Escape key. */
    async dismissWithEscape(sheetName: string): Promise<void> {
        await this.sheet(sheetName).press('Escape')
    }
}
