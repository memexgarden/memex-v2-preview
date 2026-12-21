import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { instanceAdminEmail, signIn, test } from '../../fixtures.ts'
import { ExtensionPairingPageObject } from '../../page-objects/extension-pairing-page-object.ts'
import { InstanceAdminPageObject } from '../../page-objects/instance-admin-page-object.ts'

describe('instance administration', () => {
    test('shows the instance status to an instance admin', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        // The namespace lists this address in MEMEX_ADMIN_EMAILS.
        const admin = await accounts.create({ email: instanceAdminEmail() })
        await signIn(app, browser, admin)
        const adminPage = new InstanceAdminPageObject(app, screen)

        await adminPage.goto()

        await expect(adminPage.heading).toBeVisible({ timeout: 15_000 })
        await expect(adminPage.operationalStatus).toBeVisible()
    })
})

describe('extension pairing link', () => {
    test('opens the pairing page for a pairing link', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        await signIn(app, browser, account)
        const pairing = new ExtensionPairingPageObject(app, screen)

        await pairing.goto('?code=unknown')

        await expect(pairing.heading).toBeVisible({ timeout: 15_000 })
    })
})
