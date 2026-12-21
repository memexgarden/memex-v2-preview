import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import {
    createView,
    deleteView,
    signIn,
    signInCallbackTokens,
    type SignInCallbackTokens,
    test,
} from '../../fixtures.ts'
import { AppShellPageObject } from '../../page-objects/app-shell-page-object.ts'
import { SignInPageObject } from '../../page-objects/sign-in-page-object.ts'
import { ViewShareDialogPageObject } from '../../page-objects/view-share-dialog-page-object.ts'

const OWNER_VIEW = 'Bread reading'
const OTHER_VIEW = 'Garden planning'

/** The callback address a sign-in returns to, with another account's tokens. */
function callbackAddress(
    tokens: SignInCallbackTokens,
    requestId?: string,
): string {
    const fragment = new URLSearchParams({
        access_token: tokens.accessToken,
        refresh_token: tokens.refreshToken,
        expires_in: String(tokens.expiresIn),
        token_type: tokens.tokenType,
    })
    const query = requestId ? `?memex_sign_in=${requestId}` : ''
    return `/auth${query}#${fragment.toString()}`
}

describe('a sign-in callback this browser did not start', () => {
    test('leaves a signed-out browser signed out', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        // Someone else's account, whose tokens arrive in a link.
        const other = await accounts.create()
        const tokens = await signInCallbackTokens(other)
        const signInPage = new SignInPageObject(app, screen)
        const appShell = new AppShellPageObject(app, screen)

        await appShell.openAddress(callbackAddress(tokens))

        await expect(signInPage.heading).toBeVisible()
        await expect(appShell.accountMenuButton).toBeHidden()
        // The tokens leave the address bar.
        await expect(browser).not.toHaveURL(/access_token=/)
        await browser.reload()
        await appShell.openAddress('/dashboard')
        await expect(signInPage.heading).toBeVisible()
        await expect(appShell.accountMenuButton).toBeHidden()
    })

    test('refuses a callback that names a sign-in this browser never stored', async ({
        app,
        screen,
        accounts,
    }) => {
        const other = await accounts.create()
        const tokens = await signInCallbackTokens(other)
        const signInPage = new SignInPageObject(app, screen)
        const appShell = new AppShellPageObject(app, screen)

        // A made-up request id in the shape the auth client writes (64 hex).
        await appShell.openAddress(callbackAddress(tokens, 'ab'.repeat(32)))

        await expect(signInPage.heading).toBeVisible()
        await expect(appShell.accountMenuButton).toBeHidden()
        await appShell.openAddress('/dashboard')
        await expect(signInPage.heading).toBeVisible()
    })

    test('keeps a signed-in browser on its own account', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const owner = await accounts.create()
        const other = await accounts.create()
        // Each account owns one view, so the sidebar shows whose library is open.
        const ownView = await createView(owner, OWNER_VIEW, { type: 'library' })
        const otherView = await createView(other, OTHER_VIEW, {
            type: 'library',
        })
        try {
            const tokens = await signInCallbackTokens(other)
            await signIn(app, browser, owner)
            const appShell = new AppShellPageObject(app, screen)
            const views = new ViewShareDialogPageObject(app, screen)
            await appShell.goto()
            await expect(appShell.accountMenuButton).toBeVisible()

            await appShell.openAddress(callbackAddress(tokens))

            await appShell.openAddress('/dashboard')
            await expect(appShell.accountMenuButton).toBeVisible()
            await views.showViews()
            await expect(views.viewRow(OWNER_VIEW)).toBeVisible()
            await expect(views.viewRow(OTHER_VIEW)).toBeHidden()
        } finally {
            await deleteView(owner, ownView.id)
            await deleteView(other, otherView.id)
        }
    })
})
