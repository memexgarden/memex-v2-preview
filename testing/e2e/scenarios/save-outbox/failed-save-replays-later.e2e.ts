import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { signIn, test } from '../../fixtures.ts'
import { AddContentPageObject } from '../../page-objects/add-content-page-object.ts'

// A stable, non-political public article.
const ARTICLE_URL = 'https://en.wikipedia.org/wiki/Plate_tectonics'
// Every save goes through this backend function.
const SAVE_FUNCTION = '**/api/v1/functions/save-content-entity'
// The reserved .invalid top-level domain never resolves (RFC 2606).
const UNREACHABLE = 'https://memex-e2e-unreachable.invalid/article'
// The dashboard's read of the failed saves, when it opens.
const FAILED_SAVES_READ =
    /\/content_processing_requests\?.*overall_status=eq\.failed/

describe('a save made while the backend is unreachable', () => {
    test('shows the failure, and saves the link once the app is back online', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
    }) => {
        const account = await accounts.create()
        await signIn(app, browser, account)
        const addContent = new AddContentPageObject(app, screen)
        await addContent.goto()
        await expect(addContent.emptyLibraryMessage).toBeVisible()
        // The connection to the save function drops.
        await browser.route(SAVE_FUNCTION, (route) => route.abort())

        await addContent.importUrls(ARTICLE_URL)

        await addContent.showImportSummary()
        await expect(addContent.importSummary(0, 1)).toBeVisible()
        expect(
            await backend.rows(account, 'content_processing_requests'),
        ).toHaveLength(0)
        expect(
            await backend.rows(account, 'user_content_entities'),
        ).toHaveLength(0)

        // Back online: the next visit replays the queued save by itself.
        await browser.unroute(SAVE_FUNCTION)
        await browser.reload()

        await expect
            .poll(
                async () =>
                    (await backend.rows(account, 'user_content_entities'))
                        .length,
                { timeout: 90_000 },
            )
            .toBe(1)
        const [entry] = await backend.rows<{ content_id: string }>(
            account,
            'user_content_entities',
        )
        const [entity] = await backend.rows<{
            metadata: { title?: string; normalized_url?: string }
        }>(account, 'content_entities', { id: `eq.${entry!.content_id}` })
        expect(entity!.metadata.normalized_url).toBe(
            'en.wikipedia.org/wiki/Plate_tectonics',
        )
        await expect(
            addContent.cardTitles(entity!.metadata.title!),
        ).toHaveCount(1)
        await browser.reload()
        await expect(
            addContent.cardTitles(entity!.metadata.title!),
        ).toHaveCount(1)
    })

    test('lists a queued save that fails again when the next visit sends it, without a reload', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
    }) => {
        const account = await accounts.create()
        await signIn(app, browser, account)
        const addContent = new AddContentPageObject(app, screen)
        await addContent.goto()
        await browser.route(SAVE_FUNCTION, (route) => route.abort())
        await addContent.importUrls(UNREACHABLE)
        await addContent.showImportSummary()
        await expect(addContent.importSummary(0, 1)).toBeVisible()
        expect(
            await backend.rows(account, 'content_processing_requests'),
        ).toHaveLength(0)
        await browser.unroute(SAVE_FUNCTION)
        // The next visit sends the queued save again. It is held until that
        // visit has read its failed saves, as on a slow connection.
        let releaseSave: () => void = () => {}
        const saveReleased = new Promise<void>((resolve) => {
            releaseSave = resolve
        })
        let heldSaves = 0
        await browser.route(SAVE_FUNCTION, async (route) => {
            heldSaves++
            await saveReleased
            await route.continue()
        })
        const failedSavesRead = browser.waitForResponse(FAILED_SAVES_READ)

        await browser.reload()
        await failedSavesRead
        await expect.poll(() => heldSaves).toBe(1)
        releaseSave()

        await expect(addContent.failedSavesCount(1)).toBeVisible()
        await addContent.openFailedSaves()
        await expect(
            addContent
                .failedSave(UNREACHABLE)
                .getByText(/Blocked outbound destination/),
        ).toBeVisible()
        const requests = await backend.rows<{
            fetch_status: string
            original_payload: { data?: { url?: string } }
        }>(account, 'content_processing_requests', {
            parent_request_id: 'is.null',
        })
        expect(requests).toHaveLength(1)
        expect(requests[0]!.fetch_status).toBe('failed')
        expect(requests[0]!.original_payload.data?.url).toBe(UNREACHABLE)
        await browser.unroute(SAVE_FUNCTION)
    })
})
