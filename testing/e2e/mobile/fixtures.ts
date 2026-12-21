/**
 * Native `test` with the shared prerequisite fixtures (fresh accounts per
 * test, row probes) from testing/e2e/fixtures.ts, plus the native setup
 * steps.
 *
 * The app under test is a build from testing/e2e/mobile/scripts/build-app.mjs
 * (`E2E_MOBILE_APP_PATH`), whose default instance is the E2E namespace stack.
 */
import { test as base, type Device } from '@e2e-dev/mobile'
import type { App, Screen } from 'e2e'
import { expect } from 'e2e'
import {
    prerequisiteFixtures,
    type Accounts,
    type BackendProbe,
    type TestAccount,
} from '../fixtures.ts'
import { MobileDashboardPageObject } from '../page-objects/mobile/mobile-dashboard-page-object.ts'
import { MobileSignInPageObject } from '../page-objects/mobile/mobile-sign-in-page-object.ts'

export { savePage, type SavedPage, type TestAccount } from '../fixtures.ts'

export const test = base.extend<{ accounts: Accounts; backend: BackendProbe }>(
    prerequisiteFixtures,
)

/** Installs the build again, so the app starts with no data and no session. */
export async function freshInstall(app: App, device: Device): Promise<void> {
    const appPath = process.env.E2E_MOBILE_APP_PATH
    if (!appPath) throw new Error('Set E2E_MOBILE_APP_PATH to the app build.')
    await device.installApp(appPath, { reinstall: true })
    // iOS keeps the keychain across a reinstall; Android removes the app's
    // storage with it (and has no keychain call).
    if (platform === 'ios') await device.clearKeychain()
    await app.open()
}

/**
 * Setup for scenarios whose action is not the sign-in: a fresh install signed
 * in through the app's own sign-in page, waiting for the dashboard. A
 * simulator has no session snapshot to restore instead.
 */
export async function launchSignedIn(
    app: App,
    device: Device,
    screen: Screen,
    account: TestAccount,
): Promise<void> {
    await freshInstall(app, device)
    const signInPage = new MobileSignInPageObject(screen, device)
    await signInPage.openEmailLogIn()
    await signInPage.signIn(account)
    await expect(new MobileDashboardPageObject(screen).searchField).toBeVisible(
        {
            timeout: 60_000,
        },
    )
}

/** The platform this run targets (`E2E_MOBILE_PLATFORM`, set for the template config). */
export const platform: 'ios' | 'android' =
    process.env.E2E_MOBILE_PLATFORM === 'android' ? 'android' : 'ios'

/** The app's bundle id (iOS) or package (Android). */
export const appId =
    platform === 'android' ? 'garden.memex.mobile' : 'garden.memex.go.main'
