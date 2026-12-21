import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { signIn, test } from '../../fixtures.ts'
import { InvitePageObject } from '../../page-objects/invite-page-object.ts'

// Opening a valid invite is covered where the link is made:
// sharing/share-view-link.e2e.ts ("another account opens").
describe('open an invite link', () => {
    test('explains that an invite address without a key cannot open anything', async ({
        app,
        screen,
    }) => {
        const invite = new InvitePageObject(app, screen)

        await invite.open()

        await expect(invite.unavailableHeading).toBeVisible()
        await expect(invite.missingKeyMessage).toBeVisible()
    })

    test('refuses a key that matches no invite', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        await signIn(app, browser, account)
        const invite = new InvitePageObject(app, screen)

        await invite.open('e2e-unknown-key-0000000000')

        await expect(invite.unavailableHeading).toBeVisible()
        // Shown as the raw service error (reported: a 500 for an unknown key).
        await expect(invite.reason(/Shared invite not found/)).toBeVisible()
    })
})
