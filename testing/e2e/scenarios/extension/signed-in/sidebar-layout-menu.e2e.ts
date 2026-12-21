import { expect } from 'e2e'
import { test } from '../../../extension/fixtures.ts'
import {
    askWithShift,
    openAskPage,
    restoreFloatingLayout,
} from '../../../extension/sidebar-layout-fixtures.ts'

// "Sidebar layout" (in the floating panel's header and the docked sidebar's
// rail) picks Side by side, Sidebar overlay or Floating. The choice is a
// device setting (kept in the browser), so the persisted proof is that it
// survives a reload; every scenario puts it back to Floating with the
// sidebar mode on overlay (the defaults) at the end. Opening Ask AI with
// Shift sends nothing. Real public MDN pages, one per scenario.
const HEADERS =
    'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers'

test('the layout menu in the panel switches between floating, docked beside the page and docked over it; Escape closes only the menu', async ({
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
    const url = `${HEADERS}/Content-Length`
    const { panel, panelChat, sidebar, host } = await openAskPage(context, url)
    const fullWidth = await host.contentWidth()

    await askWithShift(browser, extension)
    await expect(panelChat.messageField).toBeVisible({ timeout: 20_000 })

    // The menu marks the current layout.
    await panel.layout.tap()
    await expect(panel.layoutMenu).toBeVisible()
    await expect(panel.layoutOption('Floating')).toHaveAttribute(
        'aria-checked',
        'true',
    )
    for (const name of ['Side by side', 'Sidebar overlay'] as const) {
        await expect(panel.layoutOption(name)).toHaveAttribute(
            'aria-checked',
            'false',
        )
    }
    // Escape closes the menu and leaves the panel open.
    await browser.keyboard.press('Escape')
    await expect(panel.layoutMenu).toBeHidden()
    await expect(panel.panel).toBeVisible()

    try {
        // Side by side: docked, and the page makes room.
        await panel.chooseLayout('Side by side')
        await expect(panel.panel).toBeHidden()
        await expect(sidebar.actions).toBeVisible()
        await expect.poll(() => host.contentWidth()).toBeLessThan(fullWidth)

        // Sidebar overlay: docked over the page at its full width.
        await sidebar.layout.tap()
        await expect(sidebar.layoutOption('Side by side')).toHaveAttribute(
            'aria-checked',
            'true',
        )
        await sidebar.layoutOption('Sidebar overlay').tap()
        await expect(sidebar.actions).toBeVisible()
        await expect.poll(() => host.contentWidth()).toBe(fullWidth)

        await sidebar.chooseLayout('Floating')
        await expect(panel.panel).toBeVisible()
        await expect(sidebar.actions).toBeHidden()
        expect(await host.contentWidth()).toBe(fullWidth)
    } finally {
        await restoreFloatingLayout(browser, extension, url)
    }
})

test('the chosen layout stays after a reload: Side by side opens Ask AI docked, Floating opens it as the panel again', async ({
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
    const url = `${HEADERS}/Content-Type`
    const { panel, panelChat, chat, sidebar, host } = await openAskPage(
        context,
        url,
    )
    const fullWidth = await host.contentWidth()

    try {
        await askWithShift(browser, extension)
        await expect(panelChat.messageField).toBeVisible({ timeout: 20_000 })
        await panel.chooseLayout('Side by side')
        await expect(sidebar.actions).toBeVisible()

        // After a reload, Ask AI opens docked beside the page.
        await extension.openWebsite(browser, url)
        await askWithShift(browser, extension)
        await expect(chat.messageField).toBeVisible({ timeout: 20_000 })
        await expect(sidebar.actions).toBeVisible()
        await expect(panel.panel).toBeHidden()
        await expect.poll(() => host.contentWidth()).toBeLessThan(fullWidth)

        await sidebar.chooseLayout('Floating')
        await expect(panel.panel).toBeVisible()

        // After a reload, Ask AI opens as the floating panel again.
        await extension.openWebsite(browser, url)
        await askWithShift(browser, extension)
        await expect(panel.panel).toBeVisible()
        await expect(panelChat.messageField).toBeVisible({ timeout: 20_000 })
        await expect(sidebar.actions).toBeHidden()
        expect(await host.contentWidth()).toBe(fullWidth)
    } finally {
        await restoreFloatingLayout(browser, extension, url)
    }
})
