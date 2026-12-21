import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { test } from '../../fixtures.ts'
import { MigratePageObject } from '../../page-objects/migrate-page-object.ts'

// The app's own text when the V1 sign-in form is incomplete.
const INCOMPLETE_V1_SIGN_IN =
    'Enter the email and password for your V1 account.'

// Only the first step: every later step signs in to the real Memex V1
// (Firebase), which a test may not do. The form's own checks run before any
// call to V1.
describe('move a Memex V1 account', () => {
    test('a signed-out visitor of /migrate is asked to sign in to Memex V1', async ({
        app,
        screen,
    }) => {
        const migrate = new MigratePageObject(app, screen)
        await migrate.goto()

        await expect(migrate.signInToV1Heading).toBeVisible()
        await expect(migrate.continueWithGoogle).toBeVisible()
        await expect(migrate.emailField).toBeVisible()
        await expect(migrate.passwordField).toBeVisible()
        await expect(migrate.continueButton).toBeVisible()
    })

    test('continuing without an email and password, or without a password, asks for both', async ({
        app,
        screen,
    }) => {
        const migrate = new MigratePageObject(app, screen)
        await migrate.goto()
        await expect(migrate.signInToV1Heading).toBeVisible()

        await migrate.continueButton.click()

        await expect(migrate.error(INCOMPLETE_V1_SIGN_IN)).toBeVisible()
        await expect(migrate.signInToV1Heading).toBeVisible()

        await migrate.emailField.fill('reader@testing.memex.garden')
        await migrate.continueButton.click()

        await expect(migrate.error(INCOMPLETE_V1_SIGN_IN)).toBeVisible()
        await expect(migrate.signInToV1Heading).toBeVisible()
    })
})
