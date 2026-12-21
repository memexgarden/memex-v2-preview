// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import type { CommonDatabase } from '@app/common/storage/database-client-types'
import { LatestRequest } from '@app/common/features/cancellation/latest-request'
import { EventEmitter } from '@app/common/features/core/events/event-emitter'
import { MemoryLoggerService } from '@app/common/features/core/services/memory-logger-service'
import {
    LANDING_DEMO_ACCOUNT_EMAIL,
    LOCAL_LANDING_DEMO_OWNER_USER_ID,
} from '@app/common/features/demo-mode/types'
import type { MediaTranscription } from '@app/common/features/media-transcription/types'
import type { BackgroundModuleRemoteInterfaces } from '@/background-worker/types'
import type { ContentScriptRemoteInterface } from '@/content-script/types'
import { setupMockChrome } from '@/features/app-runtime/mock-chrome'
import { TestCloudFunctionsService } from '@/features/cloud-functions/services/test'
import type { ErrorHandlingBackgroundEvent } from '@/features/error-handling/background/types'
import { InMemoryErrorHandlingService } from '@/features/error-handling/services/in-memory'
import { ContentScriptGlobalUILogic } from '@/features/global-ui-state/ui/content-script-logic'
import type { OptionsScriptRemoteInterface } from '@/options-script/types'
import {
    createRpcClient,
    createRpcServer,
    isAbortError,
} from '@/features/web-extension-rpc'
import { DirectRpcTransport } from '@/features/web-extension-rpc/transports/direct'
import { setupBackgroundTestServices } from '@/services/background/tests'
import { setupContentScriptTestServices } from '@/services/content-script/tests'
import { createAppRuntimeConfig } from '@/services/shared/runtime-config'
import { setupStorage } from '@/storage'
import { createDatabaseService } from '@/storage/database-service'
import { createAppUICapabilities } from '@/ui-scripts/app-ui-capabilities'
import instagramTranscriptJson from '../../../../server/database/seed/object-storage/content-bodies/f7b5c5e9-9a24-576b-93b2-644bfb92af65/transcript/b28fd7bc460a05af2cb4aa7b4c4780dc0e04908e2336063439abb387c45d8bea.json'
import youtubeTranscriptJson from '../../../../server/database/seed/object-storage/content-bodies/05748175-a66b-5466-953d-69a9803c324f/transcript/da9f6b5454a8c616a34752d7f60090f3579dd0ca92005b72b469d41385ca2ddf.json'
import { MediaTranscriptionBackground } from './background/media-transcription-background'
import { TestAudioExtractionService } from './services/test-service'
import { VideoTranscriptSidebarLogic } from './ui/sidebar-view/video-transcript-sidebar-logic'

const API_URL = 'http://127.0.0.1:54321'

// Seeded fixtures from server/database/seed/landing-demo-diverse-library.sql
// and server/database/seed/object-storage/content-bodies/<id>/transcript/*.json.
function seededTranscript(
    id: string,
    url: string,
    hostId: string,
    platform: 'instagram' | 'youtube',
    title: string,
    duration: number,
    [video_width, video_height]: [number, number],
    transcript: MediaTranscription['transcript'],
    poster_url: string | null = null,
): MediaTranscription {
    return {
        id,
        created_at: 0,
        updated_at: 0,
        transcript,
        metadata: {
            current_src: url,
            original_src: url,
            all_sources: [url],
            poster_url,
            duration,
            video_width,
            video_height,
            dom_id: null,
            dom_class_name: null,
            data_attributes: {},
            page_url: url,
            page_title: title,
            host_content_id: hostId,
            host_content_type: 'page-url',
        },
        identifiers: [`url:${url}`, `${platform}:${hostId}`],
    }
}

