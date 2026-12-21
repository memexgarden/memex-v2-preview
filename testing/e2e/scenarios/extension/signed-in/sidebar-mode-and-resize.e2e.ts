import type { Browser } from '@e2e-dev/web'
import { expect } from 'e2e'
import { test } from '../../../extension/fixtures.ts'
import { restoreFloatingLayout } from '../../../extension/sidebar-layout-fixtures.ts'
import { ExtensionHostPageObject } from '../../../page-objects/extension-host-page-object.ts'
import { ExtensionSidebarPageObject } from '../../../page-objects/extension-sidebar-page-object.ts'

// The sidebar mode and width are device settings (kept in the browser), so
// the persisted proof is that they survive a reload. The mode is picked in
// the rail's "Sidebar layout" menu, which also holds Ask AI's Floating
// layout; each test leaves the shared profile in overlay mode with Ask AI
// floating for the scenarios after it.

const STATUS_PAGES =
    'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status'

/** The layout the rail's menu marks as current; closes the menu again. */
async function checkedLayout(
    browser: Browser,
    sidebar: ExtensionSidebarPageObject,
): Promise<string[]> {
    await sidebar.layout.tap()
    const checked: string[] = []
    for (const name of ['Side by side', 'Sidebar overlay'] as const) {
        const option = sidebar.layoutOption(name)
        await option.waitFor({ state: 'visible' })
        if ((await option.getAttribute('aria-checked')) === 'true') {
            checked.push(name)
        }
    }
    await browser.keyboard.press('Escape')
    await sidebar.layoutOption('Side by side').waitFor({ state: 'hidden' })
    return checked
}

test('a person puts the sidebar beside the page and widens it, and both stay after a reload', async ({
    browser,
    extension,
    signedInExtension,
}) => {
    expect(signedInExtension.id).toBeTruthy()
    const pageUrl = `${STATUS_PAGES}/501`
    await extension.openWebsite(browser, pageUrl)
    const host = new ExtensionHostPageObject(browser)
    const sidebar = new ExtensionSidebarPageObject(extension.inPage(browser))
    const fullWidth = await host.contentWidth()

    // Overlay (the default): the sidebar lies over the page.
    await browser.keyboard.press('Alt+n')
    expect(await checkedLayout(browser, sidebar)).toEqual(['Sidebar overlay'])
    expect(await host.contentWidth()).toBe(fullWidth)

    try {
        // Side-by-side: the page makes room for the sidebar.
        await sidebar.chooseLayout('Side by side')
        await expect.poll(() => host.contentWidth()).toBeLessThan(fullWidth)
        expect(await checkedLayout(browser, sidebar)).toEqual(['Side by side'])
        const besideWidth = await host.contentWidth()

        // Dragging the handle 120 px to the left widens the sidebar.
        await sidebar.dragResizeHandle(browser, -120)
        await expect
            .poll(() => host.contentWidth())
            .toBeLessThanOrEqual(besideWidth - 100)
        const widenedWidth = await host.contentWidth()

        // After a reload the sidebar opens beside the page, as wide as before.
        await extension.openWebsite(browser, pageUrl)
        await browser.keyboard.press('Alt+n')
        await expect.poll(() => host.contentWidth()).toBe(widenedWidth)
        expect(await checkedLayout(browser, sidebar)).toEqual(['Side by side'])

        // Dragging back to the right narrows it again.
        await sidebar.dragResizeHandle(browser, 120)
        await expect
            .poll(() => host.contentWidth())
            .toBeGreaterThan(widenedWidth + 50)
        // Leave the width as it was for later scenarios (a drag can stop a
        // few pixels short, so finish with the remaining distance).
        for (let i = 0; i < 3; i++) {
            const remaining = besideWidth - (await host.contentWidth())
            if (Math.abs(remaining) <= 5) break
            await sidebar.dragResizeHandle(browser, remaining)
        }
    } finally {
        await restoreFloatingLayout(browser, extension, pageUrl)
    }
    // Overlay again: the page has its full width with the sidebar open.
    expect(await host.contentWidth()).toBe(fullWidth)
})

test('after a reload, switching the sidebar back to overlay is kept for the next page load', async ({
    browser,
    extension,
    signedInExtension,
}) => {
    expect(signedInExtension.id).toBeTruthy()
    const pageUrl = `${STATUS_PAGES}/503`
    const host = new ExtensionHostPageObject(browser)
    const sidebar = new ExtensionSidebarPageObject(extension.inPage(browser))
    try {
        // Prerequisite: side-by-side stored on an earlier page load.
        await extension.openWebsite(browser, pageUrl)
        const fullWidth = await host.contentWidth()
        await browser.keyboard.press('Alt+n')
        await sidebar.chooseLayout('Side by side')
        await expect.poll(() => host.contentWidth()).toBeLessThan(fullWidth)

        // The action: on the next page load, switch back to overlay.
        await extension.openWebsite(browser, pageUrl)
        await browser.keyboard.press('Alt+n')
        await sidebar.chooseLayout('Sidebar overlay')
        await expect.poll(() => host.contentWidth()).toBe(fullWidth)
        expect(await checkedLayout(browser, sidebar)).toEqual([
            'Sidebar overlay',
        ])

        // Persisted: the next page load opens the sidebar as an overlay.
        await extension.openWebsite(browser, pageUrl)
        await browser.keyboard.press('Alt+n')
        expect(await checkedLayout(browser, sidebar)).toEqual([
            'Sidebar overlay',
        ])
        expect(await host.contentWidth()).toBe(fullWidth)
    } finally {
        await restoreFloatingLayout(browser, extension, pageUrl)
    }
})
