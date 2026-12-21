import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import {
    signIn,
    test,
    type BackendProbe,
    type TestAccount,
} from '../../fixtures.ts'
import { AppShellPageObject } from '../../page-objects/app-shell-page-object.ts'
import { SettingsPageObject } from '../../page-objects/settings-page-object.ts'

interface StoredBalance {
    usageBalancePaygMicros?: number
    usageBalanceSubscriptionMicros?: number
}

/** One credit is one US cent of usage balance, stored in millionths of a dollar. */
const MICROS_PER_CREDIT = 10_000

function credits(micros: number | undefined): string {
    return Math.floor((micros ?? 0) / MICROS_PER_CREDIT).toLocaleString('en-US')
}

/** The balance the backend keeps for the account, as the account reads it. */
async function storedBalance(
    backend: BackendProbe,
    account: TestAccount,
): Promise<{ total: string; plan: string; packs: string }> {
    const [profile] = await backend.rows<{ entitlements: StoredBalance }>(
        account,
        'user_profiles',
        { id: `eq.${account.id}`, select: 'entitlements' },
    )
    const payg = profile?.entitlements.usageBalancePaygMicros ?? 0
    const plan = profile?.entitlements.usageBalanceSubscriptionMicros ?? 0
    return {
        total: credits(payg + plan),
        plan: credits(plan),
        packs: credits(payg),
    }
}

describe('billing overview', () => {
    test('shows the credits that the account holds, also after a reload', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
    }) => {
        const { account } = await accounts.seeded('empty')
        const balance = await storedBalance(backend, account)
        // A new account starts with its trial credits.
        expect(balance.total).not.toBe('0')
        await signIn(app, browser, account)
        const settings = new SettingsPageObject(app, screen)
        await settings.goto()

        await settings.openPage('Billing')

        const plan = settings.planSection
        await expect(plan).toContainText(
            new RegExp(`Credits left\\s*${balance.total}\\b`),
        )
        await expect(plan).toContainText(
            new RegExp(
                `From your plan\\s*Used first, reset each period\\s*${balance.plan}\\b`,
            ),
        )
        await expect(plan).toContainText(
            new RegExp(
                `From credit packs and trial\\s*Never expire\\s*${balance.packs}\\b`,
            ),
        )
        await expect(settings.addCreditsButton).toBeVisible()
        await expect(settings.creditPrice('Websites')).toBeVisible()
        await browser.reload()
        await settings.openFromAccountMenu()
        await settings.openPage('Billing')
        await expect(settings.planSection).toContainText(
            new RegExp(`Credits left\\s*${balance.total}\\b`),
        )
    })

    test('shows the same balance in the account menu', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
    }) => {
        const { account } = await accounts.seeded('empty')
        const balance = await storedBalance(backend, account)
        await signIn(app, browser, account)
        const appShell = new AppShellPageObject(app, screen)
        await appShell.goto()

        await appShell.openAccountMenu()

        await expect(
            appShell.accountMenuItem(`${balance.total} credits`),
        ).toBeVisible()
    })

    test('shows the balance on a phone-sized screen', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
    }) => {
        const { account } = await accounts.seeded('empty')
        const balance = await storedBalance(backend, account)
        await signIn(app, browser, account)
        await browser.setViewport({ width: 390, height: 844 })
        const appShell = new AppShellPageObject(app, screen)
        const settings = new SettingsPageObject(app, screen)
        await appShell.goto()
        await settings.openFromPhoneAccountSheet()

        await settings.openPage('Billing')

        await expect(settings.planSection).toContainText(
            new RegExp(`Credits left\\s*${balance.total}\\b`),
        )
        await expect(settings.creditPricesTable).toBeVisible()
    })
})
