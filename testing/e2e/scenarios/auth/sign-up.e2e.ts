import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { test } from '../../fixtures.ts'
import { SignInPageObject } from '../../page-objects/sign-in-page-object.ts'
import { SignUpPageObject } from '../../page-objects/sign-up-page-object.ts'

describe('sign-up with email', () => {
    test('makes an account, signs the new user in, and starts onboarding', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
    }) => {
        const visitor = accounts.planned()
        const signUpPage = new SignUpPageObject(app, screen)
        await signUpPage.goto()
        await signUpPage.openEmailSignUp()
        // The address is new for this test, so no earlier account can answer.
        expect(await accounts.find(visitor.email)).toBeNull()

        await signUpPage.signUp(visitor)

        await expect(signUpPage.firstOnboardingStep).toBeVisible()
        const stored = await accounts.find(visitor.email)
        expect(stored?.email).toBe(visitor.email)
        expect(await backend.canSignIn(visitor)).toBe(true)
        // The browser kept the new session.
        await browser.reload()
        await expect(signUpPage.firstOnboardingStep).toBeVisible()
    })

    test('refuses an email address that has an account, and keeps that account', async ({
        app,
        screen,
        accounts,
        backend,
    }) => {
        const existing = await accounts.create()
        const signUpPage = new SignUpPageObject(app, screen)
        const signInPage = new SignInPageObject(app, screen)
        await signUpPage.goto()
        await signUpPage.openEmailSignUp()

        await signUpPage.signUp({
            email: existing.email,
            password: `${existing.password}-other`,
        })

        await expect(signUpPage.message).toHaveText(
            'User already exists. Use another email.',
        )
        await expect(signUpPage.emailField).toHaveValue(existing.email)
        await expect(signUpPage.firstOnboardingStep).toBeHidden()
        await expect(signInPage.heading).toBeVisible()
        // The old password still works and the attempt's password does not.
        expect(await backend.canSignIn(existing)).toBe(true)
        expect(
            await backend.canSignIn({
                email: existing.email,
                password: `${existing.password}-other`,
            }),
        ).toBe(false)
    })
})
