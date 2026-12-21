import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import {
    exhaustFreeStorage,
    realFile,
    signIn,
    storedImageIsWebp,
    storedPdfDigest,
    test,
    userUploadFiles,
    type BackendProbe,
    type TestAccount,
} from '../../fixtures.ts'
import { AddContentPageObject } from '../../page-objects/add-content-page-object.ts'

// Real files with provenance in .cache/e2e-round/files/README.md.
const PAPER = 'attention-is-all-you-need-1706.03762v7.pdf'
// SHA-256 of the downloaded arXiv PDF (README.md); Memex keys PDFs by it.
const PAPER_SHA256 =
    'bdfaa68d8984f0dc02beaca527b76f207d99b666d31d1da728ee0728182df697'
// The title printed on the paper's first page (arXiv 1706.03762).
const PAPER_TITLE = 'Attention Is All You Need'
const PAPER_PAGES = 15
const EARTH_PHOTO = 'earth-apollo17-500px.jpg'
const JPEG_NAMED_PDF = 'earth-apollo17-500px-jpeg-bytes-named.pdf'
const MARKDOWN_FILE = 'README.md'

interface SavedEntity {
    id: string
    type: string
    external_id: string | null
    lifecycle_status: string | null
    metadata: {
        title?: string
        page_count?: number
        source_title?: string
        mime_type?: string
    }
}

async function savedEntities(
    backend: BackendProbe,
    account: TestAccount,
): Promise<SavedEntity[]> {
    const entries = await backend.rows<{ content_id: string }>(
        account,
        'user_content_entities',
    )
    if (entries.length === 0) return []
    return backend.rows<SavedEntity>(account, 'content_entities', {
        id: `in.(${entries.map((entry) => entry.content_id).join(',')})`,
    })
}

async function waitForEntities(
    backend: BackendProbe,
    account: TestAccount,
    count: number,
): Promise<SavedEntity[]> {
    await expect
        .poll(async () => (await savedEntities(backend, account)).length, {
            timeout: 90_000,
        })
        .toBe(count)
    return savedEntities(backend, account)
}

