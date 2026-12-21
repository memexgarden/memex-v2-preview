// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import type {
    AutoTaggingBackfillQueueItem,
    ListAutoTaggingBackfillQueueInput,
    ListAutoTaggingBackfillQueueOutput,
} from '@app/common/features/auto-tagging/types'
import { EventEmitter } from '@app/common/features/core/events/event-emitter'
import { InitializationCancelledError } from '@app/common/features/core/logic/logic'
import { MemoryLoggerService } from '@app/common/features/core/services/memory-logger-service'
import { mapSharedContentIdDeterministicSync } from '@app/common/features/page-interactions/id-policy'
import { mapDeterministicContentUuid } from '@app/common/utils/deterministic-content-uuid'
import type { BackgroundModuleRemoteInterfaces } from '@/background-worker/types'
import { setupMockChrome } from '@/features/app-runtime/mock-chrome'
import type { ErrorHandlingBackgroundEvent } from '@/features/error-handling/background/types'
import { OptionsScriptGlobalUILogic } from '@/features/global-ui-state/ui/options-script-logic'
import type { PageInteractionsBackgroundRemoteInterface } from '@/features/page-interactions/background/types'
import youtubeVideoFixture from '@/features/testing/fixtures/content-types/youtube-video.json'
import steveJobsVideoFixture from '@/features/testing/fixtures/content-types/youtube-video-steve-jobs-boCM-3W6-Sk.json'
import maddyClaudeCodeVideoFixture from '@/features/testing/fixtures/content-types/youtube-video-mzhIr7BfpI0.json'
import { createRpcClient, createRpcServer } from '@/features/web-extension-rpc'
import { DirectRpcTransport } from '@/features/web-extension-rpc/transports/direct'
import { setupContentScriptTestServices } from '@/services/content-script/tests'
import { createAppRuntimeConfig } from '@/services/shared/runtime-config'
import { createAppUICapabilities } from '@/ui-scripts/app-ui-capabilities'
import type { ExtUIContextType } from '@/ui-scripts/types'
import { AutoTagBackfillQueueLogic } from './auto-tag-backfill-queue-logic'

type PendingRead = ReturnType<
    typeof Promise.withResolvers<ListAutoTaggingBackfillQueueOutput>
> & {
    params: ListAutoTaggingBackfillQueueInput | undefined
    loadDone: Promise<void>
}

const PAGE_0 = { limit: 50, offset: 0, includeCompleted: true }
const PAGE_1 = { limit: 50, offset: 50, includeCompleted: true }
const TIMESTAMP = '2026-04-10T10:00:00.000Z'

function queuePage(
    fixture: { videoId: string; videoInfo: { title: string } },
    ruleName: string,
    overallStatus: AutoTaggingBackfillQueueItem['overallStatus'],
    hasNextPage: boolean,
): ListAutoTaggingBackfillQueueOutput {
    const contentEntityId = mapSharedContentIdDeterministicSync({
        type: 'youtube',
        externalId: fixture.videoId,
    })
    const ruleId = mapDeterministicContentUuid(`auto-tagging-rule:${ruleName}`)
    const item: AutoTaggingBackfillQueueItem = {
        requestId: mapDeterministicContentUuid(
            `auto-tagging-backfill:${contentEntityId}:${ruleId}`,
        ),
        contentEntityId,
        contentType: 'youtube',
        contentTitle: fixture.videoInfo.title,
        ruleId,
        ruleName,
        overallStatus,
        autoTaggingStatus:
            overallStatus === 'queued' ? 'pending' : overallStatus,
        error: null,
        createdAt: TIMESTAMP,
        updatedAt: TIMESTAMP,
        finishedAt: overallStatus === 'completed' ? TIMESTAMP : null,
    }
    return {
        items: [item],
        hasNextPage,
        summary: {
            queued: Number(overallStatus === 'queued'),
            running: Number(overallStatus === 'running'),
            completed: Number(overallStatus === 'completed'),
            failed: Number(overallStatus === 'failed'),
            total: 1,
        },
    }
}

const page0Initial = queuePage(
    youtubeVideoFixture,
    'MCP, AI Agents',
    'running',
    true,
)
const page0Reopened = queuePage(
    steveJobsVideoFixture,
    'Product Strategy',
    'completed',
    true,
)
const page1 = queuePage(
    maddyClaudeCodeVideoFixture,
    'Claude Code',
    'queued',
    false,
)

async function flushMicrotasks() {
    for (let i = 0; i < 4; i += 1) {
        await Promise.resolve()
    }
}

async function cancelInit(
    logic: AutoTagBackfillQueueLogic,
    initP: Promise<void>,
) {
    const cancelled = expect(initP).rejects.toBeInstanceOf(
        InitializationCancelledError,
    )
    await logic.cleanup()
    await cancelled
}

async function settleRead(
    read: PendingRead,
    outcome: 'resolve' | 'reject',
    result: ListAutoTaggingBackfillQueueOutput = page0Initial,
) {
    if (outcome === 'resolve') read.resolve(result)
    else read.reject(new Error('Stale queue read failed'))
    await Promise.allSettled([read.promise, read.loadDone])
    await flushMicrotasks()
}

