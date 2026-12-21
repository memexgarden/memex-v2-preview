import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import {
    signIn,
    tagContent,
    test,
    type BackendProbe,
    type TestAccount,
} from '../../fixtures.ts'
import { AddContentPageObject } from '../../page-objects/add-content-page-object.ts'

// Stable, non-political public articles. Expected titles are never written
// here: they are read from what Memex fetched from the live page.
const PHOTOSYNTHESIS = 'https://en.wikipedia.org/wiki/Photosynthesis'
const MITOCHONDRION = 'https://en.wikipedia.org/wiki/Mitochondrion'
const PLATE_TECTONICS = 'https://en.wikipedia.org/wiki/Plate_tectonics'
// arXiv 1706.03762v7 as a PDF link, and its first-page title.
const PAPER_PDF_URL = 'https://arxiv.org/pdf/1706.03762v7'
const PAPER_TITLE = 'Attention Is All You Need'
// A short public-domain educational video (the first YouTube upload).
const YOUTUBE_VIDEO = 'https://www.youtube.com/watch?v=jNQXAC9IVRw'
// The reserved .invalid top-level domain never resolves (RFC 2606).
const UNREACHABLE = 'https://memex-e2e-unreachable.invalid/article'
// The app's read of its failed saves (and its other processing requests).
const FAILED_SAVES_READ = '**/content_processing_requests?*'

interface LibraryEntry {
    content_id: string
}
interface SavedEntity {
    id: string
    type: string
    metadata: { url?: string; title?: string; normalized_url?: string }
}
interface ProcessingRequest {
    id: string
    content_entity_id: string | null
    fetch_status: string
    original_payload: { data?: { url?: string } }
}

async function libraryEntries(backend: BackendProbe, account: TestAccount) {
    return backend.rows<LibraryEntry>(account, 'user_content_entities')
}

async function savedEntities(backend: BackendProbe, account: TestAccount) {
    const entries = await libraryEntries(backend, account)
    if (entries.length === 0) return []
    return backend.rows<SavedEntity>(account, 'content_entities', {
        id: `in.(${entries.map((entry) => entry.content_id).join(',')})`,
    })
}

async function processingRequests(backend: BackendProbe, account: TestAccount) {
    return backend.rows<ProcessingRequest>(
        account,
        'content_processing_requests',
        { parent_request_id: 'is.null' },
    )
}

/** Waits until the account's library holds `count` entries, then returns its entities. */
async function waitForLibrary(
    backend: BackendProbe,
    account: TestAccount,
    count: number,
): Promise<SavedEntity[]> {
    await expect
        .poll(async () => (await libraryEntries(backend, account)).length, {
            timeout: 90_000,
        })
        .toBe(count)
    return savedEntities(backend, account)
}