const INSTAGRAM_REEL = seededTranscript(
    'f7b5c5e9-9a24-576b-93b2-644bfb92af65',
    'https://www.instagram.com/reel/C_3cMISKU_Q/?utm_source=ig_web_button_share_sheet',
    'C_3cMISKU_Q',
    'instagram',
    'Mixing onion and garlic will…',
    17.44,
    [1080, 1920],
    instagramTranscriptJson.en,
)

const YOUTUBE_VIDEO = seededTranscript(
    '05748175-a66b-5466-953d-69a9803c324f',
    'https://www.youtube.com/watch?v=m_Pj7-q_P_Y',
    'm_Pj7-q_P_Y',
    'youtube',
    'America’s largest grocery store should be out of business',
    874,
    [1920, 1080],
    youtubeTranscriptJson.en,
    'https://i.ytimg.com/vi_webp/m_Pj7-q_P_Y/maxresdefault.webp',
)

interface CapturedRequest {
    table: string
    url: URL
    signal: AbortSignal | undefined
    respondJson: (body: unknown) => void
}

function assertInstance<T>(val: unknown, ctor: new (...args: never[]) => T): T {
    if (!(val instanceof ctor)) throw new Error(`Expected ${ctor.name}`)
    return val
}

async function expectAbort(promise: Promise<unknown>) {
    const err = await promise.then(
        () => null,
        (reason: unknown) => reason,
    )
    expect(isAbortError(err)).toBe(true)
}

function createVideo(fixture: MediaTranscription) {
    const video = document.createElement('video')
    video.src = fixture.metadata.current_src
    Object.defineProperty(video, 'duration', {
        value: fixture.metadata.duration,
    })
    return video
}

function createPostgrestFetch() {
    const tables = new Set([
        'media_transcriptions',
        'content_entities',
        'user_profiles',
    ])
    const jsonInit = {
        status: 200,
        headers: { 'content-type': 'application/json' },
    }
    const requests: CapturedRequest[] = []
    let cursor = 0
    let wake: ((req: CapturedRequest) => void) | undefined

    const next = (): Promise<CapturedRequest> =>
        cursor < requests.length
            ? Promise.resolve(requests[cursor++])
            : new Promise((resolve) => {
                  if (wake) throw new Error('Expected sequential next() calls')
                  wake = resolve
              })

    const fetchImpl: typeof fetch = (input, init) => {
        const url = new URL(
            typeof input === 'string' || input instanceof URL
                ? input
                : input.url,
        )
        const table = url.pathname.split('/').pop() ?? ''
        if (!tables.has(table)) {
            return Promise.reject(new Error(`Unexpected table: ${table}`))
        }
        const signal =
            init?.signal ??
            (input instanceof Request ? input.signal : undefined) ??
            undefined
        return new Promise<Response>((resolve, reject) => {
            const onAbort = () =>
                reject(new DOMException('Aborted', 'AbortError'))
            const req: CapturedRequest = {
                table,
                url,
                signal,
                respondJson: (body) => {
                    signal?.removeEventListener('abort', onAbort)
                    resolve(new Response(JSON.stringify(body), jsonInit))
                },
            }
            requests.push(req)
            if (wake) {
                const fn = wake
                wake = undefined
                cursor += 1
                fn(req)
            }
            if (signal?.aborted) onAbort()
            else signal?.addEventListener('abort', onAbort, { once: true })
        })
    }

    return { fetch: fetchImpl, requests, next }
}

type PostgrestMock = ReturnType<typeof createPostgrestFetch>

async function nextLookup(postgrest: PostgrestMock) {
    const req = await postgrest.next()
    expect(req.table).toBe('media_transcriptions')
    expect(req.signal?.aborted).toBe(false)
    return req
}

