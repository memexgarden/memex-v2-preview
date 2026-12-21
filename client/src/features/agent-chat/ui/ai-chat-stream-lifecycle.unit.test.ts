// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished } from 'vitest'
import {
    STEVE_JOBS_D_CONFERENCE_LOCALHOST_THREAD_ID,
    steveJobsDConferenceLocalhostAssistantContent,
    steveJobsDConferenceLocalhostYoutubeEntity,
} from './test-fixtures/steve-jobs-d-conference-localhost-copy'
import {
    CAPTURED_EXECUTION_IDS,
    CAPTURED_MESSAGE_ID_A,
    CAPTURED_MESSAGE_ID_B,
    CAPTURED_REASONING_TEXT,
    STEVE_JOBS_PARTIAL_BULLET,
    STEVE_JOBS_SECOND_BULLET,
    buildExecution,
    createRecordingThreadPersistence,
    makeExecutionEvent,
} from './test-fixtures/ai-chat-stream-lifecycle-fixtures'
import {
    setupChatStreamLifecycleTest,
    type ControlledExecutionStream,
    type StreamResponseShape,
} from './test-fixtures/ai-chat-stream-lifecycle-harness'

async function setupChatTest(
    options?: Parameters<typeof setupChatStreamLifecycleTest>[0],
) {
    const ctx = await setupChatStreamLifecycleTest(options)
    onTestFinished(ctx.dispose)
    return ctx
}

const pushDelta = (
    stream: ControlledExecutionStream,
    sequence: number,
    text: string,
    messageId: string = CAPTURED_MESSAGE_ID_A,
) =>
    stream.push(
        makeExecutionEvent(stream.executionId, sequence, {
            type: 'message_delta',
            messageId,
            text,
        }),
    )

const pushCompleted = (
    stream: ControlledExecutionStream,
    sequence: number,
    text: string,
    messageId: string,
) =>
    stream.push(
        makeExecutionEvent(stream.executionId, sequence, {
            type: 'message_completed',
            messageId,
            text,
        }),
    )

