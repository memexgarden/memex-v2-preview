import { expect } from 'e2e'
import { savePage, signInMobileHost, test } from '../../fixtures.ts'
import { openMobileWebViews } from '../../mobile/webviews/fixtures.ts'
import { MobileWebViewsPageObject } from '../../page-objects/mobile-webviews-page-object.ts'
import { PHONE_VIEWPORT } from '../../page-objects/phone-dashboard-page-object.ts'

const article = 'https://www.rfc-editor.org/rfc/rfc9309.html'

test(
    'Mobile WebViews keep the page header clear and open More from the top',
    { timeout: 90000 },
    async ({ app, browser, screen, accounts }) => {
        const account = await accounts.create()
        const saved = await savePage(account, article)
        await signInMobileHost(app, browser, account)
        const reader = new MobileWebViewsPageObject(app, screen, browser)
        await openMobileWebViews(app, browser, saved)
        await expect(reader.phoneMoreButton).toBeVisible({ timeout: 30000 })
        await expect(reader.publisher).toBeVisible()
        const header = await reader.publisher.boundingBox()
        const button = await reader.phoneMoreButton.boundingBox()
        if (!header || !button)
            throw new Error('Missing header or More control')
        expect(header.y).toBeGreaterThanOrEqual(button.y + button.height)
        expect(button.y + button.height / 2).toBeLessThan(
            PHONE_VIEWPORT.height / 5,
        )
        await reader.phoneMoreButton.click()
        await expect(reader.phoneMoreSheet).toBeVisible()
        await expect
            .poll(async () => (await reader.phoneMoreSheet.boundingBox())?.y)
            .toBe(0)
    },
)

