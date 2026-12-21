import type { WebApp } from '@e2e-dev/web'
import type { Locator, Screen } from 'e2e'

export interface SignUpFields {
    email: string
    password: string
}

/** The auth page (`/auth`) in its email sign-up mode, the form's first mode. */
export class SignUpPageObject {
    readonly #app: WebApp
    readonly #screen: Screen

    constructor(app: WebApp, screen: Screen) {
        this.#app = app
        this.#screen = screen
    }

    async goto(): Promise<void> {
        await this.#app.open('/auth')
    }

    get heading(): Locator {
        return this.#screen.getByRole('heading', { name: 'Welcome to Memex' })
    }

    get emailField(): Locator {
        return this.#screen.getByLabel('Email', { exact: true })
    }

    get passwordField(): Locator {
        return this.#screen.getByLabel('Password', { exact: true })
    }

    get confirmPasswordField(): Locator {
        return this.#screen.getByLabel('Confirm password', { exact: true })
    }

    get signUpButton(): Locator {
        return this.#screen.getByRole('button', {
            name: 'Sign up with email',
            exact: true,
        })
    }

    get message(): Locator {
        return this.#screen.getByRole('alert')
    }

    /** The first step a new account sees: the onboarding questionnaire. */
    get firstOnboardingStep(): Locator {
        return this.#screen.getByRole('heading', {
            name: 'Let your agents talk to Memex',
        })
    }

    async openEmailSignUp(): Promise<void> {
        await this.#screen
            .getByRole('button', { name: 'Continue with email', exact: true })
            .click()
        await this.signUpButton.waitFor({ state: 'visible' })
    }

    async signUp(fields: SignUpFields): Promise<void> {
        await this.emailField.fill(fields.email)
        await this.passwordField.fill(fields.password)
        await this.confirmPasswordField.fill(fields.password)
        await this.signUpButton.click()
    }
}
