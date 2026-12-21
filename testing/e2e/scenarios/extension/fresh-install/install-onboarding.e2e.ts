import { expect } from 'e2e'
import { test } from '../../../extension/fixtures.ts'

test('installing the extension opens the Memex sign-in page for onboarding', async ({
    extension,
}) => {
    // A newly installed extension (this folder's profile is new every time)
    // opens its server's sign-in page, marked as extension onboarding, in a
    // tab of its own.
    await expect
        // oxlint-disable-next-line memex/return-await
        .poll(async () => await extension.openTabUrls(), { timeout: 20_000 })
        .toContain(
            `${extension.namespace.serverOrigin}/auth?extensionOnboarding=1`,
        )
})