test(
    'Mobile WebViews dismiss Ask between repeated Notes and Search bottom sheets',
    { timeout: 120000 },
    async ({ app, browser, screen, accounts }) => {
        const account = await accounts.create()
        const saved = await savePage(account, article)
        await signInMobileHost(app, browser, account)
        const reader = new MobileWebViewsPageObject(app, screen, browser)
        await openMobileWebViews(app, browser, saved)
        await expect(reader.phoneMoreButton).toBeVisible({ timeout: 30000 })

        const panels = {
            Ask: reader.chat,
            Notes: reader.phonePanelField('Note editor'),
            Search: reader.phonePanelField('Search'),
        }
        for (const name of [
            'Ask',
            'Notes',
            'Search',
            'Ask',
            'Search',
            'Notes',
        ] as const) {
            const button = reader.phoneFooterButton(name)
            await expect(button).toBeVisible()
            const trigger = await button.boundingBox()
            if (!trigger) throw new Error('Missing footer button')
            expect(trigger.y + trigger.height / 2).toBeGreaterThan(
                PHONE_VIEWPORT.height * 0.8,
            )
            await button.click()
            await expect(panels[name]).toBeVisible({ timeout: 20000 })
            if (name !== 'Ask') await expect(reader.chat).toBeHidden()
            await expect
                .poll(async () => {
                    const sheet = await reader.phoneRouteSheet.boundingBox()
                    const field = await panels[name].boundingBox()
                    return (
                        sheet &&
                        field &&
                        sheet.y > 0 &&
                        Math.round(sheet.y + sheet.height) ===
                            PHONE_VIEWPORT.height &&
                        field.y >= sheet.y &&
                        field.y + field.height <= sheet.y + sheet.height &&
                        field.x >= sheet.x &&
                        field.x + field.width <= sheet.x + sheet.width
                    )
                })
                .toBe(true)
            await expect.poll(() => reader.extraSurfaces()).toBe(0)
            await reader.closePhoneRouteSheet()
            await expect(panels[name]).toBeHidden()
        }
    },
)
for (const multiline of [true, false]) {
    test(`Mobile WebViews Highlight sits beside a scrolled ${multiline ? 'multiline' : 'single-line'} selection near the top edge`, async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        const saved = await savePage(account, article)
        await signInMobileHost(app, browser, account)
        const viewer = new MobileWebViewsPageObject(app, screen, browser)
        await viewer.observeDocumentSelection()
        await openMobileWebViews(app, browser, saved)
        await expect(viewer.phoneMoreButton).toBeVisible({
            timeout: 30_000,
        })
        const paragraph = await viewer.scrollToReaderParagraph(
            /This document specifies and extends/,
        )
        await expect
            .poll(async () => {
                const box = await paragraph.boundingBox()
                return box && box.y > 80 && box.y < PHONE_VIEWPORT.height * 0.2
            })
            .toBe(true)
        await viewer.dragReaderText(paragraph, multiline)
        const { text, scrollY, rects } = await viewer.documentSelection()
        expect(scrollY).toBeGreaterThan(0)
        expect(text.trim().length).toBeGreaterThan(0)
        expect(
            ((await paragraph.textContent()) ?? '').replace(/\s+/g, ' '),
        ).toContain(text.trim().replace(/\s+/g, ' '))
        const top = Math.min(...rects.map((r) => r.top))
        const bottom = Math.max(...rects.map((r) => r.bottom))
        expect(top).toBeGreaterThan(0)
        expect(top).toBeLessThan(PHONE_VIEWPORT.height * 0.2)
        // Inline markup can split a single line into several overlapping rectangles.
        expect(rects.some((r) => r.top >= rects[0].bottom)).toBe(multiline)
        await expect(viewer.phoneHighlightAction).toBeVisible()
        await expect
            .poll(async () => {
                const action = await viewer.phoneHighlightAction.boundingBox()
                if (!action) return false
                const gap = Math.max(
                    top - action.y - action.height,
                    action.y - bottom,
                )
                return (
                    gap >= 0 &&
                    gap <= 24 &&
                    action.x >= 0 &&
                    action.x + action.width <= PHONE_VIEWPORT.width &&
                    action.y >= 0 &&
                    action.y + action.height <= PHONE_VIEWPORT.height &&
                    rects.some(
                        (r) =>
                            r.left < action.x + action.width &&
                            r.right > action.x,
                    )
                )
            })
            .toBe(true)
        await app.screenshot(
            multiline ? 'webviews-multiline' : 'webviews-single-line',
        )
    })
}

test(
    'Mobile WebViews keep sticky navigation below the controls after following a link',
    { timeout: 90000 },
    async ({ app, browser, screen, accounts }) => {
        const account = await accounts.create()
        const base = 'https://getbootstrap.com/docs/5.3/getting-started/'
        const saved = await savePage(account, base + 'introduction/')
        await signInMobileHost(app, browser, account)
        const reader = new MobileWebViewsPageObject(app, screen, browser)
        await reader.observeDocumentSelection()
        await openMobileWebViews(app, browser, saved, base + 'contents/')
        const checkHeader = async () => {
            await expect(reader.phoneMoreButton).toBeVisible({ timeout: 30000 })
            await expect(reader.siteNavigation).toBeVisible()
            await expect
                .poll(async () => {
                    const button = await reader.phoneMoreButton.boundingBox()
                    const site = await reader.siteNavigation.boundingBox()
                    return (
                        button &&
                        site &&
                        site.y >= button.y + button.height &&
                        site.y < PHONE_VIEWPORT.height / 5
                    )
                })
                .toBe(true)
        }
        await checkHeader()
        await reader.contentsLink.click()
        await expect(reader.contentsTitle).toBeVisible({ timeout: 20000 })
        await checkHeader()
        await browser.mouse.move(
            PHONE_VIEWPORT.width / 2,
            PHONE_VIEWPORT.height / 2,
        )
        await browser.mouse.wheel(0, 500)
        await expect
            .poll(async () => (await reader.documentSelection()).scrollY)
            .toBeGreaterThan(300)
        await checkHeader()
    },
)
