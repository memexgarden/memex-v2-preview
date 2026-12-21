// Workflow: open-saved-page-in-in-app-browser (testing/e2e/coverage-plan/mobile.md).
import { describe } from '@e2e-dev/mobile'
import { expect } from 'e2e'
import { launchSignedIn, savePage, test } from '../fixtures.ts'
import { InAppBrowserPageObject } from '../../page-objects/mobile/in-app-browser-page-object.ts'
import { MobileDashboardPageObject } from '../../page-objects/mobile/mobile-dashboard-page-object.ts'

// A real, stable public article; its title comes from the backend's own
// fetch of the live page.
const ARTICLE_URL = 'https://en.wikipedia.org/wiki/Photosynthesis'

describe('open a saved page in the in-app browser', () => {
    test('opens the live page with the Memex bar, goes back, and opens it again', async ({
        app,
        device,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        const saved = await savePage(account, ARTICLE_URL)
        if (!saved.title)
            throw new Error(`${ARTICLE_URL} was saved without a title.`)
        const dashboard = new MobileDashboardPageObject(screen)
        const browser = new InAppBrowserPageObject(screen, device)
        await launchSignedIn(app, device, screen, account)
        await expect(dashboard.resultTitle(saved.title)).toBeVisible({
            timeout: 60_000,
        })

        await dashboard.openInAppBrowser(saved.title)

        // The live page loaded in its own WebView, with the Memex chrome.
        await expect(browser.page(saved.title)).toBeVisible({ timeout: 60_000 })
        // The chrome lives in its own (sidebar) WebView, which loads after the page.
        await expect(browser.backButton).toBeVisible({ timeout: 60_000 })
        await expect(browser.savedButton).toBeVisible()
        await expect(browser.notesButton).toBeVisible()

        await browser.backButton.tap()
        await expect(browser.page(saved.title)).toBeHidden()
        await expect(dashboard.resultTitle(saved.title)).toBeVisible()

        // Regression 2026-11-30: the chrome must come back on a second open.
        await dashboard.openInAppBrowser(saved.title)
        await expect(browser.page(saved.title)).toBeVisible({ timeout: 60_000 })
        await expect(browser.savedButton).toBeVisible()
        await expect(browser.notesButton).toBeVisible()
    })
})