function setupTest() {
    const reads: PendingRead[] = []
    let readWaiter: ReturnType<typeof Promise.withResolvers<void>> | null = null
    let activeLoadDone: Promise<void> = Promise.resolve()
    const capturedErrors: ErrorHandlingBackgroundEvent[] = []
    const errorHandlingEvents = new EventEmitter<ErrorHandlingBackgroundEvent>()
    errorHandlingEvents.listen((event) => {
        capturedErrors.push(event)
    })

    const listAutoTaggingBackfillQueue = vi.fn(
        (params?: ListAutoTaggingBackfillQueueInput) => {
            const pending: PendingRead = {
                params,
                loadDone: activeLoadDone,
                ...Promise.withResolvers<ListAutoTaggingBackfillQueueOutput>(),
            }
            reads.push(pending)
            readWaiter?.resolve()
            readWaiter = null
            return pending.promise
        },
    ) satisfies PageInteractionsBackgroundRemoteInterface['listAutoTaggingBackfillQueue']
    const waitForRead = async (index: number): Promise<PendingRead> => {
        while (!reads[index]) {
            readWaiter = Promise.withResolvers<void>()
            await readWaiter.promise
        }
        return reads[index]
    }
    const runtimeConfig = createAppRuntimeConfig()
    const webExtAPIs = setupMockChrome({
        tabId: 1,
        baseUrl: runtimeConfig.publicOrigin,
    })
    const rpcTransport = new DirectRpcTransport()
    const disposeRpcServer = createRpcServer(rpcTransport, {
        errorHandling: { events: errorHandlingEvents, remoteInterface: {} },
        pageInteractions: {
            events: new EventEmitter<unknown>(),
            remoteInterface: { listAutoTaggingBackfillQueue },
        },
    })
    const bgModules =
        createRpcClient<BackgroundModuleRemoteInterfaces>(rpcTransport)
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
    const context: ExtUIContextType = {
        services,
        bgModules,
        globalLogic,
        globalState: globalLogic.state,
        events: globalLogic.events,
        uiCapabilities: createAppUICapabilities(),
    }

    const intervals = new Map<number, () => void>()
    let nextIntervalId = 1
    const setIntervalSpy = vi.fn((cb: () => void) => {
        const id = nextIntervalId++
        intervals.set(id, cb)
        return id
    })
    const clearIntervalSpy = vi.fn((id?: number) => {
        if (id != null) intervals.delete(id)
    })
    const browserWindow = new Proxy(window, {
        get: (target, prop, receiver) =>
            prop === 'setInterval'
                ? setIntervalSpy
                : prop === 'clearInterval'
                  ? clearIntervalSpy
                  : Reflect.get(target, prop, receiver),
    })

    const logic = new AutoTagBackfillQueueLogic({
        browserWindow,
        bgModules,
        initialInputs: { context, isOpen: true },
    })
    const originalLoadQueue = logic.loadQueue
    logic.loadQueue = () => {
        const done = Promise.withResolvers<void>()
        activeLoadDone = done.promise
        const loadPromise = originalLoadQueue()
        void loadPromise.then(
            () => done.resolve(),
            () => done.resolve(),
        )
        return loadPromise
    }
    onTestFinished(async () => {
        await logic.cleanup()
        disposeRpcServer()
        rpcTransport.destroy()
    })

    return {
        logic,
        reads,
        waitForRead,
        intervals,
        clearIntervalSpy,
        capturedErrors,
        logger,
        setOpen: (isOpen: boolean) => logic.receiveInputs({ context, isOpen }),
        tickInterval: () => {
            for (const cb of [...intervals.values()]) cb()
        },
        expectNoErrors: () => {
            expect(capturedErrors).toEqual([])
            expect(logger.entries).toEqual([])
        },
    }
}

