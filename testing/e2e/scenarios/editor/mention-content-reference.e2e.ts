import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import {
    type BackendProbe,
    signIn,
    type TestAccount,
    test,
} from '../../fixtures.ts'
import { AppShellPageObject } from '../../page-objects/app-shell-page-object.ts'
import { LibraryPageObject } from '../../page-objects/library-page-object.ts'
import { NotesSidebarPageObject } from '../../page-objects/notes-sidebar-page-object.ts'

// Real public pages; their titles are the ones Wikipedia serves.
const URLS = [
    'https://en.wikipedia.org/wiki/Kefir',
    'https://en.wikipedia.org/wiki/Sourdough',
]

describe('reference another saved item in a note', () => {
    test('links a saved item with @, and keeps the link after a reload', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
    }) => {
        const {
            account,
            pages: [kefir, sourdough],
        } = await accounts.copy('cooking', { urls: URLS })
        await signIn(app, browser, account)
        const library = new LibraryPageObject(app, screen)
        const appShell = new AppShellPageObject(app, screen)
        const notes = new NotesSidebarPageObject(screen)
        await library.goto()
        await library.openCardNotes(sourdough!.title!)

        await notes.newNoteEditor.pressSequentially('Compare with ')
        await notes.newNoteEditor.press('@')
        await expect(notes.referencePicker).toBeVisible()
        await notes.referenceOption(kefir!.title!).click()
        await expect(notes.referencePicker).toBeHidden()
        await expect(notes.newNoteEditor.getByText(kefir!.title!)).toBeVisible()
        await notes.saveNote()

        await expect
            .poll(async () =>
                referencesFromNotesOn(backend, account, sourdough!.id),
            )
            .toEqual(expect.arrayContaining([kefir!.id]))
        await expect(
            notes.referenceChip('Compare with', kefir!.title!),
        ).toBeVisible()
        // Until the app has the backend's answer, leaving the page asks first.
        // The age shows while the note card is hovered.
        await notes.noteCard('Compare with').hover()
        await expect(notes.noteSavedAge('Compare with')).toBeVisible()
        await browser.reload()
        await expect(appShell.accountMenuButton).toBeEnabled()
        await library.openCardNotes(sourdough!.title!)
        await expect(
            notes.referenceChip('Compare with', kefir!.title!),
        ).toBeVisible()
    })
})

/** Items that notes on the page link to, apart from the page itself. */
async function referencesFromNotesOn(
    backend: BackendProbe,
    account: TestAccount,
    pageId: string,
): Promise<string[]> {
    const toPage = await backend.rows<{ source_id: string }>(
        account,
        'content_entities_relationships',
        { select: 'source_id', target_id: `eq.${pageId}` },
    )
    if (toPage.length === 0) return []
    const links = await backend.rows<{ target_id: string }>(
        account,
        'content_entities_relationships',
        {
            select: 'target_id',
            source_id: `in.(${toPage.map((row) => row.source_id).join(',')})`,
            target_id: `neq.${pageId}`,
        },
    )
    return [...new Set(links.map((row) => row.target_id))].sort()
}
