import { randomUUID } from 'node:crypto'
import { expect } from 'e2e'
import { test } from '../../../extension/fixtures.ts'
import { openRibbon } from '../../../extension/helpers.ts'
import {
    askWithShift,
    openAskPage,
    restoreFloatingLayout,
} from '../../../extension/sidebar-layout-fixtures.ts'
import { ExtensionRibbonPageObject } from '../../../page-objects/extension-ribbon-page-object.ts'
import { ExtensionSidebarPageObject } from '../../../page-objects/extension-sidebar-page-object.ts'
import { ExtensionTagPickerPageObject } from '../../../page-objects/extension-tag-picker-page-object.ts'

// Ask AI on a desktop page opens as a floating panel. Every scenario opens
// it with Shift (the composer, nothing sent), so no AI request is made. The
// layout is a device setting (kept in the browser): a scenario that changes
// it puts it back to Floating with the sidebar mode on overlay, the defaults
// the other signed-in scenarios start from. The layout menu itself is in
// sidebar-layout-menu.e2e.ts. Real public MDN pages, one per scenario.
const HEADERS =
    'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers'

// Tags by name on a page in the account's library.
const PAGE_TAGS_SQL = `
    select tag.id
    from user_content_entity_tags link
    join user_tags tag on tag.id = link.tag_id
    join content_entities page on page.id = link.content_entity_id
    where link.user_id = $1 and page.metadata->>'url' = $2 and tag.name = $3`

const TAGS_BY_NAME_SQL = `
    select id from user_tags where user_id = $1 and name = $2`

