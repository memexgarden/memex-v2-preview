import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { signIn, test } from '../../fixtures.ts'
import { AppShellPageObject } from '../../page-objects/app-shell-page-object.ts'
import { SignInPageObject } from '../../page-objects/sign-in-page-object.ts'
import { ViewerPageObject } from '../../page-objects/viewer-page-object.ts'

const REFUSED_CREDENTIALS = 'Invalid email or password'
const DASHBOARD_URL = /\/dashboard(?:[?#].*)?$/
// A real public page of the seeded library; its title comes from the seed.
const TARDIGRADE = 'https://en.wikipedia.org/wiki/Tardigrade'

describe('sign-in with email', () => {
    test('signs in, opens the dashboard, and stays signed in after a reload', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        const signInPage = new SignInPageObject(app, screen)
        const appShell = new AppShellPageObject(app, screen)
        await signInPage.goto()
        await signInPage.openEmailLogIn()

        await signInPage.signIn(account)

        await expect(appShell.accountMenuButton).toBeVisible()
        await expect(browser).toHaveURL(DASHBOARD_URL)
        // After a reload the page has only what the browser and backend kept.
        await browser.reload()
        await expect(appShell.accountMenuButton).toBeVisible()
        await expect(signInPage.heading).toBeHidden()
    })

    test('a new account that finished onboarding goes to the page it asked for, not the dashboard', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        // A fresh account (created seconds ago, so it counts as new) that has
        // finished onboarding and holds one saved page.
        const {
            account,
            pages: [page],
        } = await accounts.copy('library', { urls: [TARDIGRADE] })
        const signInPage = new SignInPageObject(app, screen)
        const viewer = new ViewerPageObject(app, screen, browser)
        await signInPage.gotoWithNext(`/read/${page!.id}`)
        await signInPage.openEmailLogIn()

        await signInPage.signIn(account)

        await expect(browser).toHaveURL(
            new RegExp(`/read/${page!.id}(?:[?#].*)?$`),
        )
        await expect(viewer.title(page!.title!)).toBeVisible({
            timeout: 30_000,
        })
        await expect(signInPage.heading).toBeHidden()
    })

    test('refuses a wrong password, keeps the email, and stays signed out', async ({
        app,
        screen,
        accounts,
        backend,
    }) => {
        const account = await accounts.create()
        const signInPage = new SignInPageObject(app, screen)
        const appShell = new AppShellPageObject(app, screen)
        await signInPage.goto()
        await signInPage.openEmailLogIn()

        // The password differs only in case, as with Caps Lock on.
        await signInPage.signIn({
            email: account.email,
            password: account.password.toUpperCase(),
        })

        await expect(signInPage.message).toHaveText(REFUSED_CREDENTIALS)
        await expect(signInPage.emailField).toHaveValue(account.email)
        await expect(appShell.accountMenuButton).toBeHidden()
        await appShell.openAddress('/dashboard')
        await expect(signInPage.heading).toBeVisible()
        await expect(appShell.accountMenuButton).toBeHidden()
        // The refused attempt left the account and its password as they were.
        expect(await backend.canSignIn(account)).toBe(true)
    })

    test('refuses an email that has no account with the same message', async ({
        app,
        screen,
        accounts,
    }) => {
        // Credentials of an account that nobody made.
        const visitor = accounts.planned()
        const signInPage = new SignInPageObject(app, screen)
        const appShell = new AppShellPageObject(app, screen)
        await signInPage.goto()
        await signInPage.openEmailLogIn()

        await signInPage.signIn(visitor)

        await expect(signInPage.message).toHaveText(REFUSED_CREDENTIALS)
        await expect(signInPage.emailField).toHaveValue(visitor.email)
        await expect(appShell.accountMenuButton).toBeHidden()
        expect(await accounts.find(visitor.email)).toBeNull()
    })
})

describe('a signed-in user', () => {
    test('signs out from the account menu, and stays signed out after a reload', async ({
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

        await appShell.signOut()

        await expect(signInPage.heading).toBeVisible()
        await expect(appShell.accountMenuButton).toBeHidden()
        await browser.reload()
        await expect(signInPage.heading).toBeVisible()
        await appShell.openAddress('/dashboard')
        await expect(signInPage.heading).toBeVisible()
        await expect(appShell.accountMenuButton).toBeHidden()
        // Sign-out ends the session, not the account.
        expect(await backend.canSignIn(account)).toBe(true)
    })

    test('goes to the dashboard from the sign-in page', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        await signIn(app, browser, account)
        const signInPage = new SignInPageObject(app, screen)
        const appShell = new AppShellPageObject(app, screen)

        await signInPage.goto()

        await expect(appShell.accountMenuButton).toBeVisible()
        await expect(browser).toHaveURL(DASHBOARD_URL)
        await expect(signInPage.heading).toBeHidden()
    })
})