describe('add one URL from the dashboard', () => {
    test('saves the page, shows its card with the live title, and keeps it after a reload', async ({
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
        expect(await libraryEntries(backend, account)).toHaveLength(0)

        await addContent.importUrls(PHOTOSYNTHESIS)

        await expect(addContent.urlsField).toBeHidden()
        const [entity] = await waitForLibrary(backend, account, 1)
        expect(entity!.type).toBe('web')
        expect(entity!.metadata.normalized_url).toBe(
            'en.wikipedia.org/wiki/Photosynthesis',
        )
        const title = entity!.metadata.title!
        expect(title).toContain('Photosynthesis')
        await expect(addContent.cardTitles(title)).toHaveCount(1)
        await addContent.showImportSummary()
        await expect(addContent.importSummary(1, 0)).toBeVisible()
        const requests = await processingRequests(backend, account)
        expect(requests).toHaveLength(1)
        expect(requests[0]!.content_entity_id).toBe(entity!.id)
        expect(requests[0]!.fetch_status).toBe('completed')

        await browser.reload()
        await expect(addContent.cardTitles(title)).toHaveCount(1)
        await expect(addContent.emptyLibraryMessage).toBeHidden()
    })

    test('drops tracking parameters, so the link saves as the same page', async ({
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

        await addContent.importUrls(
            `${MITOCHONDRION}?utm_source=newsletter&utm_medium=email`,
        )

        const [entity] = await waitForLibrary(backend, account, 1)
        expect(entity!.metadata.normalized_url).toBe(
            'en.wikipedia.org/wiki/Mitochondrion',
        )
        await expect(
            addContent.cardTitles(entity!.metadata.title!),
        ).toHaveCount(1)
    })

    test('adding a link that is already saved keeps a single card', async ({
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
        await addContent.importUrls(PHOTOSYNTHESIS)
        const [entity] = await waitForLibrary(backend, account, 1)
        const title = entity!.metadata.title!
        await expect(addContent.cardTitles(title)).toHaveCount(1)
        // The card shows before the import finishes, and a press of Add means
        // something else once it has: wait for the finished import.
        await expect(addContent.addMenuButton).toHaveAttribute(
            'aria-description',
            addContent.finishedImportDescription,
        )

        await addContent.importUrls(PHOTOSYNTHESIS)

        await expect(addContent.urlsField).toBeHidden()
        await addContent.showImportSummary()
        await expect(addContent.importSummary(1, 0)).toBeVisible()
        await expect(addContent.cardTitles(title)).toHaveCount(1)
        expect(await libraryEntries(backend, account)).toHaveLength(1)
        await browser.reload()
        await expect(addContent.cardTitles(title)).toHaveCount(1)
    })

    test('keeps Import disabled while the field is empty or only spaces', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        await signIn(app, browser, account)
        const addContent = new AddContentPageObject(app, screen)
        await addContent.goto()

        await addContent.openAddUrls()

        await expect(addContent.urlsField).toBeVisible()
        await expect(addContent.importButton).toBeDisabled()
        await addContent.urlsField.fill('   \n  ')
        await expect(addContent.importButton).toBeDisabled()
        await addContent.urlsField.fill(PHOTOSYNTHESIS)
        await expect(addContent.importButton).toBeEnabled()
    })

    test('saves nothing for text that holds no link', async ({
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

        await addContent.importUrls('photosynthesis in plants')

        await expect(addContent.urlsField).toBeHidden()
        await expect(addContent.emptyLibraryMessage).toBeVisible()
        expect(await libraryEntries(backend, account)).toHaveLength(0)
        expect(await processingRequests(backend, account)).toHaveLength(0)
    })

    test('shows a link that cannot be fetched as failed, with its reason', async ({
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

        await addContent.importUrls(UNREACHABLE)

        await addContent.showImportSummary()
        await expect(addContent.importSummary(0, 1)).toBeVisible()
        await expect
            .poll(
                async () => (await processingRequests(backend, account)).length,
            )
            .toBe(1)
        const [request] = await processingRequests(backend, account)
        expect(request!.fetch_status).toBe('failed')
        expect(request!.original_payload.data?.url).toBe(UNREACHABLE)
        expect(await libraryEntries(backend, account)).toHaveLength(0)
        // The Failed saves list loads with the page (reported: it does not
        // update when an import fails), so the next visit shows the entry.
        await browser.reload()
        await expect(addContent.failedSavesCount(1)).toBeVisible()
        await addContent.openFailedSaves()
        await expect(addContent.failedSave(UNREACHABLE)).toBeVisible()
        await expect(
            addContent
                .failedSave(UNREACHABLE)
                .getByText(/Blocked outbound destination/),
        ).toBeVisible()
    })
})

describe('the Add button right after an import', () => {
    test('announces that its first press hides the import summary, and the next press opens the menu', async ({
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
        await addContent.importUrls(PHOTOSYNTHESIS)
        const [entity] = await waitForLibrary(backend, account, 1)
        await expect(
            addContent.cardTitles(entity!.metadata.title!),
        ).toHaveCount(1)

        await expect(addContent.addMenuButton).toHaveAttribute(
            'aria-description',
            addContent.finishedImportDescription,
        )
        await addContent.addMenuButton.click()

        await expect(addContent.addMenuButton).not.toHaveAttribute(
            'aria-description',
            addContent.finishedImportDescription,
        )
        await expect(addContent.addUrlsMenuItem).toBeHidden()
        await addContent.addMenuButton.click()
        await expect(addContent.addUrlsMenuItem).toBeVisible()
    })

    test('opens the Add menu with openAddMenu while the finished import shows', async ({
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
        await addContent.importUrls(PHOTOSYNTHESIS)
        await waitForLibrary(backend, account, 1)
        await expect(addContent.addMenuButton).toHaveAttribute(
            'aria-description',
            addContent.finishedImportDescription,
        )

        await addContent.openAddMenu()

        await expect(addContent.addUrlsMenuItem).toBeVisible()
    })

    test('adds another link from the Add menu while an import still runs', async ({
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
        await addContent.importUrls(`${PHOTOSYNTHESIS}\n${MITOCHONDRION}`)

        // No wait: the first import is still running when Add is pressed.
        await addContent.importUrls(PLATE_TECTONICS)

        await expect(addContent.urlsField).toBeHidden()
        const entities = await waitForLibrary(backend, account, 3)
        for (const entity of entities) {
            await expect(
                addContent.cardTitles(entity.metadata.title!),
            ).toHaveCount(1)
        }
        await browser.reload()
        for (const entity of entities) {
            await expect(
                addContent.cardTitles(entity.metadata.title!),
            ).toHaveCount(1)
        }
    })
})

describe('the Failed saves list', () => {
    test('retrying a link that still cannot be fetched keeps it in the list', async ({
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
        await addContent.importUrls(UNREACHABLE)
        // The save has failed, not only started.
        await expect
            .poll(async () =>
                (await processingRequests(backend, account)).map(
                    (row) => row.fetch_status,
                ),
            )
            .toEqual(['failed'])
        await browser.reload()
        await addContent.openFailedSaves()
        await expect(addContent.failedSave(UNREACHABLE)).toBeVisible()

        await addContent.retryFailedSave(UNREACHABLE)

        await expect(addContent.failedSavesCount(1)).toBeVisible()
        await expect(addContent.failedSave(UNREACHABLE)).toBeVisible()
        const requests = await processingRequests(backend, account)
        expect(requests.every((row) => row.fetch_status === 'failed')).toBe(
            true,
        )
        expect(await libraryEntries(backend, account)).toHaveLength(0)
    })

    test('deleting a failed save removes it for good', async ({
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
        await addContent.importUrls(UNREACHABLE)
        // The save has failed, not only started.
        await expect
            .poll(async () =>
                (await processingRequests(backend, account)).map(
                    (row) => row.fetch_status,
                ),
            )
            .toEqual(['failed'])
        await browser.reload()
        await addContent.openFailedSaves()

        await addContent.deleteFailedSave(UNREACHABLE)

        await expect(addContent.failedSavesButton).toBeHidden()
        await expect
            .poll(
                async () => (await processingRequests(backend, account)).length,
            )
            .toBe(0)
        await browser.reload()
        await expect(addContent.emptyLibraryMessage).toBeVisible()
        await expect(addContent.failedSavesButton).toBeHidden()
    })
})

describe('the Failed saves list when it cannot be read', () => {
    test('shows that the list could not be loaded instead of an empty list, and the entry after a reload', async ({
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
        await addContent.importUrls(UNREACHABLE)
        // The save has failed, not only started.
        await expect
            .poll(async () =>
                (await processingRequests(backend, account)).map(
                    (row) => row.fetch_status,
                ),
            )
            .toEqual(['failed'])
        // The backend refuses the read of the Failed saves list.
        let refusedReads = 0
        await browser.route(FAILED_SAVES_READ, async (route) => {
            if (
                route.request.method === 'GET' &&
                route.request.url.includes('overall_status=eq.failed')
            ) {
                refusedReads++
                await route.fulfill({
                    status: 500,
                    json: { message: 'Internal Server Error' },
                })
                return
            }
            await route.fallback()
        })

        await browser.reload()

        await expect.poll(() => refusedReads).toBeGreaterThan(0)
        await expect(addContent.failedSavesLoadFailedButton).toBeVisible()
        await expect(addContent.failedSavesButton).toBeHidden()
        await addContent.failedSavesLoadFailedButton.click()
        await expect(addContent.failedSavesLoadError).toBeVisible()
        await expect(addContent.failedSave(UNREACHABLE)).toBeHidden()

        // Once the backend answers again, the failed save is still listed.
        await browser.unroute(FAILED_SAVES_READ)
        await browser.reload()
        await expect(addContent.failedSavesCount(1)).toBeVisible()
        await expect(addContent.failedSavesLoadFailedButton).toBeHidden()
        await addContent.openFailedSaves()
        await expect(addContent.failedSave(UNREACHABLE)).toBeVisible()
        expect(
            (await processingRequests(backend, account)).map(
                (row) => row.fetch_status,
            ),
        ).toEqual(['failed'])
    })
})

describe('add a URL with a tag', () => {
    test('tags the saved page with the chosen tag, also after a reload', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
    }) => {
        const account = await accounts.create()
        // The tag exists before; tagging the new page is the action under test.
        const tag = await tagContent(account, 'Biology', [])
        await signIn(app, browser, account)
        const addContent = new AddContentPageObject(app, screen)
        await addContent.goto()
        await addContent.openAddUrls()
        await addContent.urlsField.fill(MITOCHONDRION)

        await addContent.pickTag(tag.name)
        await expect(addContent.tagPicker).toBeHidden()
        await addContent.importButton.click()

        const [entity] = await waitForLibrary(backend, account, 1)
        await expect
            .poll(
                async () =>
                    (
                        await backend.rows<{ tag_id: string }>(
                            account,
                            'user_content_entity_tags',
                            { content_entity_id: `eq.${entity!.id}` },
                        )
                    ).map((row) => row.tag_id),
                { timeout: 30_000 },
            )
            .toEqual([tag.id])
        const title = entity!.metadata.title!
        await expect(addContent.cardTag(title, tag.name)).toBeVisible()
        await browser.reload()
        await expect(addContent.cardTag(title, tag.name)).toBeVisible()
    })
})

describe('add several URLs at once', () => {
    test('saves every link of a list separated by new lines and commas, once each', async ({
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

        // The third link repeats the first one.
        await addContent.importUrls(
            `${PHOTOSYNTHESIS}\n${MITOCHONDRION}, ${PHOTOSYNTHESIS}\n${PLATE_TECTONICS}`,
        )

        const entities = await waitForLibrary(backend, account, 3)
        expect(
            entities.map((entity) => entity.metadata.normalized_url).sort(),
        ).toEqual([
            'en.wikipedia.org/wiki/Mitochondrion',
            'en.wikipedia.org/wiki/Photosynthesis',
            'en.wikipedia.org/wiki/Plate_tectonics',
        ])
        for (const entity of entities) {
            await expect(
                addContent.cardTitles(entity.metadata.title!),
            ).toHaveCount(1)
        }
        // The import summary counts the repeated link twice ("4 saved");
        // reported to Oliver, so it is not asserted here.
        await browser.reload()
        for (const entity of entities) {
            await expect(
                addContent.cardTitles(entity.metadata.title!),
            ).toHaveCount(1)
        }
    })

    test('saves the good links and lists the one that fails', async ({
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

        await addContent.importUrls(`${MITOCHONDRION}\n${UNREACHABLE}`)

        const [entity] = await waitForLibrary(backend, account, 1)
        expect(entity!.metadata.normalized_url).toBe(
            'en.wikipedia.org/wiki/Mitochondrion',
        )
        await expect(
            addContent.cardTitles(entity!.metadata.title!),
        ).toHaveCount(1)
        await addContent.showImportSummary()
        await expect(addContent.importSummary(1, 1)).toBeVisible()
        await browser.reload()
        await expect(addContent.failedSavesCount(1)).toBeVisible()
        await addContent.openFailedSaves()
        await expect(addContent.failedSave(UNREACHABLE)).toBeVisible()
    })
})

describe('add URLs from the search field', () => {
    test('saves a link pasted into search', async ({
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

        await addContent.submitInSearchField(PHOTOSYNTHESIS)

        // Reported: the field keeps the link although the import clears the
        // query, so the field value is not asserted.
        const [entity] = await waitForLibrary(backend, account, 1)
        expect(entity!.metadata.normalized_url).toBe(
            'en.wikipedia.org/wiki/Photosynthesis',
        )
        await expect(
            addContent.cardTitles(entity!.metadata.title!),
        ).toHaveCount(1)
        await browser.reload()
        await expect(
            addContent.cardTitles(entity!.metadata.title!),
        ).toHaveCount(1)
    })

    test('saves each of several comma-separated links', async ({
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

        await addContent.submitInSearchField(
            `${PHOTOSYNTHESIS}, ${MITOCHONDRION}`,
        )

        const entities = await waitForLibrary(backend, account, 2)
        for (const entity of entities) {
            await expect(
                addContent.cardTitles(entity.metadata.title!),
            ).toHaveCount(1)
        }
    })

    test('treats text without a link as a search and saves nothing', async ({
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

        await addContent.submitInSearchField('photosynthesis')

        await expect(addContent.searchField).toHaveValue('photosynthesis')
        expect(await processingRequests(backend, account)).toHaveLength(0)
        expect(await libraryEntries(backend, account)).toHaveLength(0)
    })
})

describe('add a link of each content type', () => {
    test(
        'adds a PDF link as a PDF titled from its first page',
        { timeout: 300_000 },
        async ({ app, browser, screen, accounts, backend }) => {
            const account = await accounts.create()
            await signIn(app, browser, account)
            const addContent = new AddContentPageObject(app, screen)
            await addContent.goto()

            await addContent.importUrls(PAPER_PDF_URL)

            const [entity] = await waitForLibrary(backend, account, 1)
            expect(entity!.type).toBe('pdf')
            await addContent.showImportSummary()
            await expect(addContent.importSummary(1, 0)).toBeVisible()
            const requests = await processingRequests(backend, account)
            expect(requests).toHaveLength(1)
            expect(requests[0]!.content_entity_id).toBe(entity!.id)
            expect(requests[0]!.fetch_status).toBe('completed')
            // The card shows on the next visit (see the live-update case below).
            await browser.reload()
            await expect(addContent.cardTitles(PAPER_TITLE)).toHaveCount(1, {
                timeout: 240_000,
            })
        },
    )

    test(
        'shows the card of an added PDF link without a reload',
        {
            timeout: 300_000,
        },
        async ({ app, browser, screen, accounts, backend }) => {
            const account = await accounts.create()
            await signIn(app, browser, account)
            const addContent = new AddContentPageObject(app, screen)
            await addContent.goto()

            await addContent.importUrls(PAPER_PDF_URL)

            await waitForLibrary(backend, account, 1)
            await expect(addContent.cardTitles(PAPER_TITLE)).toHaveCount(1, {
                timeout: 30_000,
            })
        },
    )

    test(
        'adds a YouTube link as a video',
        {
            timeout: 180_000,
            fail: 'Blocked: the local SocialCrawl account has 0 credits (402 INSUFFICIENT_CREDITS)',
        },
        async ({ app, browser, screen, accounts, backend }) => {
            const account = await accounts.create()
            await signIn(app, browser, account)
            const addContent = new AddContentPageObject(app, screen)
            await addContent.goto()

            await addContent.importUrls(YOUTUBE_VIDEO)

            const [entity] = await waitForLibrary(backend, account, 1)
            expect(entity!.type).toBe('youtube')
            await expect(
                addContent.cardTitles(entity!.metadata.title!),
            ).toHaveCount(1)
            await browser.reload()
            await expect(
                addContent.cardTitles(entity!.metadata.title!),
            ).toHaveCount(1)
        },
    )
})
