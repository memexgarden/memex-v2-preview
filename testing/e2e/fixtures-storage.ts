/**
 * Upload fixtures: real upload files and read-only probes of the local
 * storage bucket of an isolated namespace.
 */
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
    credentials,
    requireOk,
    serviceHeaders,
    type TestAccount,
} from './fixtures-backend.ts'

/**
 * Absolute path of a real upload file downloaded from its public source into
 * `.cache/e2e-round/files/` (provenance in that folder's README.md). Throws
 * when the file is missing, so a missing source fails as a fixture failure.
 */
export function realFile(name: string): string {
    const file = new URL(
        `../../.cache/e2e-round/files/${name}`,
        import.meta.url,
    ).pathname
    // oxlint-disable-next-line no-unused-expressions
    readFileSync(file, { flag: 'r' }).length
    return file
}

// The isolated launcher's local S3 backend stores keys as ordinary files.
// Check the bucket independently of the library rows and quota accounting.
function uploadBucket(): string {
    const { backend } = credentials()
    if (!backend.namespace)
        throw new Error('Upload probes need an isolated namespace')
    const root = join(
        dirname(backend.envFile),
        'data',
        'object-storage',
        'memex',
    )
    if (!statSync(root).isDirectory())
        throw new Error('Missing local storage bucket')
    return root
}

export function userUploadFiles(account: TestAccount) {
    const root = uploadBucket()
    return [`images/images/${account.id}`, `pdf-assets/pending/${account.id}`]
        .flatMap((prefix) => {
            const dir = join(root, prefix)
            if (!existsSync(dir)) return []
            return readdirSync(dir, { recursive: true, encoding: 'utf8' })
                .filter((name) => statSync(join(dir, name)).isFile())
                .map((name) => ({
                    key: join(prefix, name),
                    sha256: createHash('sha256')
                        .update(readFileSync(join(dir, name)))
                        .digest('hex'),
                }))
        })
        .sort((a, b) => a.key.localeCompare(b.key))
}

export function storedImageIsWebp(
    account: TestAccount,
    contentId: string,
): boolean {
    const bytes = readFileSync(
        join(uploadBucket(), 'images', 'images', account.id, contentId),
    )
    return (
        bytes.toString('ascii', 0, 4) === 'RIFF' &&
        bytes.toString('ascii', 8, 12) === 'WEBP'
    )
}

export function storedPdfDigest(contentId: string): string {
    const bytes = readFileSync(
        join(uploadBucket(), 'pdf-assets', contentId, `${contentId}.pdf`),
    )
    return createHash('sha256').update(bytes).digest('hex')
}

// Model a downgrade with real pending PDFs already in storage. The UI action
// under test uses a different file, a photo, and the fresh account has no cards.
export async function exhaustFreeStorage(
    account: TestAccount,
    paper: string,
): Promise<void> {
    uploadBucket()
    const bytes = readFileSync(realFile(paper))
    if (!bytes.length) throw new Error('The reference PDF is empty')
    for (let used = 0; used < 100_000_000; used += bytes.length) {
        await requireOk(
            `/api/v1/storage/object/pdf-assets/pending/${account.id}/${randomUUID()}/${encodeURIComponent(paper)}`,
            {
                method: 'PUT',
                headers: {
                    ...serviceHeaders(),
                    'content-type': 'application/pdf',
                },
                body: bytes,
                operation: 'Create pre-existing PDF for storage downgrade',
            },
        )
    }
    await requireOk('/api/v1/rest/rpc/memex_patch_user_entitlements', {
        method: 'POST',
        headers: serviceHeaders(),
        body: JSON.stringify({
            p_user_id: account.id,
            p_set_usage_balance_payg_micros: 0,
            p_set_usage_balance_subscription_micros: 0,
        }),
        operation: 'Exhaust trial credits',
    })
}
