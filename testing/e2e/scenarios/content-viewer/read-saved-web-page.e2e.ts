import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { signIn, test } from '../../fixtures.ts'
import { SignInPageObject } from '../../page-objects/sign-in-page-object.ts'
import { ViewerPageObject } from '../../page-objects/viewer-page-object.ts'

// A stable, non-political public article. Its title comes from the save.
const ARTICLE_URL = 'https://en.wikipedia.org/wiki/Photosynthesis'
// A section title in the live article's table of contents.
const ARTICLE_SECTION = 'Calvin cycle'
// A well-formed id that no content has.
const MISSING_CONTENT_ID = '00000000-0000-4000-8000-000000000000'

describe('read a saved web page in the Memex reader', () => {
    test('shows the saved page with a link to the original, also after a reload', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const seeded = await accounts.seeded('library')
        const saved = seeded.page(ARTICLE_URL)
        await signIn(app, browser, seeded.account)
        const viewer = new ViewerPageObject(app, screen, browser)

        await viewer.open(saved.id)

        await expect(viewer.title(saved.title!)).toBeVisible()
        await expect(viewer.openOriginalLink).toHaveAttribute(
            'href',
            ARTICLE_URL,
        )
        await expect(viewer.documentText(ARTICLE_SECTION)).toBeVisible({
            timeout: 30_000,
        })
        await expect(viewer.noteEditor).toBeVisible()
        await expect(viewer.noNotesYet).toBeVisible()
        await browser.reload()
        await expect(viewer.title(saved.title!)).toBeVisible()
        await expect(viewer.documentText(ARTICLE_SECTION)).toBeVisible({
            timeout: 30_000,
        })
    })

    test('says nothing was found for an id that has no content', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const { account } = await accounts.seeded('empty')
        await signIn(app, browser, account)
        const viewer = new ViewerPageObject(app, screen, browser)

        await viewer.open(MISSING_CONTENT_ID)

        await expect(viewer.notFoundMessage).toBeVisible({ timeout: 30_000 })
        await expect(viewer.openOriginalLink).toBeHidden()
    })

    test('sends a visitor who is not signed in to sign in', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const seeded = await accounts.seeded('library')
        const saved = seeded.page(ARTICLE_URL)
        const viewer = new ViewerPageObject(app, screen, browser)
        const signInPage = new SignInPageObject(app, screen)

        await viewer.open(saved.id)

        await expect(signInPage.heading).toBeVisible({ timeout: 30_000 })
        await expect(viewer.documentText(ARTICLE_SECTION)).toBeHidden()
    })
})
