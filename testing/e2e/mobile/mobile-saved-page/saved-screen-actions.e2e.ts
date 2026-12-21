// Workflows: add-note-on-saved-screen, add-tags-on-saved-screen,
// annotate-from-saved-screen (testing/e2e/coverage-plan/mobile.md).
import { describe } from '@e2e-dev/mobile'
import { expect } from 'e2e'
import { launchSignedIn, test, type TestAccount } from '../fixtures.ts'
import { tagContent, type BackendProbe } from '../../fixtures.ts'
import { BrowserSharePageObject } from '../../page-objects/mobile/browser-share-page-object.ts'
import { InAppBrowserPageObject } from '../../page-objects/mobile/in-app-browser-page-object.ts'
import { SavedScreenPageObject } from '../../page-objects/mobile/saved-screen-page-object.ts'

// A real, stable public science article, shared from the device's browser.
const ARTICLE_URL = 'https://en.wikipedia.org/wiki/Ribosome'
// What the person types; user input, not content expectations.
const NOTE = 'Read the section on translation before the exam.'
const TAGS = ['Biology', 'Cell structure'] as const

interface SavedEntity {
    id: string
    metadata: { title?: string }
}

async function sharedPage(
    backend: BackendProbe,
    account: TestAccount,
): Promise<SavedEntity> {
    let entity: SavedEntity | undefined
    await expect
        .poll(
            async () => {
                const entries = await backend.rows<{ content_id: string }>(
                    account,
                    'user_content_entities',
                )
                if (entries.length !== 1) return entries.length
                ;[entity] = await backend.rows<SavedEntity>(
                    account,
                    'content_entities',
                    {
                        id: `eq.${entries[0]!.content_id}`,
                    },
                )
                return 1
            },
            { timeout: 90_000 },
        )
        .toBe(1)
    return entity!
}

/** Notes (annotations) linked to the page, as stored rows serialised. */
async function pageNotes(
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
    const rows = await backend.rows<Record<string, unknown>>(
        account,
        'content_entities',
        {
            type: 'eq.annotation',
            id: `in.(${links.map((link) => link.source_id).join(',')})`,
        },
    )
    return rows.map((row) => JSON.stringify(row))
}

describe('act on a shared page from the saved screen', () => {
    test('a note and tags added after sharing are stored on the page', async ({
        app,
        device,
        screen,
        accounts,
        backend,
    }) => {
        const account = await accounts.create()
        const tags = [
            await tagContent(account, TAGS[0], []),
            await tagContent(account, TAGS[1], []),
        ]
        const browser = new BrowserSharePageObject(screen, device)
        const savedScreen = new SavedScreenPageObject(screen)
        await launchSignedIn(app, device, screen, account)
        await browser.sharePage(ARTICLE_URL)
        await expect(savedScreen.savedHeading).toBeVisible({ timeout: 60_000 })
        const page = await sharedPage(backend, account)

        // Note.
        await expect(savedScreen.saveNoteButton).toBeDisabled()
        await savedScreen.noteField.fill(NOTE)
        // The confirm button sits in the header, above the keyboard.
        await savedScreen.saveNoteButton.tap()
        await expect(savedScreen.saveNoteButton).toBeDisabled({
            timeout: 30_000,
        })
        await expect
            .poll(async () => pageNotes(backend, account, page.id), {
                timeout: 30_000,
            })
            .toHaveLength(1)
        expect((await pageNotes(backend, account, page.id))[0]).toContain(NOTE)

        // Tags: filter, pick one, save.
        await savedScreen.addTagsButton.tap()
        await expect(savedScreen.tagRow(TAGS[0], false)).toBeVisible({
            timeout: 30_000,
        })
        await expect(savedScreen.tagRow(TAGS[1], false)).toBeVisible()
        await savedScreen.tagSearchField.fill('cell')
        await expect(savedScreen.tagRow(TAGS[0], false)).toBeHidden()
        await savedScreen.tagRow(TAGS[1], false).tap()
        await expect(savedScreen.tagRow(TAGS[1], true)).toBeVisible()
        await savedScreen.saveTagsButton.tap()

        // Back on the saved screen, the saved tag shows as a pill.
        await expect(savedScreen.savedHeading).toBeVisible({ timeout: 30_000 })
        await expect(savedScreen.savedTagPill(TAGS[1])).toBeVisible()
        await expect(savedScreen.savedTagPill(TAGS[0])).toBeHidden()
        const links = await backend.rows<{ tag_id: string }>(
            account,
            'user_content_entity_tags',
            { content_entity_id: `eq.${page.id}` },
        )
        expect(links.map((link) => link.tag_id)).toEqual([tags[1]!.id])
    })

    test('Annotate page opens the shared page in the in-app browser', async ({
        app,
        device,
        screen,
        accounts,
        backend,
    }) => {
        const account = await accounts.create()
        const browser = new BrowserSharePageObject(screen, device)
        const savedScreen = new SavedScreenPageObject(screen)
        const inAppBrowser = new InAppBrowserPageObject(screen, device)
        await launchSignedIn(app, device, screen, account)
        await browser.sharePage(ARTICLE_URL)
        await expect(savedScreen.savedHeading).toBeVisible({ timeout: 60_000 })
        const page = await sharedPage(backend, account)

        // "Loading annotator" until the reader is ready.
        await expect(savedScreen.annotatePageButton).toBeEnabled({
            timeout: 90_000,
        })
        await savedScreen.annotatePageButton.tap()

        // The live page, with the Memex footer, in the in-app browser.
        await expect(inAppBrowser.page(page.metadata.title!)).toBeVisible({
            timeout: 60_000,
        })
        await expect(inAppBrowser.notesButton).toBeVisible()
        await expect(inAppBrowser.backButton).toBeVisible()
    })
})