async function completeEnsure(
    postgrest: PostgrestMock,
    expectedId: string,
    opts?: { entitlement?: boolean; beforeRespond?: () => void },
) {
    const existing = await postgrest.next()
    expect(existing.table).toBe('content_entities')
    expect(existing.url.searchParams.get('external_id')).toBe(
        `eq.${expectedId}`,
    )
    opts?.beforeRespond?.()
    expect(existing.signal?.aborted ?? false).toBe(false)
    existing.respondJson([])

    if (opts?.entitlement === false) return
    const entitlement = await postgrest.next()
    expect(entitlement.table).toBe('user_profiles')
    expect(entitlement.url.searchParams.get('id')).toBe(
        `eq.${LOCAL_LANDING_DEMO_OWNER_USER_ID}`,
    )
    expect(entitlement.signal?.aborted ?? false).toBe(false)
    // Seeded entitlement row from server/database/seed/seed.sql.
    entitlement.respondJson({
        entitlements: {
            status: 'active',
            usageBalancePaygMicros: 1_000_000,
            usageBalanceSubscriptionMicros: 0,
        },
    })
}

let dbSeq = 0

function setupHarness() {
    const transport = new DirectRpcTransport()
    const postgrest = createPostgrestFetch()
    const db = createClient<CommonDatabase>(API_URL, 'local-anon-key', {
        auth: {
            persistSession: false,
            autoRefreshToken: false,
            detectSessionInUrl: false,
            storageKey: `mt-cancel-${++dbSeq}`,
        },
        global: { fetch: postgrest.fetch },
    })
    const webExtAPIs = setupMockChrome({ tabId: 1, baseUrl: API_URL })
    const rpc = {
        contentScriptRpcClient:
            createRpcClient<ContentScriptRemoteInterface>(transport),
        optionsScriptRpcClient:
            createRpcClient<OptionsScriptRemoteInterface>(transport),
    }
    const getUrl = () => API_URL
    const bgServices = setupBackgroundTestServices({
        webExtAPIs,
        db,
        getPublishableKey: () => 'local-anon-key',
        getApiUrl: getUrl,
        getFunctionsUrl: getUrl,
        ...rpc,
    })
    vi.spyOn(bgServices.auth, 'getCurrentUser').mockResolvedValue({
        uid: LOCAL_LANDING_DEMO_OWNER_USER_ID,
        isAnonymous: false,
        email: LANDING_DEMO_ACCOUNT_EMAIL,
        displayName: null,
        photoURL: null,
        created_at: null,
    })

    const cloudFunctions = assertInstance(
        bgServices.cloudFunctions,
        TestCloudFunctionsService,
    )
    const bgErrors = assertInstance(
        bgServices.errorHandling,
        InMemoryErrorHandlingService,
    ).errors

    const savedIds: string[] = []
    cloudFunctions.setMockResponse(
        'save-content-entity',
        async (payload?: Record<string, unknown>) => {
            const data = payload?.data
            if (
                data &&
                typeof data === 'object' &&
                'id' in data &&
                typeof data.id === 'string'
            ) {
                savedIds.push(data.id)
            }
            return { entity: data, entities: data ? [data] : [] }
        },
    )

    const mediaTranscription = new MediaTranscriptionBackground({
        webExtAPIs,
        services: bgServices,
        storage: setupStorage({ database: createDatabaseService(db) }),
        ...rpc,
    })
    const errorEvents = new EventEmitter<ErrorHandlingBackgroundEvent>()
    const uiErrors: ErrorHandlingBackgroundEvent[] = []
    errorEvents.listen((event) => void uiErrors.push(event))

    const unregister = createRpcServer(transport, {
        mediaTranscription,
        errorHandling: { events: errorEvents, remoteInterface: {} },
    })
    const bgModules =
        createRpcClient<BackgroundModuleRemoteInterfaces>(transport)

    onTestFinished(async () => {
        unregister()
        transport.destroy()
        await mediaTranscription.cleanup()
    })

    return {
        transport,
        webExtAPIs,
        postgrest,
        mediaTranscription,
        bgModules,
        bgErrors,
        cloudFunctions,
        savedIds,
        uiErrors,
    }
}