describe('AutoTagBackfillQueueLogic', () => {
    it.each(['resolve', 'reject'] as const)(
        'stops the in-flight read on close, clears the refresh interval, and ignores a late %s',
        async (outcome) => {
            const ctx = setupTest()
            const initP = ctx.logic.initialize()
            const initialRead = await ctx.waitForRead(0)
            expect(ctx.reads.map((r) => r.params)).toEqual([PAGE_0])
            expect(ctx.logic.state.loadState).toBe('loading')
            expect(ctx.intervals.size).toBe(1)

            ctx.setOpen(false)
            await expect(initP).resolves.toBeUndefined()
            expect(ctx.clearIntervalSpy).toHaveBeenCalledTimes(1)
            expect(ctx.intervals.size).toBe(0)

            ctx.tickInterval()
            expect(ctx.reads).toHaveLength(1)
            await settleRead(initialRead, outcome)
            expect(ctx.logic.state).toMatchObject({
                items: [],
                errorMessage: null,
                loadState: 'loading',
            })
            ctx.expectNoErrors()
        },
    )

    it.each([
        ['resolve', false],
        ['reject', false],
        ['resolve', true],
        ['reject', true],
    ] as const)(
        'cancels the pre-close read on reopen and lets only the reopened read win (%s, reopenFirst=%s)',
        async (outcome, reopenFirst) => {
            const ctx = setupTest()
            const initP = ctx.logic.initialize()
            const preCloseRead = await ctx.waitForRead(0)
            ctx.setOpen(false)
            await expect(initP).resolves.toBeUndefined()

            ctx.setOpen(true)
            const reopenedRead = await ctx.waitForRead(1)
            expect(ctx.reads.map((r) => r.params)).toEqual([PAGE_0, PAGE_0])
            expect(ctx.intervals.size).toBe(1)
            ctx.tickInterval()
            expect(ctx.reads).toHaveLength(2)

            if (reopenFirst) {
                await settleRead(reopenedRead, 'resolve', page0Reopened)
                await settleRead(preCloseRead, outcome)
            } else {
                await settleRead(preCloseRead, outcome)
                expect(ctx.logic.state).toMatchObject({
                    items: [],
                    errorMessage: null,
                })
                await settleRead(reopenedRead, 'resolve', page0Reopened)
            }

            expect(ctx.logic.state).toMatchObject({
                loadState: 'ready',
                pageIndex: 0,
                items: page0Reopened.items,
                hasNextPage: true,
                errorMessage: null,
            })
            ctx.expectNoErrors()

            ctx.tickInterval()
            await ctx.waitForRead(2)
            expect(ctx.reads.map((r) => r.params)).toEqual([
                PAGE_0,
                PAGE_0,
                PAGE_0,
            ])
        },
    )

    it('cancels a stale refresh read on page switch and resets to page 0 after close/reopen', async () => {
        const ctx = setupTest()
        const initP = ctx.logic.initialize()
        const initialRead = await ctx.waitForRead(0)
        initialRead.resolve(page0Initial)
        await expect(initP).resolves.toBeUndefined()

        ctx.tickInterval()
        const staleRefresh = await ctx.waitForRead(1)
        ctx.logic.nextPage()
        const page1Read = await ctx.waitForRead(2)
        expect(ctx.logic.state).toMatchObject({
            pageIndex: 1,
            loadState: 'loading',
        })
        expect(ctx.reads.map((r) => r.params)).toEqual([PAGE_0, PAGE_0, PAGE_1])

        await settleRead(staleRefresh, 'reject')
        expect(ctx.logic.state).toMatchObject({
            loadState: 'loading',
            errorMessage: null,
        })

        await settleRead(page1Read, 'resolve', page1)
        expect(ctx.logic.state).toMatchObject({
            loadState: 'ready',
            pageIndex: 1,
            items: page1.items,
            hasNextPage: false,
        })

        ctx.setOpen(false)
        ctx.setOpen(true)
        const reopenedRead = await ctx.waitForRead(3)
        expect(ctx.logic.state.pageIndex).toBe(0)
        expect(reopenedRead.params).toEqual(PAGE_0)
        await settleRead(reopenedRead, 'resolve', page0Reopened)
        expect(ctx.logic.state.items).toEqual(page0Reopened.items)
        ctx.expectNoErrors()
    })

    it.each(['resolve', 'reject'] as const)(
        'releases an in-flight read on cleanup and works after restart when the old read %s late',
        async (outcome) => {
            const ctx = setupTest()
            const initP = ctx.logic.initialize()
            const preCleanupRead = await ctx.waitForRead(0)
            await cancelInit(ctx.logic, initP)
            expect(ctx.intervals.size).toBe(0)

            const restartP = ctx.logic.initialize()
            const restartedRead = await ctx.waitForRead(1)
            await settleRead(preCleanupRead, outcome)
            expect(ctx.logic.state).toMatchObject({
                items: [],
                errorMessage: null,
            })

            restartedRead.resolve(page0Reopened)
            await expect(restartP).resolves.toBeUndefined()
            expect(ctx.logic.state).toMatchObject({
                loadState: 'ready',
                items: page0Reopened.items,
            })
            ctx.expectNoErrors()
        },
    )

    it('reports active load failures to errorHandling and recovers on the next refresh', async () => {
        const ctx = setupTest()
        const initP = ctx.logic.initialize()
        const initialRead = await ctx.waitForRead(0)
        const loadError = new Error(
            'Auto-tagging queue temporarily unavailable',
        )
        initialRead.reject(loadError)
        await expect(initP).resolves.toBeUndefined()

        expect(ctx.logic.state).toMatchObject({
            loadState: 'error',
            errorMessage: loadError.message,
        })
        expect(ctx.capturedErrors).toEqual([
            {
                type: 'captureError',
                error: loadError,
                options: {
                    context: 'Could not load auto-tagging queue',
                    errorClass: 'yellow',
                },
            },
        ])
        expect(ctx.logger.entries).toEqual([])

        ctx.tickInterval()
        const recoveryRead = await ctx.waitForRead(1)
        await settleRead(recoveryRead, 'resolve', page0Reopened)
        expect(ctx.logic.state).toMatchObject({
            loadState: 'ready',
            errorMessage: null,
            items: page0Reopened.items,
        })
    })
})
