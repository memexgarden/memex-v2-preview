import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import {
    payStripeTestCheckout,
    serviceRows,
    signIn,
    test,
} from '../../fixtures.ts'
import { AddCreditsPageObject } from '../../page-objects/add-credits-page-object.ts'
import { AppShellPageObject } from '../../page-objects/app-shell-page-object.ts'
import { StripeCheckoutPageObject } from '../../page-objects/stripe-checkout-page-object.ts'

// The packs and prices come from Memex's live pack list (Add Credits view).
const SMALLEST_PACK = '1,000 credits $10'

describe('add credits with a new card', () => {
    test('opens Stripe Checkout for the chosen pack and waits for the payment', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        await signIn(app, browser, account)
        const appShell = new AppShellPageObject(app, screen)
        const addCredits = new AddCreditsPageObject(app, screen)
        const checkout = new StripeCheckoutPageObject(screen)
        await appShell.goto()
        await addCredits.openFromAccountMenu('100 credits')
        expect(
            await serviceRows('stripe_customers', {
                user_id: `eq.${account.id}`,
            }),
        ).toHaveLength(0)

        const stripeTab = await browser.waitForPopup(() =>
            addCredits.pack(SMALLEST_PACK).click(),
        )

        // Stripe's page, in test mode, sells the chosen pack.
        await expect(checkout.product('1,000 credits')).toBeVisible({
            timeout: 30_000,
        })
        await expect(checkout.testModeBadge).toBeVisible()
        expect(await stripeTab.url()).toMatch(
            /^https:\/\/checkout\.stripe\.com\/[a-z]\/pay\/cs_test_/,
        )
        // Memex made a Stripe customer for the account to pay with.
        await expect
            .poll(
                async () =>
                    (
                        await serviceRows('stripe_customers', {
                            user_id: `eq.${account.id}`,
                        })
                    ).length,
            )
            .toBe(1)
        await stripeTab.close()
        await expect(addCredits.waitingForStripe).toBeVisible()

        await addCredits.cancelButton.click()

        await expect(addCredits.pack(SMALLEST_PACK)).toBeVisible()
    })

    // Blocked (2026-12-08): in local mode the launcher layers the repo's
    // server/functions/.env over the namespace env, so the namespace core
    // checks Stripe webhooks with the repo's STRIPE_WEBHOOK_SECRET, not the
    // `stripe listen` secret, and refuses the forwarded event (401 "Invalid
    // Stripe webhook signature"). Run with `stripe listen` once the harness
    // can override that secret per namespace.
    test(
        'adds the pack to the balance after paying with the Stripe test card',
        {
            timeout: 180_000,
            skip: 'Namespace core uses the repo STRIPE_WEBHOOK_SECRET; forwarded webhooks fail their signature check',
        },
        async ({ app, browser, screen, accounts }) => {
            const account = await accounts.create()
            await signIn(app, browser, account)
            const appShell = new AppShellPageObject(app, screen)
            const addCredits = new AddCreditsPageObject(app, screen)
            const checkout = new StripeCheckoutPageObject(screen)
            await appShell.goto()
            await addCredits.openFromAccountMenu('100 credits')

            const stripeTab = await browser.waitForPopup(() =>
                addCredits.pack(SMALLEST_PACK).click(),
            )
            await payStripeTestCheckout(browser)

            await expect(checkout.upgradeSuccessful).toBeVisible({
                timeout: 60_000,
            })
            await stripeTab.close()
            await expect(addCredits.successTitle).toBeVisible({
                timeout: 60_000,
            })
            await expect
                .poll(
                    async () =>
                        (
                            await serviceRows('model_credit_funding_lots', {
                                user_id: `eq.${account.id}`,
                                provider: 'eq.stripe',
                            })
                        ).length,
                )
                .toBe(1)
            await expect(appShell.accountMenuButton).toBeVisible()
        },
    )
})