function setupSidebar(initialFixture: MediaTranscription) {
    const h = setupHarness()
    const uiServices = {
        ...setupContentScriptTestServices({
            webExtAPIs: h.webExtAPIs,
            window,
            document,
            runtimeConfig: createAppRuntimeConfig(),
            bgModules: h.bgModules,
        }),
        logger: new MemoryLoggerService(),
    }
    const audioExtraction = assertInstance(
        uiServices.audioExtraction,
        TestAudioExtractionService,
    )
    const globalLogic = new ContentScriptGlobalUILogic({
        services: uiServices,
        bgModules: h.bgModules,
        rpcTransport: h.transport,
        initialInputs: {
            unmountContentScript: () => {},
            disableSystemThemeDetection: true,
            skipStoredThemePreferenceRead: true,
        },
    })
    onTestFinished(() => globalLogic.cleanup())

    const baseInputs = {
        globalState: globalLogic.state,
        events: globalLogic.events,
        uiCapabilities: createAppUICapabilities(),
    }
    const toInputs = (
        fixture: MediaTranscription,
        videoElement = createVideo(fixture),
    ) => ({
        ...baseInputs,
        videoElement,
        videoMetadata: fixture.metadata,
        videoIdentifiers: fixture.identifiers,
    })
    const logic = new VideoTranscriptSidebarLogic({
        services: uiServices,
        globalLogic,
        bgModules: h.bgModules,
        initialInputs: toInputs(initialFixture),
    })
    onTestFinished(() => logic.cleanup())
    return {
        ...h,
        logic,
        audioExtraction,
        switchTo: (fixture: MediaTranscription, video?: HTMLVideoElement) =>
            logic.receiveInputs(toInputs(fixture, video)),
    }
}

describe('mediaTranscription.findExistingTranscription cancellation', () => {
    it('aborts an obsolete lookup and skips ensureContentEntity on switch', async () => {
        const h = setupHarness()
        const mt = h.bgModules.mediaTranscription
        const latest = new LatestRequest(new AbortController().signal)

        const superseded = mt.findExistingTranscription(
            INSTAGRAM_REEL.identifiers,
            { signal: latest.start() },
        )
        const first = await nextLookup(h.postgrest)

        const replacement = mt.findExistingTranscription(
            YOUTUBE_VIDEO.identifiers,
            { signal: latest.start() },
        )
        expect(first.signal?.aborted).toBe(true)
        await expectAbort(superseded)
        expect(h.bgErrors).toEqual([])

        const second = await nextLookup(h.postgrest)
        second.respondJson([{ data: YOUTUBE_VIDEO }])

        await completeEnsure(h.postgrest, YOUTUBE_VIDEO.id)

        await expect(replacement).resolves.toEqual(YOUTUBE_VIDEO)
        expect(h.savedIds).toEqual([YOUTUBE_VIDEO.id])
        expect(h.postgrest.requests).toHaveLength(4)
        expect(h.bgErrors).toEqual([])
    })

    it('finishes an ongoing ensureContentEntity entitlement read and save after abort', async () => {
        const h = setupHarness()
        const controller = new AbortController()

        const lookupPromise =
            h.bgModules.mediaTranscription.findExistingTranscription(
                INSTAGRAM_REEL.identifiers,
                { signal: controller.signal },
            )
        const lookup = await nextLookup(h.postgrest)
        lookup.respondJson([{ data: INSTAGRAM_REEL }])

        // Abort after ensureContentEntity starts: deductUsageBalance reads entitlement (no debit write) and save finishes.
        await completeEnsure(h.postgrest, INSTAGRAM_REEL.id, {
            beforeRespond: () => controller.abort(),
        })

        await expect(lookupPromise).resolves.toEqual(INSTAGRAM_REEL)
        expect(h.savedIds).toEqual([INSTAGRAM_REEL.id])
        expect(h.postgrest.requests).toHaveLength(3)
        expect(h.bgErrors).toEqual([])
    })
})

