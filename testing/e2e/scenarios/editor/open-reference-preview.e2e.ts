import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { signIn, test } from '../../fixtures.ts'
import { AskChatPageObject } from '../../page-objects/ask-chat-page-object.ts'
import { LibraryPageObject } from '../../page-objects/library-page-object.ts'
import { NotesSidebarPageObject } from '../../page-objects/notes-sidebar-page-object.ts'
import { ViewerPageObject } from '../../page-objects/viewer-page-object.ts'

// Real public pages; their titles are the ones Wikipedia serves.
const KEFIR = 'https://en.wikipedia.org/wiki/Kefir'
const SOURDOUGH = 'https://en.wikipedia.org/wiki/Sourdough'
// Seeded library page; its title comes from the saved live page.
const TARDIGRADE = 'https://en.wikipedia.org/wiki/Tardigrade'

// Clicking a reference shows the referenced item's card; clicking that card
// opens the item the way its search result does. Without the browser
// extension, the dashboard opens a saved page in the Memex reader (/read/<id>)
// in a new tab.
describe('open a reference from its preview card', () => {
    test('opens a page a note links to in the reader, and the note stays open', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const {
            account,
            pages: [kefir, sourdough],
        } = await accounts.copy('cooking', { urls: [KEFIR, SOURDOUGH] })
        await signIn(app, browser, account)
        const library = new LibraryPageObject(app, screen)
        const notes = new NotesSidebarPageObject(screen)
        await library.goto()
        await library.openCardNotes(sourdough!.title!)
        await notes.newNoteEditor.pressSequentially('Compare with ')
        await notes.newNoteEditor.press('@')
        await notes.referenceOption(kefir!.title!).click()
        await notes.saveNote()
        const chip = notes.referenceChip('Compare with', kefir!.title!)
        await expect(chip).toBeVisible()

        await chip.click()
        const card = notes.referencePreviewCard(kefir!.title!)
        await expect(card).toBeVisible()
        const tab = await browser.waitForPopup(() => card.click())

        // The new tab is the reader, showing the linked page.
        expect(new URL(await tab.url()).pathname).toMatch(/^\/read\//)
        const viewer = new ViewerPageObject(app, screen, browser)
        await expect(viewer.title(kefir!.title!)).toBeVisible({
            timeout: 30_000,
        })
        await tab.close()
        // The card closed, and the click did not reach the chip under it.
        await expect(card).toBeHidden()
        await expect(chip).toBeVisible()
        await expect(browser).toHaveURL(/\/dashboard/)
    })

    test('opens a page referenced in the Ask composer in the reader', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const seeded = await accounts.seeded('library')
        const tardigrade = seeded.page(TARDIGRADE)
        await signIn(app, browser, seeded.account)
        const ask = new AskChatPageObject(app, screen, browser)
        await ask.goto()
        await ask.addReference(tardigrade!.title!)
        const chip = ask.referenceChip(tardigrade!.title!)
        await expect(chip).toBeVisible()

        await chip.click()
        const card = ask.referencePreviewCard(tardigrade!.title!)
        await expect(card).toBeVisible()
        const tab = await browser.waitForPopup(() => card.click())

        expect(new URL(await tab.url()).pathname).toMatch(/^\/read\//)
        const viewer = new ViewerPageObject(app, screen, browser)
        await expect(viewer.title(tardigrade!.title!)).toBeVisible({
            timeout: 30_000,
        })
        await tab.close()
        await expect(card).toBeHidden()
        await expect(chip).toBeVisible()
        // The reference is still in the composer.
        await expect(ask.referenceChips).toHaveCount(1)
    })
})