describe('upload a PDF from the dashboard', () => {
    test(
        'adds the paper, titles it from its first page, and keeps it after a reload',
        { timeout: 300_000 },
        async ({ app, browser, screen, accounts, backend }) => {
            const account = await accounts.create()
            await signIn(app, browser, account)
            const addContent = new AddContentPageObject(app, screen)
            await addContent.goto()
            await expect(addContent.emptyLibraryMessage).toBeVisible()

            await addContent.uploadFiles([realFile(PAPER)])

            const [pdf] = await waitForEntities(backend, account, 1)
            expect(pdf!.type).toBe('pdf')
            expect(pdf!.external_id).toBe(PAPER_SHA256)
            expect(pdf!.metadata.page_count).toBe(PAPER_PAGES)
            // Page extraction reads the title from the first page.
            await expect(addContent.cardTitles(PAPER_TITLE)).toHaveCount(1, {
                timeout: 240_000,
            })
            await expect
                .poll(
                    async () =>
                        (await savedEntities(backend, account))[0]
                            ?.lifecycle_status,
                    { timeout: 120_000 },
                )
                .toBe('indexing-done')
            await browser.reload()
            await expect(addContent.cardTitles(PAPER_TITLE)).toHaveCount(1)
            expect(storedPdfDigest(pdf!.id)).toBe(PAPER_SHA256)
        },
    )

    test(
        'uploading the same PDF again keeps a single card',
        { timeout: 300_000 },
        async ({ app, browser, screen, accounts, backend }) => {
            const account = await accounts.create()
            await signIn(app, browser, account)
            const addContent = new AddContentPageObject(app, screen)
            await addContent.goto()
            await addContent.uploadFiles([realFile(PAPER)])
            await waitForEntities(backend, account, 1)
            await expect(addContent.cardTitles(PAPER_TITLE)).toHaveCount(1, {
                timeout: 240_000,
            })

            await addContent.uploadFiles([realFile(PAPER)])

            await expect(addContent.filesDialog).toBeHidden()
            await expect(addContent.cardTitles(PAPER_TITLE)).toHaveCount(1)
            expect(await savedEntities(backend, account)).toHaveLength(1)
            await browser.reload()
            await expect(addContent.cardTitles(PAPER_TITLE)).toHaveCount(1)
        },
    )

    test('refuses a file named .pdf whose bytes are not a PDF', async ({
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

        const before = userUploadFiles(account)
        await addContent.uploadFiles([realFile(JPEG_NAMED_PDF)])

        // The card names the file and shows the failure.
        await expect(addContent.cardTitles(JPEG_NAMED_PDF)).toHaveCount(1)
        await expect(addContent.indexingFailedLabel).toBeVisible()
        expect(await savedEntities(backend, account)).toHaveLength(0)
        expect(userUploadFiles(account)).toEqual(before)
    })
})

describe('upload an image from the dashboard', () => {
    test(
        'adds the photo and keeps it after a reload',
        { timeout: 180_000 },
        async ({ app, browser, screen, accounts, backend }) => {
            const account = await accounts.create()
            await signIn(app, browser, account)
            const addContent = new AddContentPageObject(app, screen)
            await addContent.goto()
            await expect(addContent.emptyLibraryMessage).toBeVisible()

            await addContent.uploadFiles([realFile(EARTH_PHOTO)])

            const [image] = await waitForEntities(backend, account, 1)
            expect(image!.type).toBe('image')
            expect(image!.metadata.source_title).toBe(EARTH_PHOTO)
            await expect(addContent.cardImage(EARTH_PHOTO)).toBeVisible()
            await expect(addContent.emptyLibraryMessage).toBeHidden()
            await browser.reload()
            await expect(addContent.cardImage(EARTH_PHOTO)).toBeVisible()
            expect(await savedEntities(backend, account)).toHaveLength(1)
            expect(storedImageIsWebp(account, image!.id)).toBe(true)
            // The photo is described and indexed in the background.
            await expect
                .poll(
                    async () =>
                        (await savedEntities(backend, account))[0]
                            ?.lifecycle_status,
                    { timeout: 150_000 },
                )
                .toBe('indexing-done')
        },
    )

    test(
        'adds a photo and a PDF chosen together',
        { timeout: 300_000 },
        async ({ app, browser, screen, accounts, backend }) => {
            const account = await accounts.create()
            await signIn(app, browser, account)
            const addContent = new AddContentPageObject(app, screen)
            await addContent.goto()

            await addContent.uploadFiles([
                realFile(EARTH_PHOTO),
                realFile(PAPER),
            ])

            const entities = await waitForEntities(backend, account, 2)
            expect(entities.map((entity) => entity.type).sort()).toEqual([
                'image',
                'pdf',
            ])
            await expect(addContent.cardImage(EARTH_PHOTO)).toBeVisible()
            await expect(addContent.cardTitles(PAPER_TITLE)).toHaveCount(1, {
                timeout: 240_000,
            })
            await browser.reload()
            await expect(addContent.cardImage(EARTH_PHOTO)).toBeVisible()
            await expect(addContent.cardTitles(PAPER_TITLE)).toHaveCount(1)
        },
    )

    test('refuses a file type it cannot import', async ({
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

        const before = userUploadFiles(account)
        await addContent.uploadFiles([realFile(MARKDOWN_FILE)])

        await expect(
            addContent.text('Drop a PDF, PNG, JPEG, GIF, WebP, or SVG file.'),
        ).toBeVisible()
        expect(await savedEntities(backend, account)).toHaveLength(0)
        expect(userUploadFiles(account)).toEqual(before)
        await expect(addContent.emptyLibraryMessage).toBeVisible()
    })

    test(
        'refuses a photo after credits run out above the free storage limit',
        { timeout: 180_000 },
        async ({ app, browser, screen, accounts, backend }) => {
            const account = await accounts.create()
            await exhaustFreeStorage(account, PAPER)
            await signIn(app, browser, account)
            const addContent = new AddContentPageObject(app, screen)
            await addContent.goto()
            await expect(addContent.emptyLibraryMessage).toBeVisible()
            const before = userUploadFiles(account)
            expect(before.length).toBeGreaterThan(0)

            const upload = browser.waitForResponse(
                /\/api\/v1\/storage\/object\/upload\/sign\/images\/images\/[^?]+\?token=/,
            )
            await addContent.uploadFiles([realFile(EARTH_PHOTO)])
            expect((await upload).status).toBe(413)
            await expect(
                addContent.uploadError(
                    'Failed to import dropped file: This upload would exceed your storage limit. Free up space before uploading.',
                ),
            ).toBeVisible()

            expect(await savedEntities(backend, account)).toHaveLength(0)
            expect(userUploadFiles(account)).toEqual(before)
            await browser.reload()
            await expect(addContent.emptyLibraryMessage).toBeVisible()
            expect(userUploadFiles(account)).toEqual(before)
        },
    )
})
