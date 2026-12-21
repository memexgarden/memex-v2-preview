// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import type { SearchChunkContext } from '@app/common/features/cloud-functions/services/types'
import { EventEmitter } from '@app/common/features/core/events/event-emitter'
import type { TaskState } from '@app/common/features/core/logic/logic'
import { MemoryLoggerService } from '@app/common/features/core/services/memory-logger-service'
import {
    LANDING_DEMO_ACCOUNT_EMAIL,
    LOCAL_LANDING_DEMO_OWNER_USER_ID,
    PRODUCTION_LANDING_DEMO_OWNER_USER_ID,
} from '@app/common/features/demo-mode/types'
import { mapSharedContentIdDeterministicSync } from '@app/common/features/page-interactions/id-policy'
import type { SearchPerformanceEvent } from '@app/common/features/search/performance-types'
import type { UserDoc } from '@app/common/features/users/types'
import { mapDeterministicContentUuid } from '@app/common/utils/deterministic-content-uuid'
import type { BackgroundModuleRemoteInterfaces } from '@/background-worker/types'
import { setupMockChrome } from '@/features/app-runtime/mock-chrome'
import type { ErrorHandlingBackgroundEvent } from '@/features/error-handling/background/types'
import { OptionsScriptGlobalUILogic } from '@/features/global-ui-state/ui/options-script-logic'
import type { PageInteractionsBackgroundRemoteInterface } from '@/features/page-interactions/background/types'
import type { SearchPerformanceBackgroundRemoteInterface } from '@/features/search-performance/background/types'
import youtubeVideoFixture from '@/features/testing/fixtures/content-types/youtube-video.json'
import steveJobsVideoFixture from '@/features/testing/fixtures/content-types/youtube-video-steve-jobs-boCM-3W6-Sk.json'
import { createRpcClient, createRpcServer } from '@/features/web-extension-rpc'
import { DirectRpcTransport } from '@/features/web-extension-rpc/transports/direct'
import { setupContentScriptTestServices } from '@/services/content-script/tests'
import { createAppRuntimeConfig } from '@/services/shared/runtime-config'
import { createAppUICapabilities } from '@/ui-scripts/app-ui-capabilities'
import { SearchLogic, type SearchResultEntity } from './logic'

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

type PendingSummaryRead = {
    params: { contentEntityId: string }
    signal: AbortSignal | undefined
    promise: Promise<SearchChunkContext | null>
    resolve: (value: SearchChunkContext | null) => void
    reject: (reason?: unknown) => void
}