describe('AIChatLogic stream lifecycle (stop vs view cleanup)', () => {
    it.each<{ label: string; streamShape: StreamResponseShape }>([
        { label: 'AsyncIterableIterator', streamShape: 'iterator' },
        {
            label: 'WebExtensionRpcTransport AsyncIterable without own next()',
            streamShape: 'web-extension-iterable',
        },
    ])(
        'cancels actual provider execution once on stopStream, keeps partial reply/reasoning, and interrupts waits ($label)',
        async ({ streamShape }) => {
            const ctx = await setupChatTest({ streamShape })
            const sendPromise = ctx.sendSteveJobsPrompt(1)
            const start = await ctx.pendingStarts.next()
            const stream = await ctx.streams.next()

            expect(ctx.startRequests).toHaveLength(1)
            expect(stream.executionId).toBe(start.actualExecutionId)
            expect(stream.executionId).toBe(CAPTURED_EXECUTION_IDS[0])
            expect(stream.executionId).not.toBe(
                ctx.startRequests[0]?.executionId,
            )
            expect(stream.signal).toBeInstanceOf(AbortSignal)
            expect(stream.signal?.aborted).toBe(false)
            expect(Symbol.asyncIterator in stream.returned).toBe(true)
            expect('next' in stream.returned).toBe(streamShape === 'iterator')

            stream.push(
                makeExecutionEvent(stream.executionId, 1, {
                    type: 'reasoning_delta',
                    messageId: CAPTURED_MESSAGE_ID_A,
                    text: CAPTURED_REASONING_TEXT,
                }),
            )
            pushDelta(stream, 2, STEVE_JOBS_PARTIAL_BULLET)
            await ctx.waitForPartialMarkdown()

            // Explicit Stop twice cancels the actual provider ID only once and settles immediately.
            await ctx.logic.stopStream({ preservePartialResponse: true })
            await ctx.logic.stopStream({ preservePartialResponse: true })
            await expect(sendPromise).resolves.toBeUndefined()

            expect(ctx.cancelledExecutionIds).toEqual([start.actualExecutionId])
            expect(stream.signal?.aborted).toBe(true)
            expect(stream.returnCalls).toBe(1)
            expect(ctx.logic.state).toMatchObject({
                isStreaming: false,
                loadState: 'success',
                streamingMarkdown: null,
                streamingReasoning: null,
            })

            const assistant = ctx.logic.state.messages.find(
                (m) => m.llmMessage?.role === 'assistant' && !m.error,
            )
            expect(assistant?.llmMessage?.content).toBe(
                STEVE_JOBS_PARTIAL_BULLET,
            )
            expect(
                ctx.logic.state.reasoningByMessageId[
                    String(assistant?.id ?? '')
                ],
            ).toBe(CAPTURED_REASONING_TEXT)
            expect(
                ctx.logic.state.messages.some(
                    (m) => m.error === 'Response stopped',
                ),
            ).toBe(true)
            expect(ctx.capturedErrors).toEqual([])
            expect(ctx.uiErrors).toEqual([])
        },
    )

    it.each([
        {
            label: 'cancels actual provider execution once on stopStream while startExecution is in flight',
            mode: 'explicit-stop',
        },
        {
            label: 'leaves in-flight startExecution running on view cleanup without cancelling or opening a stream',
            mode: 'view-cleanup',
        },
    ] as const)('$label', async ({ mode }) => {
        const ctx = await setupChatTest({ deferStartExecution: true })
        const sendPromise = ctx.sendSteveJobsPrompt(1)
        const pendingStart = await ctx.pendingStarts.next()

        expect(pendingStart.argCount).toBe(1)
        expect(pendingStart.rpcOptions?.signal).toBeUndefined()
        expect(pendingStart.actualExecutionId).not.toBe(
            pendingStart.request.executionId,
        )

        if (mode === 'explicit-stop') {
            await ctx.logic.stopStream({ preservePartialResponse: true })
            await ctx.logic.stopStream({ preservePartialResponse: true })
        } else {
            await ctx.logic.cleanup()
        }
        expect(ctx.cancelledExecutionIds).toEqual([])

        pendingStart.resolve(
            buildExecution(
                pendingStart.request,
                pendingStart.actualExecutionId,
            ),
        )
        await expect(sendPromise).resolves.toBeUndefined()

        expect(ctx.streams.items).toHaveLength(0)
        expect(ctx.cancelledExecutionIds).toEqual(
            mode === 'explicit-stop' ? [pendingStart.actualExecutionId] : [],
        )
        if (mode === 'explicit-stop') {
            expect(ctx.logic.state.isStreaming).toBe(false)
            expect(
                ctx.logic.state.messages.some(
                    (m) => m.error === 'Response stopped',
                ),
            ).toBe(true)
        }
        expect(ctx.capturedErrors).toEqual([])
        expect(ctx.uiErrors).toEqual([])
    })

    it('detaches on view cleanup without cancelling and never replays submission on reconnect', async () => {
        const ctx = await setupChatTest()
        const sendPromise = ctx.sendSteveJobsPrompt(1)
        const stream = await ctx.streams.next()
        pushDelta(stream, 1, STEVE_JOBS_PARTIAL_BULLET)
        await ctx.waitForPartialMarkdown()

        await ctx.logic.cleanup()
        await expect(sendPromise).resolves.toBeUndefined()
        expect(stream.signal?.aborted).toBe(true)
        expect(stream.returnCalls).toBe(1)
        expect(ctx.cancelledExecutionIds).toEqual([])
        expect(ctx.capturedErrors).toEqual([])
        expect(ctx.uiErrors).toEqual([])

        await ctx.logic.initialize()
        expect(ctx.startRequests).toHaveLength(1)
        expect(ctx.logic.state.isStreaming).toBe(false)
        expect(ctx.getThreadCalls).toHaveLength(1)

        const messagesAfterReconnect = ctx.logic.state.messages
        pushDelta(stream, 2, STEVE_JOBS_SECOND_BULLET)
        stream.fail(new Error('Late detached socket failure'))
        await Promise.resolve()

        expect(ctx.logic.state.messages).toBe(messagesAfterReconnect)
        expect(ctx.cancelledExecutionIds).toEqual([])
        expect(ctx.capturedErrors).toEqual([])
        expect(ctx.uiErrors).toEqual([])
    })

    it('detaches without cancelling on createNewThread and isolates replacement from late old stream events', async () => {
        const ctx = await setupChatTest({
            streamShape: 'web-extension-iterable',
        })
        const firstSend = ctx.sendSteveJobsPrompt(1)
        const startA = await ctx.pendingStarts.next()
        const streamA = await ctx.streams.next()
        pushDelta(streamA, 1, STEVE_JOBS_PARTIAL_BULLET, CAPTURED_MESSAGE_ID_A)
        await ctx.waitForPartialMarkdown()

        await ctx.logic.createNewThread()
        await expect(firstSend).resolves.toBeUndefined()
        expect(streamA.signal?.aborted).toBe(true)
        expect(streamA.returnCalls).toBe(1)
        expect(ctx.cancelledExecutionIds).toEqual([])

        const secondSend = ctx.sendSteveJobsPrompt(1)
        const startB = await ctx.pendingStarts.next()
        const streamB = await ctx.streams.next()
        expect(startB.actualExecutionId).not.toBe(startA.actualExecutionId)
        expect(streamB.executionId).toBe(startB.actualExecutionId)
        expect(streamB.executionId).toBe(CAPTURED_EXECUTION_IDS[1])
        expect(streamB.signal?.aborted).toBe(false)
        pushDelta(streamB, 1, STEVE_JOBS_PARTIAL_BULLET, CAPTURED_MESSAGE_ID_B)
        await ctx.waitForPartialMarkdown()

        pushCompleted(
            streamA,
            2,
            STEVE_JOBS_SECOND_BULLET,
            CAPTURED_MESSAGE_ID_A,
        )
        streamA.fail(new Error('Late stream A error'))
        await Promise.resolve()

        expect(ctx.logic.state.isStreaming).toBe(true)
        expect(ctx.logic.state.run?.id).toBe(startB.actualExecutionId)
        expect(ctx.cancelledExecutionIds).toEqual([])
        expect(ctx.capturedErrors).toEqual([])

        pushCompleted(
            streamB,
            2,
            steveJobsDConferenceLocalhostAssistantContent,
            CAPTURED_MESSAGE_ID_B,
        )
        await expect(secondSend).resolves.toBeUndefined()

        const finalAssistant = ctx.logic.state.messages.find(
            (m) => m.llmMessage?.role === 'assistant',
        )
        expect(finalAssistant?.llmMessage?.content).toBe(
            steveJobsDConferenceLocalhostAssistantContent,
        )
        expect(ctx.cancelledExecutionIds).toEqual([])
        expect(ctx.capturedErrors).toEqual([])
    })

    it('cancels only the stopped old execution when its startExecution resolves after a replacement starts', async () => {
        const ctx = await setupChatTest({ deferStartExecution: true })
        const firstSend = ctx.sendSteveJobsPrompt(1)
        const startA = await ctx.pendingStarts.next()

        await ctx.logic.stopStream()
        expect(ctx.logic.state.isStreaming).toBe(false)

        const secondSend = ctx.sendSteveJobsPrompt(3)
        const startB = await ctx.pendingStarts.next()
        expect(startB.actualExecutionId).not.toBe(startA.actualExecutionId)
        startB.resolve(buildExecution(startB.request, startB.actualExecutionId))
        const streamB = await ctx.streams.next()
        expect(streamB.executionId).toBe(startB.actualExecutionId)

        startA.resolve(buildExecution(startA.request, startA.actualExecutionId))
        await expect(firstSend).resolves.toBeUndefined()

        expect(ctx.cancelledExecutionIds).toEqual([startA.actualExecutionId])
        expect(ctx.logic.state.isStreaming).toBe(true)
        expect(ctx.logic.state.run?.id).toBe(startB.actualExecutionId)

        pushCompleted(
            streamB,
            1,
            steveJobsDConferenceLocalhostAssistantContent,
            CAPTURED_MESSAGE_ID_B,
        )
        await expect(secondSend).resolves.toBeUndefined()
        expect(ctx.cancelledExecutionIds).toEqual([startA.actualExecutionId])
        expect(ctx.capturedErrors).toEqual([])
    })

    it('captures active stream failures while preserving partial replies', async () => {
        const ctx = await setupChatTest()
        const sendPromise = ctx.sendSteveJobsPrompt(1)
        const stream = await ctx.streams.next()
        pushDelta(stream, 1, STEVE_JOBS_PARTIAL_BULLET)
        await ctx.waitForPartialMarkdown()

        const streamFailure = new Error('Provider stream disconnected')
        stream.fail(streamFailure)
        await expect(sendPromise).resolves.toBeUndefined()

        expect(ctx.logic.state.isStreaming).toBe(false)
        expect(ctx.logic.state.loadState).toBe('error')
        expect(
            ctx.logic.state.messages.some(
                (m) =>
                    m.llmMessage?.role === 'assistant' &&
                    m.llmMessage.content === STEVE_JOBS_PARTIAL_BULLET,
            ),
        ).toBe(true)
        expect(
            ctx.logic.state.messages.some(
                (m) => m.error === 'Provider stream disconnected',
            ),
        ).toBe(true)
        expect(ctx.capturedErrors).toEqual([
            {
                type: 'captureError',
                error: streamFailure,
                options: {
                    context: 'AI chat streaming response failed',
                    errorClass: 'red',
                },
            },
        ])
    })

    it('captures cancelExecution and stream shutdown errors on explicit stopStream without unhandled rejections', async () => {
        const cancelError = new Error('Provider cancel endpoint returned 503')
        const shutdownError = new Error('Stream iterator shutdown failed')
        const ctx = await setupChatTest({
            cancelExecutionError: cancelError,
            streamReturnError: shutdownError,
        })

        const sendPromise = ctx.sendSteveJobsPrompt(1)
        const start = await ctx.pendingStarts.next()
        const stream = await ctx.streams.next()
        pushDelta(stream, 1, STEVE_JOBS_PARTIAL_BULLET)
        await ctx.waitForPartialMarkdown()

        await expect(
            ctx.logic.stopStream({ preservePartialResponse: true }),
        ).resolves.toBeUndefined()
        await expect(sendPromise).resolves.toBeUndefined()
        await ctx.waitForCapturedErrors(2)

        expect(ctx.cancelledExecutionIds).toEqual([start.actualExecutionId])
        expect(ctx.capturedErrors).toHaveLength(2)
        expect(ctx.capturedErrors).toEqual(
            expect.arrayContaining([
                {
                    type: 'captureError',
                    error: shutdownError,
                    options: {
                        context: 'AI chat stream shutdown failed',
                        errorClass: 'yellow',
                    },
                },
                {
                    type: 'captureError',
                    error: cancelError,
                    options: {
                        context: 'AI chat execution cancellation failed',
                        errorClass: 'red',
                    },
                },
            ]),
        )
        expect(ctx.uiErrors).toContain(
            'Failed to stop AI chat response: Provider cancel endpoint returned 503',
        )
    })

    it('never attaches the view signal to durable reference preparation and keeps saveThread durable across view cleanup', async () => {
        const ctx = await setupChatTest({ deferPrepareReferences: true })
        const sendPromise = ctx.sendSteveJobsPrompt(1)
        const pendingPreparation = await ctx.pendingPreparations.next()
        expect(pendingPreparation.rpcOptions?.signal).toBeUndefined()

        const persistence = createRecordingThreadPersistence()
        const savePromise = persistence.plugin.saveThread(
            persistence.threadToSave,
            false,
        )
        await persistence.persistStateEntered.promise

        await ctx.logic.cleanup()
        expect(pendingPreparation.rpcContextSignal?.aborted).toBe(false)

        pendingPreparation.resolve(ctx.defaultPreparationOutput)
        await expect(sendPromise).resolves.toBeUndefined()
        expect(ctx.startRequests).toHaveLength(0)
        expect(ctx.cancelledExecutionIds).toEqual([])

        persistence.persistStateGate.resolve()
        const saved = await savePromise
        expect(saved).toEqual({
            id: STEVE_JOBS_D_CONFERENCE_LOCALHOST_THREAD_ID,
        })
        expect(saved.selectorContentId).toBeUndefined()
        expect(persistence.operations).toEqual([
            'persistThreadState',
            'persistThreadMessages',
            'clearThreadRelationships',
            'upsertRelationships',
        ])
        expect(persistence.relationships).toEqual(
            [
                steveJobsDConferenceLocalhostYoutubeEntity.id,
                'c800081d-1aad-5503-aad2-4b5f82bcd7a9',
                '8aef5012-ce21-5ce7-855b-d361345b5657',
                '40b0655a-e112-57fd-9b13-cbd4b7032cdd',
                'f9b12e4c-298f-5fb6-983f-a97a8a6807ed',
                'eaae1137-c2a7-53c4-af41-b412772c7a92',
                '8df6def7-cce4-5de6-8401-9b1554a66b7a',
                '461d95aa-8ac0-52a6-8cd3-e30fa3ac1d42',
                '58c755e9-3910-5676-97e2-95c31be1ecbc',
            ].map((targetId) => ({
                source_id: STEVE_JOBS_D_CONFERENCE_LOCALHOST_THREAD_ID,
                target_id: targetId,
                relationship_type: 'reference',
            })),
        )
        expect(ctx.capturedErrors).toEqual([])
    })
})
