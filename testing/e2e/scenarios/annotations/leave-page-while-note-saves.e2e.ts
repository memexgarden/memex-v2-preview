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

// A real public page; its title is the one Wikipedia serves.
const PAGE_URL = 'https://en.wikipedia.org/wiki/Sourdough'
const PAGE_TITLE = 'Sourdough - Wikipedia'
// Every note save goes through this backend function.
const SAVE_FUNCTION = '**/api/v1/functions/save-content-entity'

describe('leaving the page right after saving a note', () => {
    test('reloads without asking once the note is saved, and keeps it', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
    }) => {
        const {
            account,
            pages: [page],
        } = await accounts.copy('cooking', { urls: [PAGE_URL] })
        await signIn(app, browser, account)
        const library = new LibraryPageObject(app, screen)
        const appShell = new AppShellPageObject(app, screen)
        const notes = new NotesSidebarPageObject(screen)
        await library.goto()
        const before = await noteIdsOf(backend, account, page!.id)
        await library.openCardNotes(PAGE_TITLE)
        await notes.writeNewNote('Rest the dough overnight')

        await notes.saveNote()

        // The age shows while the note card is hovered.

        await notes.noteCard('Rest the dough overnight').hover()

        await expect(
            notes.noteSavedAge('Rest the dough overnight'),
        ).toBeVisible()
        await expect
            .poll(
                async () =>
                    (await noteIdsOf(backend, account, page!.id)).length,
            )
            .toBe(before.length + 1)
        // The runner fails the test on any "leave page?" dialog.
        await browser.reload()
        await expect(appShell.accountMenuButton).toBeEnabled()
        await library.openCardNotes(PAGE_TITLE)
        await expect(notes.note('Rest the dough overnight')).toBeVisible()
    })

    test('asks before leaving while the save is still on its way', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
    }) => {
        const {
            account,
            pages: [page],
        } = await accounts.copy('cooking', { urls: [PAGE_URL] })
        await signIn(app, browser, account)
        const library = new LibraryPageObject(app, screen)
        const appShell = new AppShellPageObject(app, screen)
        const notes = new NotesSidebarPageObject(screen)
        await library.goto()
        const before = await noteIdsOf(backend, account, page!.id)
        await library.openCardNotes(PAGE_TITLE)
        await notes.writeNewNote('Score the loaf before baking')
        // The save request is held until the test lets it through.
        let releaseSave: () => void = () => {}
        const saveReleased = new Promise<void>((resolve) => {
            releaseSave = resolve
        })
        let saveRequests = 0
        await browser.route(SAVE_FUNCTION, async (route) => {
            saveRequests++
            await saveReleased
            await route.continue()
        })
        const leaveDialogs: string[] = []
        await browser.onDialog(async (dialog) => {
            leaveDialogs.push(dialog.type)
            await dialog.dismiss()
        })

        await notes.saveNote()
        await expect.poll(() => saveRequests).toBe(1)
        await expect(notes.note('Score the loaf before baking')).toBeVisible()
        // Dismissing the question cancels the reload, so it never completes.
        await browser.reload({ timeout: 3_000 }).catch(() => {})

        await expect.poll(() => leaveDialogs).toEqual(['beforeunload'])
        // Staying keeps the note, and the save finishes.
        releaseSave()
        // The age shows while the note card is hovered.
        await notes.noteCard('Score the loaf before baking').hover()
        await expect(
            notes.noteSavedAge('Score the loaf before baking'),
        ).toBeVisible()
        await expect
            .poll(
                async () =>
                    (await noteIdsOf(backend, account, page!.id)).length,
            )
            .toBe(before.length + 1)
        await browser.unroute(SAVE_FUNCTION)
        await browser.reload()
        await expect(appShell.accountMenuButton).toBeEnabled()
        await library.openCardNotes(PAGE_TITLE)
        await expect(notes.note('Score the loaf before baking')).toBeVisible()
        expect(leaveDialogs).toEqual(['beforeunload'])
    })
})

async function noteIdsOf(
    backend: BackendProbe,
    account: TestAccount,
    pageId: string,
): Promise<string[]> {
    const links = await backend.rows<{ source_id: string }>(
        account,
        'content_entities_relationships',
        { select: 'source_id', target_id: `eq.${pageId}` },
    )
    if (links.length === 0) return []
    const rows = await backend.rows<{ id: string }>(
        account,
        'content_entities',
        {
            select: 'id',
            type: 'eq.annotation',
            id: `in.(${links.map((link) => link.source_id).join(',')})`,
        },
    )
    return rows.map((row) => row.id).sort()
}
