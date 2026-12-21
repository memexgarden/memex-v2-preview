import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import {
    readUserSettings,
    savePage,
    signIn,
    test,
    type TestAccount,
} from '../../fixtures.ts'
import { LibraryPageObject } from '../../page-objects/library-page-object.ts'
import { ResultTemplateEditorPageObject } from '../../page-objects/result-template-editor-page-object.ts'

// A real public page; its title comes from the live save.
const PAGE = 'https://en.wikipedia.org/wiki/Zettelkasten'
// A placeholder the editor offers that its starting template does not use.
const PLACEHOLDER = 'description'

/** The stored copy templates, as text, to compare before and after. */
async function storedTemplates(account: TestAccount): Promise<string> {
    return JSON.stringify(
        (await readUserSettings(account)).resultTemplates ?? null,
    )
}

// On the web app the editor offers only "Custom Markdown" ("Embed card" is
// for the Obsidian host). The page object reaches "Edit copy template" by
// keyboard: in the headless browser, mouse clicks on the hover-revealed
// "More options" submenu sometimes did not open it, or closed the menus
// without opening the editor (not confirmed by hand; reported).
describe('copy template of result cards', () => {
    test('adds a placeholder to the Markdown copy template, which is kept after a reload', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        const page = await savePage(account, PAGE)
        await signIn(app, browser, account)
        const library = new LibraryPageObject(app, screen)
        const editor = new ResultTemplateEditorPageObject(screen)
        await library.goto()
        await expect(library.card(page.title!)).toBeVisible()
        const before = await storedTemplates(account)

        await library.openCardActions(page.title!)
        await editor.open()
        await expect(editor.heading).toBeVisible()
        await expect(editor.customMarkdown).toBeChecked()
        const startingTemplate = await editor.templateField.inputValue()
        expect(startingTemplate).not.toContain(`{{${PLACEHOLDER}}}`)
        // An empty template cannot be saved.
        await editor.templateField.fill('')
        await expect(editor.saveTemplate).toBeDisabled()
        await editor.templateField.fill(startingTemplate)
        await expect(editor.saveTemplate).toBeEnabled()
        await editor.insertPlaceholder(PLACEHOLDER).click()
        const edited = await editor.templateField.inputValue()
        expect(edited).toContain(`{{${PLACEHOLDER}}}`)
        await editor.saveTemplate.click()

        await expect(editor.heading).toBeHidden()
        // Persisted: the stored templates changed, to the edited text.
        await expect.poll(() => storedTemplates(account)).not.toBe(before)
        expect(await storedTemplates(account)).toContain(JSON.stringify(edited))

        await browser.reload()
        await expect(library.card(page.title!)).toBeVisible()
        await library.openCardActions(page.title!)
        await editor.open()
        await expect(editor.templateField).toHaveValue(edited)
    })

    test('Cancel closes the editor without changing the template', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        const page = await savePage(account, PAGE)
        await signIn(app, browser, account)
        const library = new LibraryPageObject(app, screen)
        const editor = new ResultTemplateEditorPageObject(screen)
        await library.goto()
        await expect(library.card(page.title!)).toBeVisible()
        const before = await storedTemplates(account)

        await library.openCardActions(page.title!)
        await editor.open()
        const startingTemplate = await editor.templateField.inputValue()
        await editor.insertPlaceholder(PLACEHOLDER).click()
        await editor.cancel.click()

        await expect(editor.heading).toBeHidden()
        expect(await storedTemplates(account)).toBe(before)
        await library.openCardActions(page.title!)
        await editor.open()
        await expect(editor.templateField).toHaveValue(startingTemplate)
    })
})
