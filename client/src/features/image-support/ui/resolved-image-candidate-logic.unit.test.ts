import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { EventEmitter } from '@app/common/features/core/events/event-emitter'
import { InitializationCancelledError } from '@app/common/features/core/logic/logic'
import { base64ToDataUrl } from '@app/common/utils/blob-utils'
import youtubeVideoFixture from '@/features/testing/fixtures/content-types/youtube-video.json'
import type {
    FetchImageParams,
    FetchImageResult,
    ImageSupportBackgroundRemoteInterface,
    ImageSupportEvent,
} from '../background/types'
import {
    ResolvedImageCandidateLogic,
    type ResolvedImageCandidateChange,
    type ResolvedImageCandidateLogicDependencies,
    type ResolvedImageCandidateStatus,
} from './resolved-image-candidate-logic'

type FixtureImageAsset = {
    url: string
    contentType: string
    bytesBase64: string
}
type PendingFetch = ReturnType<
    typeof Promise.withResolvers<FetchImageResult>
> & {
    params: FetchImageParams
}

const RETRY_BACKOFF_MS = 60_000
const thumbnailAsset: FixtureImageAsset = youtubeVideoFixture.assets.thumbnail
const avatarAsset: FixtureImageAsset = youtubeVideoFixture.assets.channelAvatar
const thumbnailDataUrl = base64ToDataUrl(
    thumbnailAsset.bytesBase64,
    thumbnailAsset.contentType,
)
const avatarDataUrl = base64ToDataUrl(
    avatarAsset.bytesBase64,
    avatarAsset.contentType,
)
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))
const state = (status: ResolvedImageCandidateStatus, resolvedSrc?: string) => ({
    resolvedSrc,
    status,
})
const change = (
    source: string,
    status: ResolvedImageCandidateStatus,
    resolvedSrc?: string,
): ResolvedImageCandidateChange => ({ source, resolvedSrc, status })

function trackFetchResult(asset: FixtureImageAsset) {
    let byteReads = 0
    const result: FetchImageResult = {
        get bytesBase64() {
            byteReads += 1
            return asset.bytesBase64
        },
        mimeType: asset.contentType,
    }
    return { result, getByteReads: () => byteReads }
}

function createImageSupport(
    fetchImpl?: (params: FetchImageParams) => Promise<FetchImageResult>,
) {
    const calls: FetchImageParams[] = []
    const fetches: PendingFetch[] = []
    let waiter: ReturnType<typeof Promise.withResolvers<void>> | null = null
    const imageSupport: ImageSupportBackgroundRemoteInterface = {
        events: new EventEmitter<ImageSupportEvent>(),
        uploadImage: (): Promise<never> =>
            Promise.reject(
                new Error('uploadImage is not used in preview tests'),
            ),
        invalidateImage: vi.fn(async () => undefined),
        fetchImage: vi.fn((params: FetchImageParams) => {
            calls.push(params)
            if (fetchImpl) return fetchImpl(params)
            const pending: PendingFetch = {
                params,
                ...Promise.withResolvers<FetchImageResult>(),
            }
            fetches.push(pending)
            waiter?.resolve()
            waiter = null
            return pending.promise
        }),
    }
    const waitForFetch = async (index: number): Promise<PendingFetch> => {
        while (!fetches[index]) {
            waiter = Promise.withResolvers<void>()
            await waiter.promise
        }
        return fetches[index]
    }
    return { imageSupport, calls, fetches, waitForFetch }
}

function createCandidate(
    inputs: Omit<ResolvedImageCandidateLogicDependencies, 'onChange'>,
) {
    const changes: ResolvedImageCandidateChange[] = []
    const onChange = (entry: ResolvedImageCandidateChange) =>
        changes.push(entry)
    const baseInputs: ResolvedImageCandidateLogicDependencies = {
        ...inputs,
        onChange,
    }
    const logic = new ResolvedImageCandidateLogic({
        storage: {},
        services: {},
        api: {},
        initialInputs: baseInputs,
    })
    onTestFinished(() => logic.cleanup())
    return {
        logic,
        changes,
        update: (
            next: Partial<
                Omit<ResolvedImageCandidateLogicDependencies, 'onChange'>
            >,
        ) => logic.receiveInputs({ ...baseInputs, ...next, onChange }),
    }
}

function setupCandidate(
    inputs: Omit<
        ResolvedImageCandidateLogicDependencies,
        'onChange' | 'imageSupport'
    >,
) {
    const support = createImageSupport()
    return {
        ...support,
        ...createCandidate({ ...inputs, imageSupport: support.imageSupport }),
    }
}

async function cancelInit(
    logic: ResolvedImageCandidateLogic,
    initP: Promise<void>,
) {
    const cancelled = expect(initP).rejects.toBeInstanceOf(
        InitializationCancelledError,
    )
    await logic.cleanup()
    await cancelled
}

