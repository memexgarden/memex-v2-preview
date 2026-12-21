import { expect } from 'e2e'
import { savePage, signIn, test } from '../../fixtures.ts'
import { PHONE_VIEWPORT } from '../../page-objects/phone-dashboard-page-object.ts'
import { ViewerPageObject } from '../../page-objects/viewer-page-object.ts'

const article =
    'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/204'

test('Phone reader More opens against the top edge', async ({
    app,
    browser,
    screen,
    accounts,
}) => {
    const account = await accounts.create()
    const saved = await savePage(account, article)
    await signIn(app, browser, account)
    const viewer = new ViewerPageObject(app, screen, browser)
    await viewer.openOnPhone(saved.id)
    await expect(viewer.documentText('204 No Content')).toBeVisible({
        timeout: 30_000,
    })
    const trigger = await viewer.phoneMoreButton.boundingBox()
    if (!trigger) throw new Error('Missing More button')
    expect(trigger.y + trigger.height / 2).toBeLessThan(
        PHONE_VIEWPORT.height * 0.2,
    )
    await viewer.phoneMoreButton.click()
    await expect(viewer.phoneMoreSheet).toBeVisible()
    await expect
        .poll(async () => (await viewer.phoneMoreSheet.boundingBox())?.y)
        .toBe(0)
    const sheet = await viewer.phoneMoreSheet.boundingBox()
    if (!sheet) throw new Error('Missing More sheet')
    expect(sheet.height).toBeLessThan(PHONE_VIEWPORT.height)
    await app.screenshot('phone-reader-more')
})

for (const multiline of [true, false]) {
    test(`Phone reader Highlight sits beside a scrolled ${multiline ? 'multiline' : 'single-line'} selection near the top edge`, async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        const saved = await savePage(account, article)
        await signIn(app, browser, account)
        const viewer = new ViewerPageObject(app, screen, browser)
        await viewer.observeDocumentSelection()
        await viewer.openOnPhone(saved.id)
        await expect(viewer.documentText('204 No Content')).toBeVisible({
            timeout: 30_000,
        })
        const paragraph = await viewer.scrollToReaderParagraph(
            /save and continue editing/,
        )
        await expect
            .poll(async () => {
                const box = await paragraph.boundingBox()
                return box && box.y > 80 && box.y < PHONE_VIEWPORT.height * 0.2
            })
            .toBe(true)
        const bar = await viewer.phoneTopBar.boundingBox()
        const frame = await viewer.documentFrame.boundingBox()
        if (!bar || !frame)
            throw new Error('Missing reader bar or document frame')
        expect(frame.y).toBeGreaterThanOrEqual(bar.y + bar.height)
        await viewer.dragReaderText(paragraph, multiline)
        const { text, scrollY, rects } = await viewer.documentSelection()
        expect(scrollY).toBeGreaterThan(0)
        expect(text.trim().length).toBeGreaterThan(0)
        expect(await paragraph.textContent()).toContain(text.trim())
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
            multiline ? 'phone-reader-multiline' : 'phone-reader-single-line',
        )
    })
}
