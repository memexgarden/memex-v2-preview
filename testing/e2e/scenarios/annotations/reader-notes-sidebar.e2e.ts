import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { savePage, signIn, test } from '../../fixtures.ts'
import { NotesSidebarPageObject } from '../../page-objects/notes-sidebar-page-object.ts'

// A real public page; its title is the one Wikipedia serves.
const PAGE_URL = 'https://en.wikipedia.org/wiki/Sourdough'

describe('notes in the reader', () => {
    test('shows the notes sidebar next to the page on a desktop screen', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        const page = await savePage(account, PAGE_URL)
        await signIn(app, browser, account)
        await browser.setViewport({ width: 1440, height: 900 })
        const notes = new NotesSidebarPageObject(screen)

        await app.open(`/read/${page.id}`)

        await expect(notes.newNoteEditor).toBeVisible()
        await notes.writeNewNote('Feed the starter twice a day')
        await notes.saveNoteButton.click({ timeout: 5_000 })
        await expect(notes.note('Feed the starter twice a day')).toBeVisible()
    })
})