test('Shift with "Ask" in the ribbon opens the chat as a floating panel; the page keeps its width and stays usable', async ({
    app,
    screen,
    browser,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    const context = {
        app,
        screen,
        browser,
        extension,
        signedInExtension,
        extensionDb,
    }
    const { panel, panelChat, host, sidebar } = await openAskPage(
        context,
        `${HEADERS}/Accept`,
    )
    const fullWidth = await host.contentWidth()

    await askWithShift(browser, extension)

    // A non-modal dialog "Memex" with the chat composer, not the docked sidebar.
    await expect(panel.panel).toBeVisible()
    await expect(panel.panel).toHaveAttribute('aria-modal', 'false')
    await expect(panelChat.messageField).toBeVisible({ timeout: 20_000 })
    await expect(sidebar.actions).toBeHidden()
    await expect(panelChat.userMessages).toHaveCount(0)
    expect(await host.contentWidth()).toBe(fullWidth)

    // The page stays usable: its heading takes clicks (no backdrop), and a
    // click on it leaves the panel open.
    const heading = await host.mainHeading.boundingBox()
    if (!heading) throw new Error('The page heading has no box')
    expect(
        await host.pageReceivesPointerAt(
            heading.x + heading.width / 2,
            heading.y + heading.height / 2,
        ),
    ).toBe(true)
    await host.mainHeading.tap()
    await expect(panel.panel).toBeVisible()
    expect(await host.contentWidth()).toBe(fullWidth)
})

test('a draft typed in the floating panel stays after Close and reopening, and through every layout switch', async ({
    app,
    screen,
    browser,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    const context = {
        app,
        screen,
        browser,
        extension,
        signedInExtension,
        extensionDb,
    }
    const url = `${HEADERS}/Accept-Encoding`
    const { panel, panelChat, chat, sidebar } = await openAskPage(context, url)
    const draft = 'Which encodings does this header list?'

    await askWithShift(browser, extension)
    await expect(panelChat.messageField).toBeVisible({ timeout: 20_000 })
    await panelChat.messageField.tap()
    await panelChat.messageField.pressSequentially(draft)
    await expect(panelChat.messageField).toContainText(draft)

    // Close hides the panel; reopening shows the same chat with the draft.
    await panel.close.tap()
    await expect(panel.panel).toBeHidden()
    await askWithShift(browser, extension)
    await expect(panel.panel).toBeVisible()
    await expect(panelChat.messageField).toContainText(draft)
    await expect(panelChat.userMessages).toHaveCount(0)

    try {
        // Docked beside the page, then over it, then floating again: the
        // same draft each time, nothing sent.
        await panel.chooseLayout('Side by side')
        await expect(panel.panel).toBeHidden()
        await expect(sidebar.actions).toBeVisible()
        await expect(chat.messageField).toContainText(draft)

        await sidebar.chooseLayout('Sidebar overlay')
        await expect(sidebar.actions).toBeVisible()
        await expect(chat.messageField).toContainText(draft)

        await sidebar.chooseLayout('Floating')
        await expect(panel.panel).toBeVisible()
        await expect(panelChat.messageField).toContainText(draft)
        await expect(panelChat.userMessages).toHaveCount(0)
    } finally {
        await restoreFloatingLayout(browser, extension, url)
    }
})

test('Escape from the page closes the panel when the chat input is empty, Escape in a typed draft keeps it, and the Ask hotkey pressed again closes it', async ({
    app,
    screen,
    browser,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    const context = {
        app,
        screen,
        browser,
        extension,
        signedInExtension,
        extensionDb,
    }
    const { panel, panelChat, host } = await openAskPage(
        context,
        `${HEADERS}/Accept-Language`,
    )

    // Escape from the page with nothing typed closes the panel.
    await askWithShift(browser, extension)
    await expect(panelChat.messageField).toBeVisible({ timeout: 20_000 })
    await host.mainHeading.tap()
    await browser.keyboard.press('Escape')
    await expect(panel.panel).toBeHidden()

    // Escape in the chat input while it holds typed text keeps the panel.
    await askWithShift(browser, extension)
    await expect(panelChat.messageField).toBeVisible({ timeout: 20_000 })
    await panelChat.messageField.tap()
    await panelChat.messageField.pressSequentially('How is quality')
    await panelChat.messageField.press('Escape')
    await expect(panel.panel).toBeVisible()
    await expect(panelChat.messageField).toContainText('How is quality')

    // The Ask hotkey (with Shift: never a summary) closes the open panel
    // when pressed again from the page, and opens it once more.
    await host.mainHeading.tap()
    await browser.keyboard.press('Alt+Shift+k')
    await expect(panel.panel).toBeHidden()
    await browser.keyboard.press('Alt+Shift+k')
    await expect(panel.panel).toBeVisible()
    await expect(panelChat.messageField).toContainText('How is quality')
})

test('a closed panel does not block the page: the corner opens the ribbon and clicks where the panel was reach the page', async ({
    app,
    screen,
    browser,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    const context = {
        app,
        screen,
        browser,
        extension,
        signedInExtension,
        extensionDb,
    }
    const { panel, panelChat, host } = await openAskPage(
        context,
        `${HEADERS}/Age`,
    )

    await askWithShift(browser, extension)
    await expect(panelChat.messageField).toBeVisible({ timeout: 20_000 })
    const box = await panel.box()
    const x = box.x + box.width / 2
    const y = box.y + box.height / 2
    // Open, the panel takes the clicks at its centre.
    expect(await host.pageReceivesPointerAt(x, y)).toBe(false)

    await panel.close.tap()
    await expect(panel.panel).toBeHidden()
    await expect.poll(() => host.pageReceivesPointerAt(x, y)).toBe(true)

    // Hovering the corner opens the ribbon.
    const ribbon = new ExtensionRibbonPageObject(
        extension.inPage(browser),
        browser,
    )
    await ribbon.reveal()
    await ribbon.open()
    await expect(ribbon.ask).toBeVisible()
})

test('dragging the panel header moves the panel by the drag distance and keeps it inside the window; a header button does not drag', async ({
    app,
    screen,
    browser,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    const context = {
        app,
        screen,
        browser,
        extension,
        signedInExtension,
        extensionDb,
    }
    const { panel, panelChat, host } = await openAskPage(
        context,
        `${HEADERS}/Allow`,
    )
    await askWithShift(browser, extension)
    await expect(panelChat.messageField).toBeVisible({ timeout: 20_000 })
    const start = await panel.box()

    // The header's empty space moves the panel with the pointer.
    await panel.dragHeaderBy(-200, -120)
    await expect
        .poll(async () => {
            const box = await panel.box()
            return [Math.round(box.x - start.x), Math.round(box.y - start.y)]
        })
        .toEqual([-200, -120])

    // Pressing a header button and moving does not move the panel.
    const moved = await panel.box()
    await panel.dragButtonBy(panel.search, -100, -100)
    const afterButton = await panel.box()
    expect([Math.round(afterButton.x), Math.round(afterButton.y)]).toEqual([
        Math.round(moved.x),
        Math.round(moved.y),
    ])

    // A drag far past the top left stops at the window's edge.
    const viewport = await host.viewportSize()
    await panel.dragHeaderBy(-5_000, -5_000)
    await expect
        .poll(async () => {
            const box = await panel.box()
            return [Math.round(box.x), Math.round(box.y)]
        })
        .toEqual([0, 0])

    // And far past the bottom right, at the other edge, fully inside.
    await panel.dragHeaderBy(5_000, 5_000)
    await expect
        .poll(async () => {
            const box = await panel.box()
            return [
                Math.round(box.x + box.width),
                Math.round(box.y + box.height),
            ]
        })
        .toEqual([viewport.width, viewport.height])
    await expect(panel.panel).toBeVisible()
})

test('the header buttons Notes, Search and Ask switch the view inside the panel, and only the open view is pressed', async ({
    app,
    screen,
    browser,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    const context = {
        app,
        screen,
        browser,
        extension,
        signedInExtension,
        extensionDb,
    }
    const { panel, panelChat, sidebar } = await openAskPage(
        context,
        `${HEADERS}/Cache-Control`,
    )
    const inPanel = new ExtensionSidebarPageObject(panel.panel)
    const expectPressed = async (open: 'notes' | 'search' | 'ask') => {
        for (const view of ['notes', 'search', 'ask'] as const) {
            await expect(panel[view]).toHaveAttribute(
                'aria-pressed',
                view === open ? 'true' : 'false',
            )
        }
        await expect(panel.addTags).toHaveAttribute('aria-pressed', 'false')
    }

    await askWithShift(browser, extension)
    await expect(panelChat.messageField).toBeVisible({ timeout: 20_000 })
    await expectPressed('ask')

    await panel.notes.tap()
    await expect(inPanel.noteEditor).toBeVisible()
    await expectPressed('notes')

    await panel.search.tap()
    await expect(inPanel.librarySearch).toBeVisible()
    await expectPressed('search')

    await panel.askWithShift()
    await expect(panelChat.messageField).toBeVisible()
    await expectPressed('ask')

    // All of it happened in the panel; the docked sidebar never opened.
    await expect(panel.panel).toBeVisible()
    await expect(sidebar.actions).toBeHidden()
    await expect(panelChat.userMessages).toHaveCount(0)
})

test('"Add Tags" in the panel shows the tag picker inside it; a new tag is added to the page, and Escape returns to the chat', async ({
    app,
    screen,
    browser,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    const context = {
        app,
        screen,
        browser,
        extension,
        signedInExtension,
        extensionDb,
    }
    const url = `${HEADERS}/Connection`
    const { panel, panelChat } = await openAskPage(context, url)
    const picker = new ExtensionTagPickerPageObject(panel.panel)
    const tagName = `http-headers-${randomUUID().slice(0, 6)}`
    const userId = signedInExtension.id
    expect(
        await extensionDb.query(TAGS_BY_NAME_SQL, [userId, tagName]),
    ).toHaveLength(0)

    await askWithShift(browser, extension)
    await expect(panelChat.messageField).toBeVisible({ timeout: 20_000 })

    // The picker takes the chat's place inside the panel.
    await panel.addTags.tap()
    await expect(picker.searchField).toBeVisible()
    await expect(panel.addTags).toHaveAttribute('aria-pressed', 'true')
    await expect(panel.ask).toHaveAttribute('aria-pressed', 'false')
    // The chat behind the picker is out of the accessibility tree: no
    // composer, no Send, while the picker's field is in it.
    const panelTree = await panel.accessibilityTree(screen)
    expect(panelTree).toContain('textbox "Search or add tags"')
    expect(panelTree).not.toContain('textbox "Chat message"')
    expect(panelTree).not.toMatch(/button "Send"/)

    await picker.createTag(tagName)
    // Visible: the new tag is checked for the page.
    await expect(picker.selectedTag(tagName)).toBeVisible()
    // Persisted: one tag with that name, linked to this page (the link
    // waits for the unsaved page to be stored first).
    await expect
        .poll(
            async () =>
                (await extensionDb.query(PAGE_TAGS_SQL, [userId, url, tagName]))
                    .length,
            { timeout: 30_000 },
        )
        .toBe(1)
    expect(
        await extensionDb.query(TAGS_BY_NAME_SQL, [userId, tagName]),
    ).toHaveLength(1)

    // Escape leaves the picker for the view before it, in the open panel.
    await picker.close()
    await expect(picker.searchField).toBeHidden()
    await expect(panel.panel).toBeVisible()
    await expect(panelChat.messageField).toBeVisible()
    await expect(panel.addTags).toHaveAttribute('aria-pressed', 'false')
    await expect(panel.ask).toHaveAttribute('aria-pressed', 'true')
})

test('"Notes" and "Search" in the ribbon still open the docked sidebar, not the floating panel', async ({
    app,
    screen,
    browser,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    const context = {
        app,
        screen,
        browser,
        extension,
        signedInExtension,
        extensionDb,
    }
    const { panel, sidebar } = await openAskPage(context, `${HEADERS}/Date`)

    const ribbon = await openRibbon(browser, extension)
    await ribbon.notes.tap()
    await expect(sidebar.actions).toBeVisible()
    await expect(sidebar.showNotes).toHaveAttribute('aria-pressed', 'true')
    await expect(sidebar.noteEditor).toBeVisible()
    await expect(panel.panel).toBeHidden()

    await sidebar.closeSidebar.tap()
    await expect(ribbon.trigger).toBeVisible()
    const again = await openRibbon(browser, extension)
    await again.search.tap()
    await expect(sidebar.myLibrary).toHaveAttribute('aria-pressed', 'true')
    await expect(sidebar.librarySearch).toBeVisible()
    await expect(panel.panel).toBeHidden()
})
