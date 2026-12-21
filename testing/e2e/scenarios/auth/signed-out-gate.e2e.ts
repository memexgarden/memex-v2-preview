import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { signIn, signOutEverywhere, test } from '../../fixtures.ts'
import { AppShellPageObject } from '../../page-objects/app-shell-page-object.ts'
import { SignInPageObject } from '../../page-objects/sign-in-page-object.ts'

describe('signed-out gate', () => {
    test('asks a signed-out visitor of the dashboard to sign in', async ({
        app,
        screen,
    }) => {
        const signInPage = new SignInPageObject(app, screen)
        const appShell = new AppShellPageObject(app, screen)

        await appShell.openAddress('/dashboard')

        await expect(signInPage.heading).toBeVisible()
        await expect(appShell.accountMenuButton).toBeHidden()
        await expect(appShell.searchField).toBeHidden()
    })

    test('signs the browser out when its session was ended elsewhere', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
    }) => {
        const account = await accounts.create()
        await signIn(app, browser, account)
        const signInPage = new SignInPageObject(app, screen)
        const appShell = new AppShellPageObject(app, screen)
        await appShell.goto()
        await expect(appShell.accountMenuButton).toBeVisible()

        // The user signs out of all devices from another device.
        await signOutEverywhere(account)
        await browser.reload()

        await expect(signInPage.heading).toBeVisible({ timeout: 30_000 })
        await expect(appShell.accountMenuButton).toBeHidden()
        // A second reload stays on the sign-in page instead of looping.
        await browser.reload()
        await expect(signInPage.heading).toBeVisible()
        expect(await backend.canSignIn(account)).toBe(true)
    })
})
