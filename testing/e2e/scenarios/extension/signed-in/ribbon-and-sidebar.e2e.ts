import { expect } from 'e2e'
import { test } from '../../../extension/fixtures.ts'
import { ExtensionRibbonPageObject } from '../../../page-objects/extension-ribbon-page-object.ts'
import { ExtensionSidebarPageObject } from '../../../page-objects/extension-sidebar-page-object.ts'

// A real public article; nothing is saved here.
const PAGE_URL = 'https://en.wikipedia.org/wiki/Memex'

test('a person opens the Memex actions on a page, opens the notes sidebar and closes it again', async ({
    browser,
    extension,
    signedInExtension,
}) => {
    expect(signedInExtension.id).toBeTruthy()
    await extension.openWebsite(browser, PAGE_URL)
    const ribbon = new ExtensionRibbonPageObject(
        extension.inPage(browser),
        browser,
    )
    const sidebar = new ExtensionSidebarPageObject(extension.inPage(browser))

    // Hovering the corner trigger shows every page action by name.
    await ribbon.open()
    await expect(ribbon.savePage).toBeVisible()
    await expect(ribbon.addTags).toBeVisible()
    await expect(ribbon.search).toBeVisible()
    await expect(ribbon.ask).toBeVisible()
    await expect(ribbon.notes).toBeVisible()
    await expect(ribbon.blockSite).toBeVisible()
    await expect(ribbon.settingsAndHelp).toBeVisible()
    await expect(ribbon.hideForSession).toBeVisible()

    // Notes opens the sidebar on this page's notes.
    await ribbon.notes.tap()
    await expect(sidebar.actions).toBeVisible()
    await expect(sidebar.showNotes).toHaveAttribute('aria-pressed', 'true')
    await expect(sidebar.noteEditor).toBeVisible()

    // Closing the sidebar brings the corner trigger back.
    await sidebar.closeSidebar.tap()
    await expect(ribbon.trigger).toBeVisible()
})

test('Alt+F opens the library search in the sidebar on any page', async ({
    browser,
    extension,
    signedInExtension,
}) => {
    expect(signedInExtension.id).toBeTruthy()
    await extension.openWebsite(
        browser,
        'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/403',
    )
    await browser.keyboard.press('Alt+f')
    const sidebar = new ExtensionSidebarPageObject(extension.inPage(browser))
    await expect(sidebar.myLibrary).toHaveAttribute('aria-pressed', 'true')
    await expect(sidebar.librarySearch).toBeVisible()
})
