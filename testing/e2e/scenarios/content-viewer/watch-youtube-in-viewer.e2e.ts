import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { savePage, signIn, test } from '../../fixtures.ts'
import { ViewerPageObject } from '../../page-objects/viewer-page-object.ts'

// A short public-domain educational video (the first YouTube upload).
const YOUTUBE_VIDEO = 'https://www.youtube.com/watch?v=jNQXAC9IVRw'

describe('watch a saved YouTube video in the Memex reader', () => {
    test(
        'opens the video with its title',
        {
            timeout: 180_000,
            fail: 'Blocked: the local SocialCrawl account has 0 credits (402 INSUFFICIENT_CREDITS)',
        },
        async ({ app, browser, screen, accounts }) => {
            const account = await accounts.create()
            // Saving is not the action under test here.
            const saved = await savePage(account, YOUTUBE_VIDEO)
            await signIn(app, browser, account)
            const viewer = new ViewerPageObject(app, screen)

            await viewer.open(saved.id)

            await expect(viewer.title(saved.title!)).toBeVisible({
                timeout: 30_000,
            })
            await expect(viewer.openOriginalLink).toBeVisible()
        },
    )
})
