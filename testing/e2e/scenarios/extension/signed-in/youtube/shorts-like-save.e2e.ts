import { expect } from 'e2e'
import { test } from '../../../../extension/fixtures.ts'
import { ExtensionYoutubeShortsPageObject } from '../../../../page-objects/extension-youtube-shorts-page-object.ts'
import { SettingsPageObject } from '../../../../page-objects/settings-page-object.ts'

// Real public YouTube Shorts.
const SHORT_ID = 'qO_k1cFiMBM'
const SHORT_URL = `https://www.youtube.com/shorts/${SHORT_ID}`
// Another Short for the step with Like turned off: a repeated save of the
// same URL and tag reuses the first save request, so only a Short this
// account has not saved shows whether the tap saved.
const OTHER_SHORT_ID = '1Ja_fqUehHA'
const OTHER_SHORT_URL = `https://www.youtube.com/shorts/${OTHER_SHORT_ID}`

// Save requests for this Short that carry the person's Like special tag.
const LIKE_SAVES_SQL = `
    select r.id, r.created_at
    from content_processing_requests r
    join user_tags t
      on t.user_id = r.user_id and t.special_type = 'like'
    where r.user_id = $1
      and r.original_payload->'data'->>'url' like $2
      and r.original_payload->'tag_ids' ? t.id::text`

const YOUTUBE_SHORTS_SETTING_SQL = `
    select settings->'youtubeShortsIntegration'->>'enabledSaveTypes' as enabled_save_types
    from user_profiles
    where id = $1`

test('liking a YouTube Short saves it with the Like tag when enabled, and stops saving when Like is disabled in Settings', async ({
    app,
    browser,
    screen,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    const params = [signedInExtension.id, `%/shorts/${SHORT_ID}`]
    const otherParams = [signedInExtension.id, `%/shorts/${OTHER_SHORT_ID}`]
    const before = await extensionDb.query(LIKE_SAVES_SQL, params)
    expect(await extensionDb.query(LIKE_SAVES_SQL, otherParams)).toHaveLength(0)
    const readEnabledSaveTypes = async () => {
        const rows = await extensionDb.query<{
            enabled_save_types: string | null
        }>(YOUTUBE_SHORTS_SETTING_SQL, [signedInExtension.id])
        const raw = rows[0]?.enabled_save_types
        return raw ? (JSON.parse(raw) as string[]) : null
    }

    await extension.openWebsite(browser, SHORT_URL)
    const shorts = new ExtensionYoutubeShortsPageObject(
        screen,
        extension.inPage(browser),
    )
    await shorts.declineCookiesIfAsked()
    await shorts.like.tap()

    await expect(shorts.anySaveNotification.first()).toBeVisible({
        timeout: 30_000,
    })
    await expect
        .poll(
            async () =>
                (await extensionDb.query(LIKE_SAVES_SQL, params)).length,
        )
        .toBe(before.length + 1)

    const settings = new SettingsPageObject(app, screen)
    await settings.goto()
    await settings.openPage('Integrations')
    const likeSwitch = settings.switchNamed('Toggle YouTube Shorts Like')
    await expect(likeSwitch).toBeChecked()
    await likeSwitch.click()
    await expect(likeSwitch).not.toBeChecked()
    await expect.poll(readEnabledSaveTypes).toEqual(['bookmark'])

    try {
        await extension.openWebsite(browser, OTHER_SHORT_URL)
        await shorts.declineCookiesIfAsked()
        await shorts.like.tap()
        const [shortsTab] = browser.tabs()

        // An ignored Like shows nothing. The Short stays open while Like is
        // turned back on in another tab; its one save request must come from
        // the Like after that, not from the tap before.
        await browser.newTab()
        await settings.goto()
        await settings.openPage('Integrations')
        await likeSwitch.click()
        await expect(likeSwitch).toBeChecked()
        await expect.poll(readEnabledSaveTypes).toContain('like')
        const [{ now: likeTurnedOnAt }] = await extensionDb.query<{
            now: Date
        }>('select now()')

        await shortsTab!.activate()
        await shorts.like.tap()
        await expect(shorts.savedNotification).toBeVisible({ timeout: 30_000 })
        const otherSaves = await extensionDb.query<{ created_at: Date }>(
            LIKE_SAVES_SQL,
            otherParams,
        )
        expect(otherSaves).toHaveLength(1)
        expect(otherSaves[0]!.created_at.getTime()).toBeGreaterThan(
            likeTurnedOnAt!.getTime(),
        )
    } finally {
        // Leave the shared extension profile with default Like enabled.
        await settings.goto()
        await settings.openPage('Integrations')
        const restoreLike = settings.switchNamed('Toggle YouTube Shorts Like')
        if (!(await restoreLike.isChecked())) {
            await restoreLike.click()
            await expect(restoreLike).toBeChecked()
        }
    }
})
