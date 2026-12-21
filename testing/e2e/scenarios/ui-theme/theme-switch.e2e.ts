import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { signIn, test } from '../../fixtures.ts'
import { AppShellPageObject } from '../../page-objects/app-shell-page-object.ts'
import { SignInPageObject } from '../../page-objects/sign-in-page-object.ts'
import { ThemeSwitchPageObject } from '../../page-objects/theme-switch-page-object.ts'

describe('theme preference', () => {
    test('chooses the dark theme in the account menu and keeps it after a reload', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        await signIn(app, browser, account)
        const appShell = new AppShellPageObject(app, screen)
        const theme = new ThemeSwitchPageObject(screen)
        await appShell.goto()
        await appShell.openAccountMenu()
        await expect(theme.choice('System theme')).toHaveAttribute(
            'aria-pressed',
            'true',
        )

        await theme.choose('Dark theme')

        await expect(theme.choice('Dark theme')).toHaveAttribute(
            'aria-pressed',
            'true',
        )
        await expect(theme.choice('System theme')).toHaveAttribute(
            'aria-pressed',
            'false',
        )
        await browser.reload()
        await appShell.openAccountMenu()
        await expect(theme.choice('Dark theme')).toHaveAttribute(
            'aria-pressed',
            'true',
        )

        await theme.choose('Light theme')

        await expect(theme.choice('Light theme')).toHaveAttribute(
            'aria-pressed',
            'true',
        )
        await browser.reload()
        await appShell.openAccountMenu()
        await expect(theme.choice('Light theme')).toHaveAttribute(
            'aria-pressed',
            'true',
        )
    })

    test('keeps a choice made on the sign-in page after signing in', async ({
        app,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        const signInPage = new SignInPageObject(app, screen)
        const appShell = new AppShellPageObject(app, screen)
        const theme = new ThemeSwitchPageObject(screen)
        await signInPage.goto()

        await theme.choose('Dark theme')
        await expect(theme.choice('Dark theme')).toHaveAttribute(
            'aria-pressed',
            'true',
        )
        await signInPage.openEmailLogIn()
        await signInPage.signIn(account)

        await expect(appShell.accountMenuButton).toBeVisible()
        await appShell.openAccountMenu()
        await expect(theme.choice('Dark theme')).toHaveAttribute(
            'aria-pressed',
            'true',
        )
    })
})
