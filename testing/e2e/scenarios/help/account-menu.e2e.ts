import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { signIn, test } from '../../fixtures.ts'
import { AppShellPageObject } from '../../page-objects/app-shell-page-object.ts'

describe('account menu', () => {
    test('lists the account actions and download links', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        await signIn(app, browser, account)
        const appShell = new AppShellPageObject(app, screen)
        await appShell.goto()

        await appShell.openAccountMenu()

        for (const item of [
            'Settings',
            'Help Center',
            'Chat with us',
            'Log out',
        ]) {
            await expect(appShell.accountMenuItem(item)).toBeVisible()
        }
        await expect(
            appShell.accountMenuItem(
                'Install Memex extension from Chrome Web Store',
            ),
        ).toHaveAttribute(
            'href',
            /^https:\/\/chromewebstore\.google\.com\/detail\/memex\//,
        )
        await expect(
            appShell.accountMenuItem('Download Memex app from iOS App Store'),
        ).toHaveAttribute('href', /^https:\/\/apps\.apple\.com\//)
        await expect(
            appShell.accountMenuItem('Download Memex app from Google Play'),
        ).toHaveAttribute('href', /^https:\/\/play\.google\.com\//)
        await expect(
            appShell.accountMenuItem('Privacy Policy'),
        ).toHaveAttribute('href', /\/privacy$/)
    })

    test('opens the help center inside Memex', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        await signIn(app, browser, account)
        const appShell = new AppShellPageObject(app, screen)
        await appShell.goto()
        await appShell.openAccountMenu()

        await appShell.accountMenuItem('Help Center').click()

        await expect(
            appShell.accountMenuViewButton('Open Help Center in a new tab'),
        ).toBeVisible()
    })

    test('goes back from the help center to the menu', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        await signIn(app, browser, account)
        const appShell = new AppShellPageObject(app, screen)
        await appShell.goto()
        await appShell.openAccountMenu()
        await appShell.accountMenuItem('Help Center').click()

        await appShell.accountMenuViewButton('Back').click({ timeout: 10_000 })

        await expect(appShell.accountMenuItem('Help Center')).toBeVisible()
    })

    test('shows the whole help center beside the menu button in a short window', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        await browser.setViewport({ width: 1280, height: 720 })
        await signIn(app, browser, account)
        const appShell = new AppShellPageObject(app, screen)
        await appShell.goto()
        await appShell.openAccountMenu()

        await appShell.accountMenuItem('Help Center').click()

        const helpCenter = appShell.accountMenuView('Help Center')
        await expect(appShell.accountMenuViewButton('Back')).toBeVisible()
        await expect(
            appShell.accountMenuViewButton('Open Help Center in a new tab'),
        ).toBeVisible()
        const viewportHeight = await browser.evaluate(() => window.innerHeight)
        // The view fills in after it opens; it must end up inside the window.
        await expect
            .poll(async () => {
                const box = await helpCenter.boundingBox()
                return (
                    box != null &&
                    box.y >= 0 &&
                    box.y + box.height <= viewportHeight
                )
            })
            .toBe(true)
        for (const control of ['Back', 'Open Help Center in a new tab']) {
            const box = await appShell
                .accountMenuViewButton(control)
                .boundingBox()
            expect(box).not.toBeNull()
            expect(box!.y).toBeGreaterThanOrEqual(0)
            expect(box!.y + box!.height).toBeLessThanOrEqual(viewportHeight)
        }
    })
})
