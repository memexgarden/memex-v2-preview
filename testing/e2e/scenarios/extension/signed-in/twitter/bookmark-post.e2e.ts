import { expect } from 'e2e'
import { test } from '../../../../extension/fixtures.ts'
import { ExtensionXPostPageObject } from '../../../../page-objects/extension-x-post-page-object.ts'

// A real public X post (a software release announcement). The scenario needs
// E2E_EXTENSION_USER_AGENT: x.com answers a "HeadlessChrome" user agent with
// an HTTP error.
const POST_ID = '2131079724319506701'
const POST_URL = `https://x.com/anomalyco/status/${POST_ID}`

// Save requests for this post that carry the person's Bookmark tag.
const BOOKMARK_SAVES_SQL = `
    select r.id
    from content_processing_requests r
    join user_tags t
      on t.user_id = r.user_id and t.special_type = 'bookmark'
    where r.user_id = $1
      and r.original_payload->'data'->>'url' like $2
      and r.original_payload->'tag_ids' ? t.id::text`

test("a person bookmarks a post with X's own Bookmark button and Memex saves it with the Bookmark tag", async ({
    browser,
    screen,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    const params = [signedInExtension.id, `%/status/${POST_ID}`]
    const before = await extensionDb.query(BOOKMARK_SAVES_SQL, params)

    await extension.openWebsite(browser, POST_URL)
    const post = new ExtensionXPostPageObject(screen, extension.inPage(browser))
    await post.bookmark.tap()

    // Visible: the extension reports the save.
    await expect(post.savedNotification).toBeVisible({ timeout: 30_000 })
    // Persisted: this click created one save of the post with the Bookmark tag.
    await expect
        .poll(
            async () =>
                (await extensionDb.query(BOOKMARK_SAVES_SQL, params)).length,
        )
        .toBe(before.length + 1)
})
