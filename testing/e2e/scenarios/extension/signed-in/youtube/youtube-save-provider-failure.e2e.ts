import { expect } from 'e2e'
import { test } from '../../../../extension/fixtures.ts'
import { ExtensionSidebarPageObject } from '../../../../page-objects/extension-sidebar-page-object.ts'
import { ExtensionYoutubePageObject } from '../../../../page-objects/extension-youtube-page-object.ts'

// "Me at the zoo" (19 s, the first YouTube video): real, short, neutral.
const ZOO_VIDEO = 'https://www.youtube.com/watch?v=jNQXAC9IVRw'
const ZOO_VIDEO_ID = 'jNQXAC9IVRw'

// The account's library entries for a video, by its video id.
const SAVED_VIDEO_SQL = `
    select ce.id
    from user_content_entities uce
    join content_entities ce on ce.id = uce.content_id
    where uce.user_id = $1 and ce.metadata->>'url' like $2
      and coalesce(ce.metadata->>'unsaved', 'false') <> 'true'`

// The failure is real: the namespace's SocialCrawl account answers every
// YouTube request with 402 INSUFFICIENT_CREDITS (2026-12-08). Once it has
// credits again, this scenario no longer reaches its failure path.
test('a failed YouTube save shows a short error the person can see next to the open sidebar, and saves nothing', async ({
    browser,
    screen,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    const params = [signedInExtension.id, `%${ZOO_VIDEO_ID}%`]
    expect(await extensionDb.query(SAVED_VIDEO_SQL, params)).toHaveLength(0)

    await extension.openWebsite(browser, ZOO_VIDEO)
    const youtube = new ExtensionYoutubePageObject(
        screen,
        browser,
        extension.inPage(browser),
    )
    await youtube.declineCookiesIfAsked()
    await browser.keyboard.press('Alt+n')
    const sidebar = new ExtensionSidebarPageObject(extension.inPage(browser))
    await sidebar.savePage.tap()

    // Visible: a short error, without the provider's response, its name or
    // the account it answered for.
    const toast = sidebar.notification
    await expect(toast).toBeVisible({ timeout: 60_000 })
    const toastText = (await toast.textContent()) ?? ''
    expect(toastText).toContain(
        "Couldn't save this video right now. Please try again later.",
    )
    expect(toastText).not.toContain('{')
    expect(toastText.toLowerCase()).not.toContain('provider')
    expect(toastText.toLowerCase()).not.toContain('socialcrawl')
    expect(toastText.toLowerCase()).not.toContain('credits')
    expect(toastText).not.toContain('@')

    // Visible where the person looks: inside the window and not under the
    // open sidebar (left of its edge).
    // The toast slides in from below, so wait for where it settles.
    const viewportHeight = await browser.evaluate(() => window.innerHeight)
    const sidebarEdge = (await sidebar.resizeHandle.boundingBox())!
    await expect
        .poll(async () => {
            const box = (await toast.boundingBox())!
            return (
                box.x >= 0 &&
                box.y >= 0 &&
                box.y + box.height <= viewportHeight &&
                box.x + box.width <= sidebarEdge.x + sidebarEdge.width
            )
        })
        .toBe(true)

    // Persisted: nothing was saved for this video.
    expect(await extensionDb.query(SAVED_VIDEO_SQL, params)).toHaveLength(0)
    await expect(sidebar.savePage).toBeVisible()
})
