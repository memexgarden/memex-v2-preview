import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { savePage, signIn, test } from '../../fixtures.ts'
import { ViewerPageObject } from '../../page-objects/viewer-page-object.ts'

// arXiv 1706.03762v7; stored canonically at <id>/<id>.pdf in object storage.
const PAPER_URL = 'https://arxiv.org/pdf/1706.03762v7'
// The title printed on the paper's first page, and its page count.
const PAPER_TITLE = 'Attention Is All You Need'
const PAPER_PAGES = 15

describe('read a saved PDF in the Memex reader', () => {
    test(
        'opens the stored copy of the paper without asking for the file',
        {
            timeout: 300_000,
        },
        async ({ app, browser, screen, accounts }) => {
            const account = await accounts.create()
            // Saving is not the action under test here.
            const saved = await savePage(account, PAPER_URL)
            await signIn(app, browser, account)
            const viewer = new ViewerPageObject(app, screen)

            await viewer.open(saved.id)

            await expect(viewer.title(PAPER_TITLE)).toBeVisible()
            await expect(viewer.nextPageButton).toBeVisible({ timeout: 30_000 })
            await expect(viewer.choosePdfFileButton).toBeHidden()
            await expect(viewer.pageCount(PAPER_PAGES)).toBeVisible()
        },
    )

    test(
        'shows every page and zooms in on the opened PDF',
        { timeout: 300_000 },
        async ({ app, browser, screen, accounts }) => {
            const account = await accounts.create()
            const saved = await savePage(account, PAPER_URL)
            await signIn(app, browser, account)
            const viewer = new ViewerPageObject(app, screen)
            await viewer.open(saved.id)
            await expect(viewer.title(PAPER_TITLE)).toBeVisible()

            await expect(viewer.nextPageButton).toBeVisible({ timeout: 30_000 })
            await expect(viewer.pageCount(PAPER_PAGES)).toBeVisible()
            const zoomBefore =
                (await viewer.zoomControlsButton.textContent())!.trim()
            expect(zoomBefore).toMatch(/^\d+%$/)
            await viewer.zoomControlsButton.click()
            await viewer.zoomInButton.click()
            await expect(viewer.zoomPercentageField).not.toHaveValue(
                zoomBefore.replace('%', ''),
            )
        },
    )
})