async function settleFetch(
    pending: PendingFetch,
    outcome: 'resolve' | 'reject',
    result: FetchImageResult,
    errorMessage = 'Stale image fetch failed',
) {
    if (outcome === 'resolve') pending.resolve(result)
    else pending.reject(new Error(errorMessage))
    await Promise.allSettled([pending.promise])
    await flush()
}

describe('ResolvedImageCandidateLogic', () => {
    it('interrupts only the closing consumer while another consumer still receives the shared fetch', async () => {
        const shared = Promise.withResolvers<FetchImageResult>()
        const { imageSupport, calls } = createImageSupport(() => shared.promise)
        const tracked = trackFetchResult(thumbnailAsset)
        const retryUnavailable = {
            maxAttempts: 3,
            intervalMs: RETRY_BACKOFF_MS,
        }

        const consumerA = createCandidate({
            src: thumbnailAsset.url,
            imageSupport,
            retryUnavailable,
        })
        const consumerB = createCandidate({
            src: thumbnailAsset.url,
            imageSupport,
            retryUnavailable,
        })
        const initA = consumerA.logic.initialize()
        const initB = consumerB.logic.initialize()
        await flush()

        expect(calls).toEqual([
            { url: thumbnailAsset.url, bypassRecentFailure: true },
            { url: thumbnailAsset.url, bypassRecentFailure: true },
        ])
        expect(calls[0]).not.toHaveProperty('signal')
        expect(calls[1]).not.toHaveProperty('signal')

        await cancelInit(consumerA.logic, initA)
        shared.resolve(tracked.result)
        await expect(initB).resolves.toBeUndefined()
        await flush()

        expect(consumerB.logic.state).toEqual(state('ready', thumbnailDataUrl))
        expect(consumerB.changes).toEqual([
            change(thumbnailAsset.url, 'loading'),
            change(thumbnailAsset.url, 'ready', thumbnailDataUrl),
        ])
        expect(consumerA.logic.state).toEqual(state('loading'))
        expect(consumerA.changes).toEqual([
            change(thumbnailAsset.url, 'loading'),
        ])
        expect(tracked.getByteReads()).toBe(1)
    })

    it.each(['resolve', 'reject'] as const)(
        'interrupts cleanup immediately, ignores a late %s, and works after restart',
        async (outcome) => {
            const stale = trackFetchResult(thumbnailAsset)
            const fresh = trackFetchResult(thumbnailAsset)
            const ctx = setupCandidate({
                src: thumbnailAsset.url,
                retryUnavailable: { maxAttempts: 3, intervalMs: 1 },
            })

            const initP = ctx.logic.initialize()
            const preCleanup = await ctx.waitForFetch(0)
            expect(preCleanup.params).not.toHaveProperty('signal')
            await cancelInit(ctx.logic, initP)

            const restartP = ctx.logic.initialize()
            const restarted = await ctx.waitForFetch(1)
            await settleFetch(preCleanup, outcome, stale.result)
            expect(ctx.logic.state).toEqual(state('loading'))

            restarted.resolve(fresh.result)
            await expect(restartP).resolves.toBeUndefined()
            expect(stale.getByteReads()).toBe(0)
            expect(fresh.getByteReads()).toBe(1)
            expect(ctx.fetches).toHaveLength(2)
            expect(ctx.logic.state).toEqual(state('ready', thumbnailDataUrl))
            expect(ctx.changes).toEqual([
                change(thumbnailAsset.url, 'loading'),
                change(thumbnailAsset.url, 'loading'),
                change(thumbnailAsset.url, 'ready', thumbnailDataUrl),
            ])
        },
    )

    it.each([
        ['resolve', false],
        ['reject', false],
        ['resolve', true],
        ['reject', true],
    ] as const)(
        'interrupts a superseded preview waiter immediately and ignores a stale fetch (%s, activeFirst=%s)',
        async (outcome, activeFirst) => {
            const stale = trackFetchResult(thumbnailAsset)
            const active = trackFetchResult(avatarAsset)
            const ctx = setupCandidate({
                src: thumbnailAsset.url,
                retryUnavailable: { maxAttempts: 3, intervalMs: 1 },
            })
            const initP = ctx.logic.initialize()
            const staleFetch = await ctx.waitForFetch(0)
            ctx.update({ src: avatarAsset.url })
            await expect(initP).resolves.toBeUndefined()
            const activeFetch = await ctx.waitForFetch(1)
            expect(activeFetch.params).toEqual({
                url: avatarAsset.url,
                bypassRecentFailure: true,
            })
            expect(activeFetch.params).not.toHaveProperty('signal')

            if (activeFirst) {
                await settleFetch(activeFetch, 'resolve', active.result)
                await settleFetch(staleFetch, outcome, stale.result)
            } else {
                await settleFetch(staleFetch, outcome, stale.result)
                expect(ctx.logic.state).toEqual(state('loading'))
                await settleFetch(activeFetch, 'resolve', active.result)
            }
            expect(stale.getByteReads()).toBe(0)
            expect(active.getByteReads()).toBe(1)
            expect(ctx.fetches).toHaveLength(2)
            expect(ctx.logic.state).toEqual(state('ready', avatarDataUrl))
            expect(ctx.changes).toEqual([
                change(thumbnailAsset.url, 'loading'),
                change(avatarAsset.url, 'loading'),
                change(avatarAsset.url, 'ready', avatarDataUrl),
            ])
        },
    )

    it.each(['cleanup', 'disable'] as const)(
        'stops scheduled retries immediately on %s during retry backoff',
        async (trigger) => {
            const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout')
            const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout')
            onTestFinished(() => {
                setTimeoutSpy.mockRestore()
                clearTimeoutSpy.mockRestore()
            })

            const tracked = trackFetchResult(thumbnailAsset)
            const ctx = setupCandidate({
                src: thumbnailAsset.url,
                retryUnavailable: {
                    maxAttempts: 3,
                    intervalMs: RETRY_BACKOFF_MS,
                },
            })
            const initP = ctx.logic.initialize()
            await settleFetch(
                await ctx.waitForFetch(0),
                'reject',
                tracked.result,
                'Temporary image proxy failure',
            )
            const retryIndex = setTimeoutSpy.mock.calls.findIndex(
                ([, d]) => d === RETRY_BACKOFF_MS,
            )
            expect(retryIndex).toBeGreaterThanOrEqual(0)
            const retryHandle = setTimeoutSpy.mock.results[retryIndex]?.value

            if (trigger === 'cleanup') {
                await cancelInit(ctx.logic, initP)
                expect(ctx.logic.state).toEqual(state('loading'))
                expect(ctx.changes).toEqual([
                    change(thumbnailAsset.url, 'loading'),
                ])
            } else {
                ctx.update({ enabled: false })
                await expect(initP).resolves.toBeUndefined()
                expect(ctx.logic.state).toEqual(state('idle'))
                expect(ctx.changes).toEqual([
                    change(thumbnailAsset.url, 'loading'),
                    change(thumbnailAsset.url, 'idle'),
                ])
            }
            expect(clearTimeoutSpy).toHaveBeenCalledWith(retryHandle)
            expect(ctx.fetches).toHaveLength(1)
        },
    )

    it('preserves active results, retry policy, and unavailable error semantics', async () => {
        const trackedThumbnail = trackFetchResult(thumbnailAsset)
        const active = setupCandidate({
            src: thumbnailAsset.url,
            profile: 'thumbnail',
            maxAgeMs: 60_000,
        })
        const activeInit = active.logic.initialize()
        const activeFetch = await active.waitForFetch(0)
        expect(activeFetch.params).toEqual({
            url: thumbnailAsset.url,
            profile: 'thumbnail',
            maxAgeMs: 60_000,
        })
        expect(activeFetch.params).not.toHaveProperty('signal')
        activeFetch.resolve(trackedThumbnail.result)
        await expect(activeInit).resolves.toBeUndefined()
        expect(active.logic.state).toEqual(state('ready', thumbnailDataUrl))
        expect(trackedThumbnail.getByteReads()).toBe(1)

        const trackedAvatar = trackFetchResult(avatarAsset)
        const retrying = setupCandidate({
            src: avatarAsset.url,
            retryUnavailable: { maxAttempts: 2, intervalMs: 1 },
        })
        const retryInit = retrying.logic.initialize()
        const attempt1 = await retrying.waitForFetch(0)
        expect(attempt1.params).toEqual({
            url: avatarAsset.url,
            bypassRecentFailure: true,
        })
        attempt1.reject(new Error('Image fetch temporarily unavailable'))
        const attempt2 = await retrying.waitForFetch(1)
        expect(retrying.logic.state).toEqual(state('loading'))
        attempt2.resolve(trackedAvatar.result)
        await expect(retryInit).resolves.toBeUndefined()
        expect(retrying.logic.state).toEqual(state('ready', avatarDataUrl))
        expect(trackedAvatar.getByteReads()).toBe(1)

        for (const [retryUnavailable, attempts] of [
            [undefined, 1],
            [{ maxAttempts: 2, intervalMs: 1 }, 2],
        ] as const) {
            const failed = setupCandidate({
                src: thumbnailAsset.url,
                retryUnavailable,
            })
            const initP = failed.logic.initialize()
            for (let i = 0; i < attempts; i += 1) {
                const pending = await failed.waitForFetch(i)
                expect(pending.params).toEqual(
                    retryUnavailable
                        ? { url: thumbnailAsset.url, bypassRecentFailure: true }
                        : { url: thumbnailAsset.url },
                )
                pending.reject(new Error(`Attempt ${i + 1} failed`))
            }
            await expect(initP).resolves.toBeUndefined()
            expect(failed.fetches).toHaveLength(attempts)
            expect(failed.logic.state).toEqual(state('unavailable'))
            expect(failed.changes).toEqual([
                change(thumbnailAsset.url, 'loading'),
                change(thumbnailAsset.url, 'unavailable'),
            ])
        }
    })
})
