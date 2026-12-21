import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, it, onTestFinished } from 'vitest'
import type { PrepareImageUploadOutput } from '@app/common/features/images/functions/types'
import type { PreparePdfSourceUploadOutput } from '@app/common/features/page-interactions/cloud-functions/types'
import { ObjectStorageService } from '@app/common/features/object-storage/service'
import { createTestBackend } from '../core/tests/api'
import { requestJson } from '../core/tests'

// Shared with the dashboard upload scenarios. Source URLs and checksums are
// recorded in .cache/e2e-round/files/README.md (Wikimedia Commons and arXiv).
function realFile(name: string) {
    return readFileSync(
        new URL('../../../../.cache/e2e-round/files/' + name, import.meta.url),
    )
}

const jpeg = realFile('earth-apollo17-500px.jpg')
const gif = realFile('map-of-nasa-railroad.gif')
const svg = realFile('kristall-diagram.svg')
const paperName = 'attention-is-all-you-need-1706.03762v7.pdf'
const paper = realFile(paperName)
const freeLimit = 100_000_000
const creditLimit = 5_000_000_000
const invalid = { status: 400, code: 'InvalidRequest' }
const exceeded = { status: 413, code: 'StorageQuotaExceeded' }

type Target = { bucket: string; path: string }
type SignedTarget = Target & { url: string }

async function signedPut(target: SignedTarget, bytes: Buffer, type: string) {
    const body = new FormData()
    body.append('cacheControl', '3600')
    body.append('', new Blob([new Uint8Array(bytes)], { type }))
    const result = await requestJson<{ code?: string }>(target.url, {
        method: 'PUT',
        headers: { 'x-upsert': 'true' },
        body,
    })
    return { status: result.status, code: result.body.code }
}

async function setup() {
    const backend = await createTestBackend()
    const storage = new ObjectStorageService({
        publicOrigin: backend.stack.baseUrl,
        serviceKey: backend.stack.serviceRoleKey,
        fetch,
    })
    const targets: Target[] = []
    onTestFinished(async () => {
        try {
            for (const { bucket, path } of targets) {
                const { error } = await storage.remove({
                    bucket,
                    paths: [path],
                })
                if (error) throw error
            }
        } finally {
            await backend.close()
        }
    })
    const user = await backend.createUser()
    function image() {
        const target = {
            bucket: 'images',
            path: `images/${user.id}/${randomUUID()}`,
        }
        targets.push(target)
        return target
    }

    async function prepare(kind: 'image' | 'pdf'): Promise<SignedTarget> {
        const response = await backend.callFunction<
            PrepareImageUploadOutput | PreparePdfSourceUploadOutput
        >(
            kind === 'image'
                ? 'prepare-image-upload'
                : 'prepare-pdf-source-upload',
            {
                as: user,
                body:
                    kind === 'image'
                        ? {
                              contentEntityId: randomUUID(),
                              mimeType: 'image/jpeg',
                          }
                        : { sourceFileName: paperName },
            },
        )
        expect(response.status).toBe(200)
        const { bucket, storagePath, signedUploadUrl } = response.body
        expect(new URL(signedUploadUrl).origin).toBe(backend.stack.baseUrl)
        const target = { bucket, path: storagePath }
        targets.push(target)
        return { ...target, url: signedUploadUrl }
    }

    async function directPut(
        { bucket, path }: Target,
        body: Buffer,
        contentType: string,
    ) {
        const { error } = await storage.upload({
            bucket,
            path,
            body,
            contentType,
            upsert: true,
        })
        return error
    }

    async function check({ bucket, path }: Target, expected: Buffer | null) {
        const { data, error } = await storage.download({ bucket, path })
        if (expected) {
            if (error) throw error
            const sha = (bytes: Uint8Array) =>
                createHash('sha256').update(bytes).digest('hex')
            expect(sha(new Uint8Array(await data.arrayBuffer()))).toBe(
                sha(expected),
            )
        } else {
            expect(error).toMatchObject({ status: 404, code: 'NoSuchKey' })
        }
        const { rows } = await backend.db.query(
            `select bytes::text, reservation_id from memex.upload_quota_files
             where user_id = $1 and object_key = $2`,
            [user.id, `${bucket}/${path}`],
        )
        expect(rows).toEqual(
            expected
                ? [{ bytes: String(expected.length), reservation_id: null }]
                : [],
        )
    }

    async function setCredits(micros: number) {
        const { error } = await backend.serviceClient.rpc(
            'memex_patch_user_entitlements',
            {
                p_user_id: user.id,
                p_set_usage_balance_payg_micros: micros,
                p_set_usage_balance_subscription_micros: 0,
            },
        )
        expect(error).toBeNull()
    }

    // The first upload initializes inventory. Reserve capacity with the same
    // RPC as the gateway to reach the exact boundary without sending 5 GB.
    // Account deletion discards this outstanding reservation.
    async function leaveSpace(limit: number, remaining: number) {
        const first = image()
        expect(await directPut(first, gif, 'image/gif')).toBeNull()
        await check(first, gif)
        const {
            rows: [usage],
        } = await backend.db.query<{ bytes: string }>(
            'select sum(bytes)::text as bytes from memex.upload_quota_files where user_id = $1',
            [user.id],
        )
        const result = await backend.serviceClient.rpc('memex_storage_quota', {
            p_request: {
                action: 'reserve',
                operation: 'put',
                reservationId: randomUUID(),
                key: `images/images/${user.id}/${randomUUID()}`,
                userId: user.id,
                size: limit - Number(usage.bytes) - remaining,
            },
        })
        expect(result.error).toBeNull()
        expect(result.data).toEqual({ status: 'reserved' })
    }

    return {
        storage,
        ownerUserId: user.id,
        targets,
        image,
        prepare,
        directPut,
        check,
        setCredits,
        leaveSpace,
    }
}

