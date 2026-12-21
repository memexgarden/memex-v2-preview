import type { Browser, WebApp } from '@e2e-dev/web'
import { expect, type Screen } from 'e2e'
import { ExtensionFloatingPanelPageObject } from '../page-objects/extension-floating-panel-page-object.ts'
import { ExtensionHostPageObject } from '../page-objects/extension-host-page-object.ts'
import { ExtensionSidebarChatPageObject } from '../page-objects/extension-sidebar-chat-page-object.ts'
import { ExtensionSidebarPageObject } from '../page-objects/extension-sidebar-page-object.ts'
import { connectOpenRouterInSettings } from './ai-provider-fixtures.ts'
import type { ExtensionDatabase, ExtensionTestUser } from './fixtures.ts'
import { openRibbon, type ExtensionHarness } from './helpers.ts'

export interface AskPageFixtures {
    app: WebApp
    screen: Screen
    browser: Browser
    extension: ExtensionHarness
    signedInExtension: ExtensionTestUser
    extensionDb: ExtensionDatabase
}

/**
 * Prerequisite for the floating panel scenarios: an AI provider connected
 * (without one, Ask shows "Connect your AI to ask questions" instead of the
 * composer), then `url` open. Returns the page objects around the panel.
 */
export async function openAskPage(fixtures: AskPageFixtures, url: string) {
    const { browser, extension } = fixtures
    await connectOpenRouterInSettings(
        fixtures.app,
        fixtures.screen,
        extension.namespace,
        fixtures.extensionDb,
        fixtures.signedInExtension,
    )
    await extension.openWebsite(browser, url)
    const inPage = extension.inPage(browser)
    const panel = new ExtensionFloatingPanelPageObject(inPage, browser)
    return {
        panel,
        host: new ExtensionHostPageObject(browser),
        sidebar: new ExtensionSidebarPageObject(inPage),
        /** The chat inside the floating panel. */
        panelChat: new ExtensionSidebarChatPageObject(panel.panel),
        /** The chat wherever it shows (panel or docked sidebar). */
        chat: new ExtensionSidebarChatPageObject(inPage),
    }
}

/**
 * Shift with "Ask" in the ribbon: opens the chat composer with the page as
 * its reference and sends nothing (no AI request).
 */
export async function askWithShift(
    browser: Browser,
    extension: ExtensionHarness,
): Promise<void> {
    const ribbon = await openRibbon(browser, extension)
    await ribbon.askWithShift()
}

/**
 * Cleanup for scenarios that change the sidebar layout, a device setting the
 * signed-in scenarios share: leaves the docked sidebar's mode on overlay and
 * Ask AI on Floating (the defaults), through the layout menu. Ends with the
 * docked sidebar open as an overlay (Alt+N) at the page's full width. It does
 * not use Ask, so it needs no AI provider: without one, Ask shows provider
 * setup instead of the panel.
 */
export async function restoreFloatingLayout(
    browser: Browser,
    extension: ExtensionHarness,
    url: string,
): Promise<void> {
    const inPage = extension.inPage(browser)
    const sidebar = new ExtensionSidebarPageObject(inPage)
    const panel = new ExtensionFloatingPanelPageObject(inPage, browser)
    const host = new ExtensionHostPageObject(browser)
    await extension.openWebsite(browser, url)
    const fullWidth = await host.contentWidth()
    // Notes always open docked, whatever the layout.
    await browser.keyboard.press('Alt+n')
    await sidebar.layout.tap()
    const sideBySide = sidebar.layoutOption('Side by side')
    if ((await sideBySide.getAttribute('aria-checked')) === 'true') {
        await sidebar.layoutOption('Sidebar overlay').tap()
        await sidebar.layout.tap()
    }
    await sidebar.layoutOption('Floating').tap()
    await expect(panel.panel).toBeVisible()
    await panel.close.tap()
    await expect(panel.panel).toBeHidden()
    await browser.keyboard.press('Alt+n')
    await expect(sidebar.actions).toBeVisible()
    await expect.poll(() => host.contentWidth()).toBe(fullWidth)
}
