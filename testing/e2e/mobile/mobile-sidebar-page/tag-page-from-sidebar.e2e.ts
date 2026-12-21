// Workflow: tag-page-from-sidebar (testing/e2e/coverage-plan/mobile.md).
import { describe } from '@e2e-dev/mobile'
import { expect, type Locator } from 'e2e'
import { launchSignedIn, platform, savePage, test } from '../fixtures.ts'
import { InAppBrowserPageObject } from '../../page-objects/mobile/in-app-browser-page-object.ts'
import { MobileDashboardPageObject } from '../../page-objects/mobile/mobile-dashboard-page-object.ts'

const ARTICLE_URL = 'https://en.wikipedia.org/wiki/Photosynthesis'
// What the person types; user input, not a content expectation.
const NEW_TAG = 'Plant biology'

/**
 * Waits until the tag sheet has finished sliding in: two reads find the
 * control at the same place. The sheet shows up seconds after "Add Tags" (it
 * loads first), so the runner's transition wait, which counts from the last
 * action, has run out by then, and Android WebView reports a sliding control
 * where it is in that frame. A tap on "Show last used tags" mid-slide landed on
 * the selected tag row the sheet was carrying up under the finger and removed
 * the tag (DELETE /user_content_entity_tags during the reopen).
 */
async function expectAtRest(control: Locator): Promise<void> {
    let previous: Awaited<ReturnType<Locator['boundingBox']>> = null
    await expect
        .poll(
            async () => {
                const box = await control.boundingBox()
                const atRest =
                    box != null &&
                    previous != null &&
                    box.x === previous.x &&
                    box.y === previous.y &&
                    box.width === previous.width &&
                    box.height === previous.height
                previous = box
                return atRest
            },
            { timeout: 30_000 },
        )
        .toBe(true)
}

describe('tag a page from the in-app sidebar', () => {
    test('a tag created in the footer tag picker is stored on the page and selected after reopening', async ({
        app,
        device,
        screen,
        accounts,
        backend,
    }) => {
        const account = await accounts.create()
        const saved = await savePage(account, ARTICLE_URL)
        if (!saved.title)
            throw new Error(`${ARTICLE_URL} was saved without a title.`)
        const dashboard = new MobileDashboardPageObject(screen)
        const browser = new InAppBrowserPageObject(screen, device)
        await launchSignedIn(app, device, screen, account)
        await dashboard.openInAppBrowser(saved.title)
        await expect(browser.addTagsButton).toBeVisible({ timeout: 60_000 })

        await browser.addTagsButton.tap()
        // A new account's picker opens on its (empty) Favourites list.
        await expectAtRest(browser.lastUsedTagsTab)
        await browser.lastUsedTagsTab.tap()
        // The picker autofocuses its field without raising the keyboard; a
        // person taps it first. It filters on each keystroke.
        await browser.tagSearchField.tap()
        await browser.tagSearchField.pressSequentially(NEW_TAG)
        await browser.createTagOption(NEW_TAG).tap()
        // iOS reports the row's "Selected" checkbox as a checked switch.
        // Android WebView reports no checked state for web checkboxes to
        // UIAutomator (not even a native <input type="checkbox">), so there
        // the oracle is the row's own selected state (aria-selected).
        const expectTagSelected = () =>
            platform === 'android'
                ? expect(browser.pickerTagRow(NEW_TAG)).toBeSelected()
                : expect(browser.tagSelectedToggles).toBeChecked()

        // The only tag of the account, created and checked for this page.
        await expect(browser.pickerTag(NEW_TAG)).toBeVisible({
            timeout: 30_000,
        })
        await expectTagSelected()
        // Persisted: the new tag, on this page.
        let tagId: string | undefined
        await expect
            .poll(
                async () => {
                    const tags = await backend.rows<{
                        id: string
                        name: string
                    }>(account, 'user_tags', { name: `eq.${NEW_TAG}` })
                    tagId = tags[0]?.id
                    return tags.length
                },
                { timeout: 30_000 },
            )
            .toBe(1)
        await expect
            .poll(
                async () =>
                    (
                        await backend.rows<{ tag_id: string }>(
                            account,
                            'user_content_entity_tags',
                            { content_entity_id: `eq.${saved.id}` },
                        )
                    ).map((link) => link.tag_id),
                { timeout: 30_000 },
            )
            .toEqual([tagId])

        // Reopen the page: the picker shows the tag as selected.
        // Close the open picker first, then leave the page.
        await browser.closeSidebarPanel()
        await expect(browser.tagSearchField).toBeHidden({ timeout: 30_000 })
        await expect(browser.page(saved.title)).toBeVisible()
        await browser.backButton.tap()
        await expect(browser.page(saved.title)).toBeHidden({ timeout: 30_000 })
        await expect(dashboard.visibleResultTitle(saved.title)).toBeVisible()
        await dashboard.visibleResultTitle(saved.title).tap()
        await dashboard.annotateAction.tap()
        await expect(browser.addTagsButton).toBeVisible({ timeout: 60_000 })
        await browser.addTagsButton.tap()
        await expectAtRest(browser.lastUsedTagsTab)
        await browser.lastUsedTagsTab.tap()
        await expect(browser.pickerTag(NEW_TAG)).toBeVisible({
            timeout: 30_000,
        })
        await expectTagSelected()
    })
})
