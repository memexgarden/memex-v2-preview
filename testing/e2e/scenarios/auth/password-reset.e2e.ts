import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { test } from '../../fixtures.ts'
import { SignInPageObject } from '../../page-objects/sign-in-page-object.ts'

// This instance has no email sender, so the app must say that the reset link
// cannot be sent (the server's `email_delivery_disabled` answer).
const NO_EMAIL_DELIVERY =
    'Password reset email is unavailable on this instance. Contact your Memex administrator.'

describe('password reset request', () => {
    test('explains that this instance cannot send the reset email, and keeps the password', async ({
        app,
        screen,
        accounts,
        backend,
    }) => {
        const account = await accounts.create()
        const signInPage = new SignInPageObject(app, screen)
        await signInPage.goto()
        await signInPage.openPasswordReset()
        await expect(signInPage.sendResetLinkButton).toBeDisabled()

        await signInPage.emailField.fill(account.email)
        await expect(signInPage.sendResetLinkButton).toBeEnabled()
        await signInPage.sendResetLinkButton.click()

        await expect(signInPage.message).toHaveText(NO_EMAIL_DELIVERY)
        expect(await backend.canSignIn(account)).toBe(true)
    })

    test('goes back to the log-in form', async ({ app, screen }) => {
        const signInPage = new SignInPageObject(app, screen)
        await signInPage.goto()
        await signInPage.openPasswordReset()

        await signInPage.backToLogInButton.click()

        await expect(signInPage.logInButton).toBeVisible()
        await expect(signInPage.passwordField).toBeVisible()
        await expect(signInPage.sendResetLinkButton).toBeHidden()
    })
})
