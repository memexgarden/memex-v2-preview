import type { WebApp } from '@e2e-dev/web'
import type { Locator, Screen } from 'e2e'

export interface SignInCredentials {
    email: string
    password: string
}

/** The auth page (`/auth`) in its email log-in mode. */
export class SignInPageObject {
    readonly #app: WebApp
    readonly #screen: Screen

    constructor(app: WebApp, screen: Screen) {
        this.#app = app
        this.#screen = screen
    }

    async goto(): Promise<void> {
        await this.#app.open('/auth')
    }

    /** Opens the auth page asking it to go to `nextPath` after signing in. */
    async gotoWithNext(nextPath: string): Promise<void> {
        await this.#app.open(`/auth?next=${encodeURIComponent(nextPath)}`)
    }

    get heading(): Locator {
        return this.#screen.getByRole('heading', { name: 'Welcome to Memex' })
    }

    get continueWithEmailButton(): Locator {
        return this.#screen.getByRole('button', {
            name: 'Continue with email',
            exact: true,
        })
    }

    get emailField(): Locator {
        return this.#screen.getByLabel('Email', { exact: true })
    }

    get passwordField(): Locator {
        return this.#screen.getByLabel('Password', { exact: true })
    }

    get logInButton(): Locator {
        return this.#screen.getByRole('button', {
            name: 'Log in with email',
            exact: true,
        })
    }

    /** The error that the page shows above the form. */
    get message(): Locator {
        return this.#screen.getByRole('alert')
    }

    /**
     * Opens the email form in log-in mode. The form opens in sign-up mode, so
     * this switches it.
     */
    async openEmailLogIn(): Promise<void> {
        await this.continueWithEmailButton.click()
        await this.#screen
            .getByRole('button', {
                name: 'Already have an account? Log in',
                exact: true,
            })
            .click()
        await this.logInButton.waitFor({ state: 'visible' })
    }

    async signIn(credentials: SignInCredentials): Promise<void> {
        await this.emailField.fill(credentials.email)
        await this.passwordField.fill(credentials.password)
        await this.logInButton.click()
    }

    get forgotPasswordButton(): Locator {
        return this.#screen.getByRole('button', {
            name: 'Forgot password?',
            exact: true,
        })
    }

    get sendResetLinkButton(): Locator {
        return this.#screen.getByRole('button', {
            name: 'Send reset link',
            exact: true,
        })
    }

    get backToLogInButton(): Locator {
        return this.#screen
            .getByRole('button', { name: 'Back to Login', exact: true })
            .first()
    }

    /** Opens the email log-in form, then its forgot-password mode. */
    async openPasswordReset(): Promise<void> {
        await this.openEmailLogIn()
        await this.forgotPasswordButton.click()
        await this.sendResetLinkButton.waitFor({ state: 'visible' })
    }
}