describe('Upload API', () => {
    it('rejects mislabeled, incomplete and SVG images through direct and signed uploads', async () => {
        const { prepare, directPut, check } = await setup()
        const target = await prepare('image')
        for (const [file, type] of [
            [jpeg, 'image/png'],
            [jpeg.subarray(0, jpeg.length / 2), 'image/jpeg'],
            [svg, 'image/svg+xml'],
        ] as const) {
            expect(await directPut(target, file, type)).toMatchObject(invalid)
            expect(await signedPut(target, file, type)).toEqual(invalid)
            await check(target, null)
        }
        expect((await signedPut(target, jpeg, 'image/jpeg')).status).toBe(200)
        expect(await directPut(target, svg, 'image/png')).toMatchObject(invalid)
        await check(target, jpeg)
    })

    it('rejects non-PDF content and incomplete PDFs on direct and signed writes', async () => {
        const { prepare, directPut, check } = await setup()
        const pending = await prepare('pdf')
        for (const file of [jpeg, paper.subarray(0, paper.length / 2)]) {
            expect(
                await directPut(pending, file, 'application/pdf'),
            ).toMatchObject(invalid)
            expect(await signedPut(pending, file, 'application/pdf')).toEqual(
                invalid,
            )
            await check(pending, null)
        }
    })

    it.each(['move', 'upload'])(
        'charges a pending PDF only once during canonical %s at capacity',
        async (method) => {
            const {
                storage,
                ownerUserId,
                targets,
                prepare,
                directPut,
                check,
                setCredits,
                leaveSpace,
            } = await setup()
            await setCredits(0)
            await leaveSpace(freeLimit, paper.length)
            const pending = await prepare('pdf')
            expect(
                (await signedPut(pending, paper, 'application/pdf')).status,
            ).toBe(200)
            await check(pending, paper)
            const id = randomUUID()
            const canonical = {
                bucket: pending.bucket,
                path: `${id}/${id}.pdf`,
            }
            targets.push(canonical)
            const moved =
                method === 'move'
                    ? await storage.move({
                          bucket: pending.bucket,
                          fromPath: pending.path,
                          toPath: canonical.path,
                      })
                    : await storage.upload({
                          ...canonical,
                          body: paper,
                          contentType: 'application/pdf',
                          upsert: true,
                          ownerUserId,
                          pendingSourcePath: pending.path,
                      })
            expect(moved.error).toBeNull()
            await check(pending, null)
            await check(canonical, paper)
            expect(
                await directPut(pending, paper, 'application/pdf'),
            ).toMatchObject(exceeded)
            await check(pending, null)
        },
    )

    for (const [limit, credits] of [
        [freeLimit, 0],
        [creditLimit, 1_000_000],
    ] as const) {
        it(`refuses both routes one byte beyond ${limit} bytes`, async () => {
            const { prepare, directPut, check, setCredits, leaveSpace } =
                await setup()
            await setCredits(credits)
            await leaveSpace(limit, jpeg.length - 1)
            const target = await prepare('image')
            expect(await directPut(target, jpeg, 'image/jpeg')).toMatchObject(
                exceeded,
            )
            expect(await signedPut(target, jpeg, 'image/jpeg')).toEqual(
                exceeded,
            )
            await check(target, null)
        })

        it(`allows one concurrent upload at ${limit} bytes and reclaims deleted space`, async () => {
            const {
                storage,
                prepare,
                image,
                directPut,
                check,
                setCredits,
                leaveSpace,
            } = await setup()
            await setCredits(credits)
            await leaveSpace(limit, jpeg.length)
            const direct = image()
            const signed = await prepare('image')
            const [directError, result] = await Promise.all([
                directPut(direct, jpeg, 'image/jpeg'),
                signedPut(signed, jpeg, 'image/jpeg'),
            ])
            if (directError) {
                expect(directError).toMatchObject(exceeded)
                expect(result.status).toBe(200)
            } else {
                expect(result).toEqual(exceeded)
            }
            const [winner, loser] = directError
                ? [signed, direct]
                : [direct, signed]
            await check(winner, jpeg)
            await check(loser, null)
            expect(await directPut(winner, jpeg, 'image/jpeg')).toBeNull()
            expect(
                (
                    await storage.remove({
                        bucket: winner.bucket,
                        paths: [winner.path],
                    })
                ).error,
            ).toBeNull()
            await check(winner, null)
            expect(await directPut(loser, jpeg, 'image/jpeg')).toBeNull()
            await check(loser, jpeg)
        })
    }

    it('uses the current balance on signed writes while permitting shrinkage after credits run out', async () => {
        const { prepare, directPut, check, setCredits, leaveSpace } =
            await setup()
        await setCredits(1_000_000)
        await leaveSpace(creditLimit, jpeg.length)
        const target = await prepare('image')
        await setCredits(0)
        expect(await signedPut(target, jpeg, 'image/jpeg')).toEqual(exceeded)
        await check(target, null)
        await setCredits(1_000_000)
        expect((await signedPut(target, jpeg, 'image/jpeg')).status).toBe(200)
        await setCredits(0)
        await check(target, jpeg)
        expect(await directPut(target, gif, 'image/gif')).toBeNull()
        expect(await directPut(target, jpeg, 'image/jpeg')).toMatchObject(
            exceeded,
        )
        await check(target, gif)
    })
})
