// Workflow: first-launch-sign-in-email (testing/e2e/coverage-plan/mobile.md).
import { describe } from '@e2e-dev/mobile'
import { expect } from 'e2e'
import { freshInstall, test } from '../fixtures.ts'
import { MobileDashboardPageObject } from '../../page-objects/mobile/mobile-dashboard-page-object.ts'
import { MobileSignInPageObject } from '../../page-objects/mobile/mobile-sign-in-page-object.ts'

const REFUSED_CREDENTIALS = 'Invalid email or password'

describe('first launch sign-in with email', () => {
    test('a fresh install signs in, lands on the dashboard, and stays signed in after a relaunch', async ({
        app,
        device,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        const signInPage = new MobileSignInPageObject(screen, device)
        const dashboard = new MobileDashboardPageObject(screen)
        await freshInstall(app, device)
        await expect(signInPage.heading).toBeVisible({ timeout: 60_000 })
        await signInPage.openEmailLogIn()

        await signInPage.signIn(account)

        await expect(dashboard.searchField).toBeVisible({ timeout: 60_000 })
        // A new account has an empty library.
        await expect(dashboard.emptyLibraryMessage).toBeVisible()
        await expect(signInPage.heading).toBeHidden()
        // The native session store is the only thing that can sign the
        // relaunched app in.
        await app.restart()
        await expect(dashboard.searchField).toBeVisible({ timeout: 60_000 })
        await expect(signInPage.heading).toBeHidden()
    })

    test('refuses a wrong password and stays on the sign-in page', async ({
        app,
        device,
        screen,
        accounts,
        backend,
    }) => {
        const account = await accounts.create()
        const signInPage = new MobileSignInPageObject(screen, device)
        const dashboard = new MobileDashboardPageObject(screen)
        await freshInstall(app, device)
        await signInPage.openEmailLogIn()

        // The password differs only in case, as with Caps Lock on.
        await signInPage.signIn({
            email: account.email,
            password: account.password.toUpperCase(),
        })

        await expect(screen.getByText(REFUSED_CREDENTIALS)).toBeVisible()
        await expect(signInPage.logInButton).toBeVisible()
        await expect(dashboard.searchField).toBeHidden()
        // The refused attempt left the account and its password as they were.
        expect(await backend.canSignIn(account)).toBe(true)
    })
})
