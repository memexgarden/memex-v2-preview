import {
    LANDING_DEMO_ACCOUNT_EMAIL,
    LOCAL_LANDING_DEMO_OWNER_USER_ID,
    PRODUCTION_LANDING_DEMO_OWNER_USER_ID,
} from '@app/common/features/demo-mode/types'
import { KINDLE_IMPORT_FEATURE_FLAG_ID } from '@app/common/features/feature-flags'
import type { GetSaveContentBulkImportProgressOutput } from '@app/common/features/page-interactions/cloud-functions/types'
import { mapSharedContentIdDeterministicSync } from '@app/common/features/page-interactions/id-policy'
import type { YoutubeContentEntity } from '@app/common/features/page-interactions/types'
import { SETTINGS_CONFIG, type UserDoc } from '@app/common/features/users/types'
import { mapDeterministicContentUuid } from '@app/common/utils/deterministic-content-uuid'
import type { GlobalUICachedBulkImportProgressState } from '@/features/global-ui-state/storage/types'
import type { KindleImportBackgroundState } from '@/features/kindle-import/background/types'
import youtubeVideoFixture from '@/features/testing/fixtures/content-types/youtube-video.json'
import steveJobsVideoFixture from '@/features/testing/fixtures/content-types/youtube-video-steve-jobs-boCM-3W6-Sk.json'

export type Deferred<T> = ReturnType<typeof Promise.withResolvers<T>>

type YoutubeFixture = {
    url: string
    videoId: string
    videoInfo: {
        title: string
        description: string
        channel_id: string
        channel_title: string
    }
}

export function createQueue<T>() {
    const items: T[] = []
    let cursor = 0
    let waiter: ((item: T) => void) | undefined
    return {
        items,
        push(item: T) {
            items.push(item)
            if (!waiter) return
            const wake = waiter
            waiter = undefined
            cursor += 1
            wake(item)
        },
        next(): Promise<T> {
            if (cursor < items.length) {
                const existing = items[cursor]
                cursor += 1
                return Promise.resolve(existing)
            }
            const { promise, resolve } = Promise.withResolvers<T>()
            waiter = resolve
            return promise
        },
    }
}

export function createDeferredRpc<TArg, TResult>(autoResolve?: () => TResult) {
    const queue = createQueue<{ arg: TArg } & Deferred<TResult>>()
    const call = (arg: TArg): Promise<TResult> => {
        const deferred = Promise.withResolvers<TResult>()
        queue.push({ arg, ...deferred })
        if (autoResolve) deferred.resolve(autoResolve())
        return deferred.promise
    }
    return { call, queue }
}

export function waitForState<TState>(
    logic: { state: TState; subscribe: (listener: () => void) => () => void },
    predicate: (state: TState) => boolean,
): Promise<void> {
    if (predicate(logic.state)) return Promise.resolve()
    const { promise, resolve } = Promise.withResolvers<void>()
    const unsubscribe = logic.subscribe(() => {
        if (predicate(logic.state)) {
            unsubscribe()
            resolve()
        }
    })
    return promise
}

export async function settleDeferred<T>(
    deferred: Deferred<T>,
    outcome: 'resolve' | 'reject',
    value: T,
    errorMessage: string,
): Promise<void> {
    if (outcome === 'resolve') deferred.resolve(value)
    else deferred.reject(new Error(errorMessage))
    await Promise.allSettled([deferred.promise])
    await Promise.resolve()
}

function kindleBetaUser(id: string): UserDoc {
    const settings = structuredClone(SETTINGS_CONFIG)
    settings.featureFlags.config[KINDLE_IMPORT_FEATURE_FLAG_ID] = true
    Reflect.deleteProperty(settings, 'kindleImport')
    return {
        id,
        created_at: 0,
        updated_at: 0,
        email: LANDING_DEMO_ACCOUNT_EMAIL,
        name: 'Memex Landing Demo',
        picture: null,
        featurebaseJwtToken: '',
        betaChannel: true,
        settings,
    }
}

function youtubeImportFixture(fixture: YoutubeFixture) {
    const contentId = mapSharedContentIdDeterministicSync({
        type: 'youtube',
        externalId: fixture.videoId,
    })
    const requestId = mapDeterministicContentUuid(
        `save-content-bulk-import:${contentId}`,
    )
    const entity: YoutubeContentEntity = {
        id: contentId,
        type: 'youtube',
        external_id: fixture.videoId,
        url: fixture.url,
        title: fixture.videoInfo.title,
        description: fixture.videoInfo.description,
        channel_id: fixture.videoInfo.channel_id,
        channel_title: fixture.videoInfo.channel_title,
        published_at: 0,
        created_at: 0,
        updated_at: 0,
    }
    return { contentId, requestId, entity, url: fixture.url }
}

const makeKindleStatus = (
    status: 'running' | 'success',
    marketplaceDomain: string,
    syncsPerDay: number,
    lastSyncAt: string,
): KindleImportBackgroundState => ({
    isSyncing: status === 'running',
    needsReauth: false,
    lastError: null,
    settings: {
        ...SETTINGS_CONFIG.kindleImport.config,
        enabled: true,
        syncsPerDay,
        marketplaceDomain,
        status,
        lastSyncAt,
        errorMessage: null,
    },
})

export const localUser = kindleBetaUser(LOCAL_LANDING_DEMO_OWNER_USER_ID)
export const prodUser = kindleBetaUser(PRODUCTION_LANDING_DEMO_OWNER_USER_ID)
export const videoA = youtubeImportFixture(youtubeVideoFixture)
export const videoB = youtubeImportFixture(steveJobsVideoFixture)
export const kindleRunning = makeKindleStatus(
    'running',
    'amazon.com',
    6,
    '2026-04-10T09:30:00.000Z',
)
export const kindleSuccess = makeKindleStatus(
    'success',
    'amazon.co.uk',
    8,
    '2026-04-10T10:15:00.000Z',
)

export const cachedBulkProgress: GlobalUICachedBulkImportProgressState = {
    version: 1,
    jobs: [
        {
            id: 'add-content:1775815200000:1',
            trigger: 'add-content',
            items: [
                {
                    processingRequestId: videoA.requestId,
                    url: videoA.url,
                    status: 'queued',
                },
                {
                    processingRequestId: videoB.requestId,
                    url: videoB.url,
                    status: 'running',
                },
            ],
            tagIds: [],
            isExpanded: false,
            createdAt: 1775815200000,
        },
    ],
}

export const makeBulkProgress = (
    secondStatus: 'running' | 'succeeded',
): GetSaveContentBulkImportProgressOutput => ({
    items: [
        {
            processingRequestId: videoA.requestId,
            url: videoA.url,
            status: 'succeeded',
            contentEntityId: videoA.contentId,
        },
        {
            processingRequestId: videoB.requestId,
            url: videoB.url,
            status: secondStatus,
            ...(secondStatus === 'succeeded'
                ? { contentEntityId: videoB.contentId }
                : {}),
        },
    ],
})
