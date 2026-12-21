import { expect } from 'e2e'
import { test } from '../../../extension/fixtures.ts'

test('the installed extension runs its service worker and opens its options page', async ({
    browser,
    screen,
    extension,
}) => {
    await extension.serviceWorker()
    await extension.openOptions(browser, 'auth')
    await expect(browser).toHaveURL(extension.url('options.html#auth'))
    // Signed out: the extension's own sign-in screen.
    await expect(screen.getByRole('heading', 'Welcome to Memex')).toBeVisible()
    await expect(
        screen.getByRole('button', 'Continue with email'),
    ).toBeVisible()
})
