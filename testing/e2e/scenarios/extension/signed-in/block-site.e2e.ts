import { expect } from 'e2e'
import { test } from '../../../extension/fixtures.ts'
import { ExtensionRibbonPageObject } from '../../../page-objects/extension-ribbon-page-object.ts'

test('"Block this site" takes the person to the blocklist settings', async ({
    browser,
    extension,
    signedInExtension,
}) => {
    expect(signedInExtension.id).toBeTruthy()
    await extension.openWebsite(
        browser,
        'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/307',
    )
    const ribbon = new ExtensionRibbonPageObject(
        extension.inPage(browser),
        browser,
    )
    await ribbon.open()
    await ribbon.blockSite.tap()

    const settings = extension.inPage(browser).getByRole('dialog', 'Settings')
    await expect(settings).toBeVisible()
    await expect(settings.getByRole('region', 'Blocklist')).toBeVisible()
})
