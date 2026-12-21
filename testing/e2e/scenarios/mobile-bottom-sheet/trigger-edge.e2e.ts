import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { signIn, test } from '../../fixtures.ts'
import { BottomSheetPageObject } from '../../page-objects/bottom-sheet-page-object.ts'
import {
    PHONE_VIEWPORT,
    PhoneDashboardPageObject,
} from '../../page-objects/phone-dashboard-page-object.ts'

describe('phone sheet opening edge', () => {
    for (const [position, offset, edge] of [
        ['one pixel above', -1, 'top'],
        ['exactly at', 0, 'bottom'],
        ['one pixel below', 1, 'bottom'],
    ] as const) {
        test(`Settings centered ${position} the 20% line opens the account menu from the ${edge}`, async ({
            app,
            browser,
            screen,
            accounts,
        }) => {
            const { account } = await accounts.seeded('empty')
            await signIn(app, browser, account)
            const dashboard = new PhoneDashboardPageObject(app, browser, screen)
            const sheets = new BottomSheetPageObject(screen)
            await dashboard.goto()
            await expect(dashboard.settingsButton).toBeVisible()

            // The button is fixed to the top. Move the 20% line around its
            // actual center, then verify the layout again before activating it.
            const height = ((await dashboard.settingsCenterY()) - offset) * 5
            await browser.setViewport({ ...PHONE_VIEWPORT, height })
            const center = await dashboard.settingsCenterY()
            expect(center - height / 5).toBe(offset)
            expect(center).toBeLessThan(height / 4)

            await dashboard.settingsButton.click()
            await expect(sheets.sheet('Account menu')).toBeVisible()
            await expect
                .poll(() => sheets.settledEdge('Account menu', height))
                .toBe(edge)
        })
    }

    test('a tap on the article body without a button anchor opens actions from the bottom', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const seeded = await accounts.seeded('otherReader')
        const article = seeded.page('https://en.wikipedia.org/wiki/Tardigrade')
        await signIn(app, browser, seeded.account)
        const dashboard = new PhoneDashboardPageObject(app, browser, screen)
        const sheets = new BottomSheetPageObject(screen)
        await dashboard.goto()
        await expect(dashboard.card(article.title!)).toBeVisible()

        await dashboard.tapCard(article.title!)
        await expect(sheets.cardActionsSheet).toBeVisible()
        await expect
            .poll(() =>
                sheets.settledEdge('Memex bottom sheet', PHONE_VIEWPORT.height),
            )
            .toBe('bottom')
    })
})
