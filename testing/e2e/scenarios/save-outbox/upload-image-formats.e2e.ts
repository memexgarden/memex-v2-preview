import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import {
    realFile,
    signIn,
    storedImageIsWebp,
    test,
    type BackendProbe,
    type TestAccount,
} from '../../fixtures.ts'
import { AddContentPageObject } from '../../page-objects/add-content-page-object.ts'

// Real public-domain files from Wikimedia Commons, with source and SHA-256 in
// .cache/e2e-round/files/README.md. The JPEG case is in upload-files.e2e.ts.
const IMAGES = [
    { file: 'sun-in-x-ray.png', mime: 'image/png' },
    { file: 'bole-srb.webp', mime: 'image/webp' },
    { file: 'map-of-nasa-railroad.gif', mime: 'image/gif' },
    { file: 'kristall-diagram.svg', mime: 'image/svg+xml' },
] as const

interface SavedEntity {
    id: string
    type: string
    metadata: { source_title?: string; mime_type?: string }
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

describe('upload an image of each web format from the dashboard', () => {
    for (const image of IMAGES) {
        test(
            `adds a ${image.mime} file and keeps it after a reload`,
            { timeout: 180_000 },
            async ({ app, browser, screen, accounts, backend }) => {
                const account = await accounts.create()
                await signIn(app, browser, account)
                const addContent = new AddContentPageObject(app, screen)
                await addContent.goto()
                await expect(addContent.emptyLibraryMessage).toBeVisible()

                await addContent.uploadFiles([realFile(image.file)])

                await expect
                    .poll(
                        async () =>
                            (await savedEntities(backend, account)).length,
                        {
                            timeout: 90_000,
                        },
                    )
                    .toBe(1)
                const [saved] = await savedEntities(backend, account)
                expect(saved!.type).toBe('image')
                expect(saved!.metadata.source_title).toBe(image.file)
                await expect(addContent.cardImage(image.file)).toBeVisible()
                await browser.reload()
                await expect(addContent.cardImage(image.file)).toBeVisible()
                expect(await savedEntities(backend, account)).toHaveLength(1)
                // The dashboard rasterizes inputs, including SVG, before upload.
                expect(storedImageIsWebp(account, saved!.id)).toBe(true)
            },
        )
    }
})
