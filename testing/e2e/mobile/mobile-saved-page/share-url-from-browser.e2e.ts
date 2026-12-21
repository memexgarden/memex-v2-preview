// Workflow: share-url-from-other-app-saves-it (testing/e2e/coverage-plan/mobile.md).
import { describe } from '@e2e-dev/mobile'
import { expect } from 'e2e'
import {
    launchSignedIn,
    test,
    type TestAccount,
} from '../fixtures.ts'
import type { BackendProbe } from '../../fixtures.ts'
import { BrowserSharePageObject } from '../../page-objects/mobile/browser-share-page-object.ts'
import { SavedScreenPageObject } from '../../page-objects/mobile/saved-screen-page-object.ts'

// A real, stable public science article, shared from the device's browser.
const ARTICLE_URL = 'https://en.wikipedia.org/wiki/Mitochondrion'

interface LibraryEntry {
    content_id: string
}
interface SavedEntity {
    id: string
    metadata: { url?: string; normalized_url?: string; title?: string }
}
interface ProcessingRequest {
    id: string
    content_entity_id: string | null
}

async function savedEntities(backend: BackendProbe, account: TestAccount) {
    const entries = await backend.rows<LibraryEntry>(
        account,
        'user_content_entities',
    )
    if (entries.length === 0) return []
    return backend.rows<SavedEntity>(account, 'content_entities', {
        id: `in.(${entries.map((entry) => entry.content_id).join(',')})`,
    })
}

describe('share a link from the browser into Memex', () => {
    test('the shared page is saved once, the saved screen opens, and the page is in the library', async ({
        app,
        device,
        screen,
        accounts,
        backend,
    }) => {
        const account = await accounts.create()
        const browser = new BrowserSharePageObject(screen, device)
        const savedScreen = new SavedScreenPageObject(screen)
        await launchSignedIn(app, device, screen, account)
        expect(await savedEntities(backend, account)).toHaveLength(0)

        await browser.sharePage(ARTICLE_URL)

        // The share opened the app on its saved screen.
        await expect(savedScreen.savedHeading).toBeVisible({ timeout: 60_000 })
        await expect(savedScreen.noteField).toBeVisible()
        await expect(savedScreen.addTagsButton).toBeVisible()
        await expect(savedScreen.annotatePageButton).toBeVisible({
            timeout: 90_000,
        })

        // Persisted: exactly one library entry, for the shared URL, with its
        // processing request.
        await expect
            .poll(async () => (await savedEntities(backend, account)).length, {
                timeout: 90_000,
            })
            .toBe(1)
        const [entity] = await savedEntities(backend, account)
        expect(
            entity!.metadata.normalized_url ?? entity!.metadata.url,
        ).toContain('en.wikipedia.org/wiki/Mitochondri')
        const requests = await backend.rows<ProcessingRequest>(
            account,
            'content_processing_requests',
            { content_entity_id: `eq.${entity!.id}` },
        )
        expect(requests.length).toBeGreaterThanOrEqual(1)

        // Back on the dashboard, the library shows the saved page by its
        // stored (live) title.
        await savedScreen.backToDashboardButton.tap()
        await expect(screen.getByText(entity!.metadata.title!)).toBeVisible({
            timeout: 60_000,
        })
    })
})