describe('VideoTranscriptSidebarLogic transcript switching cancellation', () => {
    it('cancels superseded lookups on element switch and same-element identifier change', async () => {
        const videoB = createVideo(INSTAGRAM_REEL)
        const h = setupSidebar(YOUTUBE_VIDEO)
        await h.logic.initialize()

        const first = await nextLookup(h.postgrest)

        h.switchTo(INSTAGRAM_REEL, videoB)
        expect(first.signal?.aborted).toBe(true)

        const second = await nextLookup(h.postgrest)

        // Same video element with updated identifiers cancels the in-flight lookup.
        h.switchTo(YOUTUBE_VIDEO, videoB)
        expect(second.signal?.aborted).toBe(true)

        const third = await nextLookup(h.postgrest)
        const loaded = new Promise<void>((resolve) => {
            const off = h.logic.subscribe(() => {
                if (h.logic.state.loadState === 'success') {
                    off()
                    resolve()
                }
            })
        })
        third.respondJson([{ data: YOUTUBE_VIDEO }])

        await completeEnsure(h.postgrest, YOUTUBE_VIDEO.id)
        await loaded

        expect(h.logic.state.transcript).toEqual(YOUTUBE_VIDEO.transcript)
        expect(h.logic.state.loadError).toBeNull()
        expect(h.savedIds).toEqual([YOUTUBE_VIDEO.id])
        expect(h.postgrest.requests).toHaveLength(5)
        expect(h.bgErrors).toEqual([])
        expect(h.uiErrors).toEqual([])
    })

    it('drops late preparation before transcribeMedia on switch and keeps submitted save after view close', async () => {
        const h = setupSidebar(INSTAGRAM_REEL)

        h.audioExtraction.setServerTranscriptionUrl(
            YOUTUBE_VIDEO.metadata.current_src,
        )
        const startedA = Promise.withResolvers<void>()
        const deferredA = Promise.withResolvers<string | null>()
        vi.spyOn(
            h.audioExtraction,
            'getServerTranscriptionUrl',
        ).mockImplementationOnce(() => {
            startedA.resolve()
            return deferredA.promise
        })

        const spy = vi.spyOn(h.mediaTranscription, 'transcribeMedia')
        const submitted = Promise.withResolvers<void>()
        const deferredB = Promise.withResolvers<MediaTranscription>()
        const calls: unknown[] = []
        h.cloudFunctions.setMockResponse(
            'transcribe-media',
            async (payload?: Record<string, unknown>) => {
                calls.push(payload?.identifiers)
                submitted.resolve()
                return deferredB.promise
            },
        )

        await h.logic.initialize()

        const lookupA = await nextLookup(h.postgrest)
        lookupA.respondJson([])
        await startedA.promise

        h.switchTo(YOUTUBE_VIDEO)
        deferredA.resolve(INSTAGRAM_REEL.metadata.current_src)

        const lookupB = await nextLookup(h.postgrest)
        lookupB.respondJson([])
        await submitted.promise
        expect(calls).toEqual([YOUTUBE_VIDEO.identifiers])

        await h.logic.cleanup()
        deferredB.resolve(YOUTUBE_VIDEO)

        await completeEnsure(h.postgrest, YOUTUBE_VIDEO.id, {
            entitlement: false,
        })
        const call = spy.mock.results[0]
        if (call?.type !== 'return') {
            throw new Error('Expected transcribeMedia call')
        }
        await expect(call.value).resolves.toEqual(YOUTUBE_VIDEO)

        expect(h.savedIds).toEqual([YOUTUBE_VIDEO.id])
        expect(h.postgrest.requests).toHaveLength(3)
        expect(h.logic.state.transcript).toBeNull()
        expect(h.logic.state.loadError).toBeNull()
        expect(h.bgErrors).toEqual([])
        expect(h.uiErrors).toEqual([])
    })
})