const buildYoutubeFixture = (fixture: YoutubeFixture) => {
    const entity: SearchResultEntity = {
        id: mapSharedContentIdDeterministicSync({
            type: 'youtube',
            externalId: fixture.videoId,
        }),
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
    const id = mapDeterministicContentUuid(`${entity.id}:summary:0`)
    const chunkContext: SearchChunkContext = {
        matchedSourceContentId: id,
        chunks: [
            {
                id,
                index: 0,
                type: 'summary',
                text: fixture.videoInfo.description,
                metadata: {},
            },
        ],
    }
    return {
        entity,
        chunkContext,
        selected: { ...entity, searchChunkContext: chunkContext },
    }
}

const buildDemoUser = (id: string): UserDoc => ({
    id,
    created_at: 0,
    updated_at: 0,
    email: LANDING_DEMO_ACCOUNT_EMAIL,
    name: 'Memex Landing Demo',
    picture: null,
    featurebaseJwtToken: '',
})

const fixtureA = buildYoutubeFixture(youtubeVideoFixture)
const fixtureB = buildYoutubeFixture(steveJobsVideoFixture)
const localUser = buildDemoUser(LOCAL_LANDING_DEMO_OWNER_USER_ID)
const prodUser = buildDemoUser(PRODUCTION_LANDING_DEMO_OWNER_USER_ID)

const state = (
    selectSummaryState: TaskState,
    selectSummaryError: string | null = null,
) => ({ selectSummaryState, selectSummaryError })

const summaryState = (logic: SearchLogic) =>
    state(logic.state.selectSummaryState, logic.state.selectSummaryError)

async function settleRead(
    read: PendingSummaryRead,
    outcome: 'resolve' | 'reject',
    errorMessage: string,
) {
    if (outcome === 'resolve') {
        read.resolve(fixtureA.chunkContext)
    } else {
        read.reject(new Error(errorMessage))
    }
    await Promise.allSettled([read.promise])
    await Promise.resolve()
}

async function setupTest(options?: { initialUser?: UserDoc }) {
    const reads: PendingSummaryRead[] = []
    const capturedErrors: ErrorHandlingBackgroundEvent[] = []
    const errorHandlingEvents = new EventEmitter<ErrorHandlingBackgroundEvent>()
    errorHandlingEvents.listen((event) => {
        capturedErrors.push(event)
    })
    const onSelect = vi.fn((_entity: SearchResultEntity) => {})
    const getPreferredSummaryChunkContext = vi.fn(
        (
            params: { contentEntityId: string },
            callOptions?: { signal?: AbortSignal },
        ): Promise<SearchChunkContext | null> => {
            const deferred = Promise.withResolvers<SearchChunkContext | null>()
            reads.push({ params, signal: callOptions?.signal, ...deferred })
            return deferred.promise
        },
    ) satisfies PageInteractionsBackgroundRemoteInterface['getPreferredSummaryChunkContext']
    const recordSearchPerformanceEvent = vi.fn(
        async (_event: SearchPerformanceEvent): Promise<void> => {},
    ) satisfies SearchPerformanceBackgroundRemoteInterface['recordSearchPerformanceEvent']

    const runtimeConfig = createAppRuntimeConfig()
    const webExtAPIs = setupMockChrome({
        tabId: 1,
        baseUrl: runtimeConfig.publicOrigin,
    })
    const rpcTransport = new DirectRpcTransport()
    const disposeRpcServer = createRpcServer(rpcTransport, {
        chatgptComposer: {
            events: new EventEmitter<unknown>(),
            remoteInterface: { hasHostConnection: async () => false },
        },
        settings: {
            events: new EventEmitter<unknown>(),
            remoteInterface: { getLocalSetting: async () => null },
        },
        searchPersistence: {
            events: new EventEmitter<unknown>(),
            remoteInterface: {
                getGridMaxColumnCount: async () => null,
                getSelectedContentIds: async () => [],
                getPendingMobileSharePayload: async () => null,
            },
        },
        errorHandling: {
            events: errorHandlingEvents,
            remoteInterface: {},
        },
    })

    const rpcBgModules =
        createRpcClient<BackgroundModuleRemoteInterfaces>(rpcTransport)
    const pageInteractions = new Proxy(rpcBgModules.pageInteractions, {
        get(target, property, receiver) {
            if (property === 'getPreferredSummaryChunkContext') {
                return getPreferredSummaryChunkContext
            }
            return Reflect.get(target, property, receiver)
        },
    })
    const searchPerformance = new Proxy(rpcBgModules.searchPerformance, {
        get(target, property, receiver) {
            if (property === 'recordSearchPerformanceEvent') {
                return recordSearchPerformanceEvent
            }
            return Reflect.get(target, property, receiver)
        },
    })
    const bgModules: BackgroundModuleRemoteInterfaces = new Proxy(
        rpcBgModules,
        {
            get(target, property, receiver) {
                if (property === 'pageInteractions') {
                    return pageInteractions
                }
                if (property === 'searchPerformance') {
                    return searchPerformance
                }
                return Reflect.get(target, property, receiver)
            },
        },
    )

    const logger = new MemoryLoggerService()
    const services = {
        ...setupContentScriptTestServices({
            webExtAPIs,
            window,
            document,
            runtimeConfig,
            bgModules,
        }),
        logger,
    }
    const globalLogic = new OptionsScriptGlobalUILogic({
        services,
        bgModules,
        rpcTransport,
        initialInputs: {
            closeTab: () => {},
            disableSystemThemeDetection: true,
            skipStoredThemePreferenceRead: true,
        },
    })
    if (options?.initialUser) {
        globalLogic.acceptAuthenticatedUser(options.initialUser)
    }
    const logic = new SearchLogic({
        services,
        bgModules,
        globalLogic,
        initialInputs: {
            globalState: globalLogic.state,
            events: globalLogic.events,
            uiCapabilities: createAppUICapabilities(),
            displayContext: 'overlay-select',
            contentEntitySetLoadState: 'running',
            onSelect,
        },
    })

    onTestFinished(async () => {
        await logic.cleanup()
        disposeRpcServer()
        rpcTransport.destroy()
    })

    await logic.initialize()
    expect(summaryState(logic)).toEqual(state('pristine'))

    const startSelection = (entity: SearchResultEntity) => {
        const readIndex = reads.length
        const promise = logic.handleSelectSummary(entity)
        const read = reads[readIndex]
        if (!read) {
            throw new Error(
                `Expected summary read #${readIndex + 1} to have started`,
            )
        }
        expect(read.params).toEqual({ contentEntityId: entity.id })
        expect(read.signal).toBeInstanceOf(AbortSignal)
        expect(read.signal?.aborted).toBe(false)
        expect(summaryState(logic)).toEqual(state('running'))
        return { promise, read }
    }

    const expectSelected = (expected: SearchResultEntity) => {
        expect(summaryState(logic)).toEqual(state('success'))
        expect(onSelect).toHaveBeenCalledTimes(1)
        expect(onSelect).toHaveBeenCalledWith(expected)
    }

    const expectNoErrors = () => {
        expect(capturedErrors).toEqual([])
        expect(logger.entries).toEqual([])
    }

    return {
        logic,
        globalLogic,
        logger,
        onSelect,
        capturedErrors,
        startSelection,
        expectSelected,
        expectNoErrors,
    }
}

describe('SearchLogic.handleSelectSummary', () => {
    it.each([
        {
            label: 'resolves before B finishes',
            staleOutcome: 'resolve',
            resolveBFirst: false,
        },
        {
            label: 'rejects before B finishes',
            staleOutcome: 'reject',
            resolveBFirst: false,
        },
        {
            label: 'resolves after B finishes',
            staleOutcome: 'resolve',
            resolveBFirst: true,
        },
        {
            label: 'rejects after B finishes',
            staleOutcome: 'reject',
            resolveBFirst: true,
        },
    ] as const)(
        'aborts superseded selection A and lets only B win when A $label',
        async ({ staleOutcome, resolveBFirst }) => {
            const {
                logic,
                onSelect,
                startSelection,
                expectSelected,
                expectNoErrors,
            } = await setupTest()

            const selectionA = startSelection(fixtureA.entity)
            const selectionB = startSelection(fixtureB.entity)
            expect(selectionA.read.signal?.aborted).toBe(true)
            expect(selectionB.read.signal).not.toBe(selectionA.read.signal)
            expect(onSelect).not.toHaveBeenCalled()
            // Interrupted selection A settles before its deferred RPC settles.
            await expect(selectionA.promise).resolves.toBeUndefined()

            if (resolveBFirst) {
                selectionB.read.resolve(fixtureB.chunkContext)
                await expect(selectionB.promise).resolves.toBeUndefined()
                expectSelected(fixtureB.selected)

                await settleRead(
                    selectionA.read,
                    staleOutcome,
                    'Stale summary chunk read failed',
                )
            } else {
                await settleRead(
                    selectionA.read,
                    staleOutcome,
                    'Stale summary chunk read failed',
                )
                expect(summaryState(logic)).toEqual(state('running'))
                expect(onSelect).not.toHaveBeenCalled()

                selectionB.read.resolve(fixtureB.chunkContext)
                await expect(selectionB.promise).resolves.toBeUndefined()
            }

            expectSelected(fixtureB.selected)
            expectNoErrors()
        },
    )

    it('navigates with the original entity when preferred summary chunk context is null', async () => {
        const { onSelect, startSelection, expectSelected, expectNoErrors } =
            await setupTest()

        const selection = startSelection(fixtureA.entity)
        selection.read.resolve(null)
        await expect(selection.promise).resolves.toBeUndefined()

        expectSelected(fixtureA.entity)
        expect(onSelect.mock.calls[0]?.[0]).toBe(fixtureA.entity)
        expectNoErrors()
    })

    it.each([
        { label: 'resolves', staleOutcome: 'resolve' },
        { label: 'rejects', staleOutcome: 'reject' },
    ] as const)(
        'aborts an in-flight read on cleanup and prevents stale navigation when it $label',
        async ({ staleOutcome }) => {
            const { logic, onSelect, startSelection, expectNoErrors } =
                await setupTest()

            const selectionA = startSelection(fixtureA.entity)
            await logic.cleanup()
            expect(selectionA.read.signal?.aborted).toBe(true)
            await expect(selectionA.promise).resolves.toBeUndefined()

            await settleRead(
                selectionA.read,
                staleOutcome,
                'Summary read failed after cleanup',
            )

            expect(summaryState(logic)).toEqual(state('running'))
            expect(onSelect).not.toHaveBeenCalled()
            expectNoErrors()
        },
    )

    it.each([
        { label: 'resolves', staleOutcome: 'resolve' },
        { label: 'rejects', staleOutcome: 'reject' },
    ] as const)(
        'lets only B win after cleanup and restart when pre-cleanup A $label late',
        async ({ staleOutcome }) => {
            const {
                logic,
                onSelect,
                startSelection,
                expectSelected,
                expectNoErrors,
            } = await setupTest()

            const selectionA = startSelection(fixtureA.entity)
            await logic.cleanup()
            expect(selectionA.read.signal?.aborted).toBe(true)
            await expect(selectionA.promise).resolves.toBeUndefined()

            await logic.initialize()
            expect(summaryState(logic)).toEqual(state('pristine'))

            const selectionB = startSelection(fixtureB.entity)
            expect(selectionB.read.signal).not.toBe(selectionA.read.signal)

            await settleRead(
                selectionA.read,
                staleOutcome,
                'Obsolete summary read failed',
            )
            expect(summaryState(logic)).toEqual(state('running'))
            expect(onSelect).not.toHaveBeenCalled()

            selectionB.read.resolve(fixtureB.chunkContext)
            await expect(selectionB.promise).resolves.toBeUndefined()

            expectSelected(fixtureB.selected)
            expectNoErrors()
        },
    )

    it.each([
        {
            authLabel: 'sign-out',
            nextUser: null,
            outcomeLabel: 'resolution',
            staleOutcome: 'resolve',
        },
        {
            authLabel: 'sign-out',
            nextUser: null,
            outcomeLabel: 'rejection',
            staleOutcome: 'reject',
        },
        {
            authLabel: 'user switch',
            nextUser: prodUser,
            outcomeLabel: 'resolution',
            staleOutcome: 'resolve',
        },
        {
            authLabel: 'user switch',
            nextUser: prodUser,
            outcomeLabel: 'rejection',
            staleOutcome: 'reject',
        },
    ] as const)(
        'cancels a pending read on $authLabel and ignores late $outcomeLabel',
        async ({ nextUser, staleOutcome }) => {
            const {
                logic,
                globalLogic,
                onSelect,
                startSelection,
                expectSelected,
                expectNoErrors,
            } = await setupTest({ initialUser: localUser })

            const selectionA = startSelection(fixtureA.entity)
            if (nextUser) {
                globalLogic.acceptAuthenticatedUser(nextUser)
            } else {
                globalLogic.clearWebsiteAuthentication()
            }
            expect(selectionA.read.signal?.aborted).toBe(true)
            expect(summaryState(logic)).toEqual(state('pristine'))
            await expect(selectionA.promise).resolves.toBeUndefined()

            if (nextUser) {
                const selectionB = startSelection(fixtureB.entity)
                expect(selectionB.read.signal).not.toBe(selectionA.read.signal)

                await settleRead(
                    selectionA.read,
                    staleOutcome,
                    'Stale summary read failed after user switch',
                )
                expect(summaryState(logic)).toEqual(state('running'))
                expect(onSelect).not.toHaveBeenCalled()

                selectionB.read.resolve(fixtureB.chunkContext)
                await expect(selectionB.promise).resolves.toBeUndefined()
                expectSelected(fixtureB.selected)
            } else {
                await settleRead(
                    selectionA.read,
                    staleOutcome,
                    'Stale summary read failed after sign-out',
                )
                expect(summaryState(logic)).toEqual(state('pristine'))
                expect(onSelect).not.toHaveBeenCalled()
            }

            expectNoErrors()
        },
    )

    it.each([
        {
            label: 'trims an active read error message and rethrows the error',
            readError: new Error('  Summary chunk read failed  '),
            expectedError: 'Summary chunk read failed',
        },
        {
            label: 'falls back to Search failed for useless error text and rethrows',
            readError: new Error('[object Object]'),
            expectedError: 'Search failed',
        },
    ])('$label', async ({ readError, expectedError }) => {
        const { logic, logger, onSelect, capturedErrors, startSelection } =
            await setupTest()

        const selection = startSelection(fixtureA.entity)
        selection.read.reject(readError)
        await expect(selection.promise).rejects.toBe(readError)

        expect(summaryState(logic)).toEqual(state('error', expectedError))
        expect(onSelect).not.toHaveBeenCalled()
        expect(capturedErrors).toEqual([
            {
                type: 'captureError',
                error: readError,
                options: {
                    context: 'search:select-summary',
                    errorClass: 'yellow',
                },
            },
        ])
        expect(
            capturedErrors[0]?.type === 'captureError'
                ? capturedErrors[0].error
                : null,
        ).toBe(readError)
        expect(logger.entries).toEqual([])
    })
})
