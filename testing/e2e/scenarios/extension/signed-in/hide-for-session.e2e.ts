import { expect } from 'e2e'
import { test } from '../../../extension/fixtures.ts'
import { ExtensionRibbonPageObject } from '../../../page-objects/extension-ribbon-page-object.ts'

test('a person hides Memex on the page for this session, and a reload brings it back', async ({
    browser,
    extension,
    signedInExtension,
}) => {
    expect(signedInExtension.id).toBeTruthy()
    const pageUrl =
        'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/304'
    await extension.openWebsite(browser, pageUrl)
    const ribbon = new ExtensionRibbonPageObject(
        extension.inPage(browser),
        browser,
    )
    await ribbon.open()
    await ribbon.hideForSession.tap()

    // Hidden: neither the ribbon nor its corner trigger is on the page.
    await expect(ribbon.savePage).toBeHidden()
    await expect(ribbon.trigger).toBeHidden()

    // A reload of the page shows the trigger again.
    await extension.openWebsite(browser, pageUrl)
    await expect(ribbon.trigger).toBeVisible()
})
