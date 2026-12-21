import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import {
    signIn,
    test,
    type BackendProbe,
    type TestAccount,
} from '../../fixtures.ts'
import { AppShellPageObject } from '../../page-objects/app-shell-page-object.ts'
import { GetStartedPageObject } from '../../page-objects/get-started-page-object.ts'

interface OnboardingPath {
    status?: string
    progress?: Record<string, string>
}

async function onboardingPath(
    backend: BackendProbe,
    account: TestAccount,
): Promise<OnboardingPath | null> {
    const [profile] = await backend.rows<{
        onboarding_path: OnboardingPath | null
    }>(account, 'user_profiles', {
        id: `eq.${account.id}`,
        select: 'onboarding_path',
    })
    return profile?.onboarding_path ?? null
}

describe('get started', () => {
    test('goes through the agents and extension steps to the dashboard', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
    }) => {
        const account = await accounts.create({ state: 'new' })
        const before = await onboardingPath(backend, account)
        expect(before?.progress?.questionnaire).toBeUndefined()
        await signIn(app, browser, account)
        const getStarted = new GetStartedPageObject(app, screen)
        const appShell = new AppShellPageObject(app, screen)
        await getStarted.goto()
        // A new account's first visit waits for the account's setup.
        await expect(getStarted.agentsStep).toBeVisible({ timeout: 30_000 })

        await getStarted.next()
        await expect(getStarted.extensionStep).toBeVisible()
        await getStarted.continueWithoutExtensionButton.click()

        await expect(appShell.accountMenuButton).toBeVisible()
        await expect
            .poll(async () => {
                const after = await onboardingPath(backend, account)
                return after?.progress?.questionnaire
            })
            .toEqual(expect.any(String))
        // The dashboard stays the start page after a reload.
        await browser.reload()
        await expect(appShell.accountMenuButton).toBeVisible()
        await expect(getStarted.agentsStep).toBeHidden()
    })

    test('a reload right after finishing stays on the dashboard', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
    }) => {
        const account = await accounts.create({ state: 'new' })
        await signIn(app, browser, account)
        const getStarted = new GetStartedPageObject(app, screen)
        const appShell = new AppShellPageObject(app, screen)
        await getStarted.goto()
        await expect(getStarted.agentsStep).toBeVisible({ timeout: 30_000 })
        await getStarted.next()
        await getStarted.continueWithoutExtensionButton.click()
        await expect(browser).toHaveURL(/\/dashboard\/search/)

        // The user reloads at once, before the dashboard has refreshed
        // anything: the app still knows the steps are done.
        await browser.reload()

        await expect(appShell.accountMenuButton).toBeVisible()
        await expect(browser).toHaveURL(/\/dashboard\/search/)
        await expect(getStarted.extensionStep).toBeHidden()
        const after = await onboardingPath(backend, account)
        expect(after?.progress?.questionnaire).toEqual(expect.any(String))
    })

    test('goes back from the extension step to the agents step', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
    }) => {
        const account = await accounts.create({ state: 'new' })
        await signIn(app, browser, account)
        const getStarted = new GetStartedPageObject(app, screen)
        await getStarted.goto()
        await expect(getStarted.agentsStep).toBeVisible({ timeout: 30_000 })
        await getStarted.next()
        await expect(getStarted.extensionStep).toBeVisible()

        await getStarted.previous()

        await expect(getStarted.agentsStep).toBeVisible()
        // Going back does not finish the steps.
        const after = await onboardingPath(backend, account)
        expect(after?.progress?.questionnaire).toBeUndefined()
        await getStarted.next()
        await expect(getStarted.extensionStep).toBeVisible()
    })

    test('works on a phone-sized screen', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
    }) => {
        const account = await accounts.create({ state: 'new' })
        await signIn(app, browser, account)
        await browser.setViewport({ width: 390, height: 844 })
        const getStarted = new GetStartedPageObject(app, screen)
        const appShell = new AppShellPageObject(app, screen)
        await getStarted.goto()
        await expect(getStarted.phoneIntroStep).toBeVisible({ timeout: 30_000 })
        await getStarted.continueButton.click()

        // Phones skip the browser extension step, so the agents step finishes.
        await expect(getStarted.agentsStep).toBeVisible()
        await getStarted.finishButton.click()

        await expect(appShell.addContentButton.first()).toBeVisible()
        await expect(getStarted.agentsStep).toBeHidden()
        const after = await onboardingPath(backend, account)
        expect(after?.progress?.questionnaire).toEqual(expect.any(String))
    })
})
