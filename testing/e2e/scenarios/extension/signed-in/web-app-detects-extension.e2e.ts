import { expect } from 'e2e'
import { test } from '../../../extension/fixtures.ts'
import { SaveAnywherePromptPageObject } from '../../../page-objects/save-anywhere-prompt-page-object.ts'

test('the web app knows the extension is installed: it suggests only the mobile apps, never installing the extension', async ({
    app,
    screen,
    signedInExtension,
}) => {
    expect(signedInExtension.id).toBeTruthy()
    // The person opens their dashboard in the browser that has Memex installed.
    await app.open('/dashboard')
    const prompt = new SaveAnywherePromptPageObject(screen)

    // The card slides in after a short delay, with the apps only.
    await expect(prompt.onTheGo).toBeVisible({ timeout: 15_000 })
    await expect(prompt.ios).toBeVisible()
    await expect(prompt.android).toBeVisible()
    await expect(prompt.installExtension).toBeHidden()
    await expect(prompt.fromAnywhere).toBeHidden()
    await expect(prompt.fromYourBrowser).toBeHidden()
})
