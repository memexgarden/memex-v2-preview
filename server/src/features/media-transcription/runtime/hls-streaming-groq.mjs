import { Effect, Fiber, Queue, Semaphore } from 'effect'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { findSegmentWindowForRange } from './hls-playlist.mjs'
import {
    clipSegmentsToRange,
    mergeSectionTranscriptions,
} from './groq-section-merge.mjs'
import {
    SECTION_MAX_DURATION_MS,
    createStreamingSectionPlanner,
} from './groq-section-planner.mjs'
import { createAdaptiveGroqUploader } from './groq-upload-pool.mjs'
import {
    prepareHlsSegmentFilesEffect,
    remuxLocalSegmentsToM4aEffect,
    spawnHlsSilenceDecoder,
    tryShortHlsSinglePassEffect,
} from './hls-section-remux.mjs'
import {
    createHlsStreamCoordinator,
    downloadHlsSegmentsStreamEffect,
    feedHlsSilenceDecoderEffect,
} from './hls-stream-coordinator.mjs'

function tryPromise(tryFn) {
    return Effect.tryPromise({
        try: tryFn,
        catch: (error) => error,
    })
}

function runHlsSectionEffect({
    coordinator,
    effectiveUploadBudgetBytes,
    getOpenSectionStartMs,
    groqUploader,
    initLocalNameBySource,
    isFixture,
    localSegmentNames,
    logStage,
    offsetSegments,
    onChunkTranscription,
    remuxSemaphore,
    requestId,
    runFfmpegCommandWithTimeout,
    runGroqSection,
    section,
    sectionResults,
    segmentWindow,
    tempDir,
}) {
    return Effect.gen(function* () {
        let remuxStartedAt = Date.now()
        const chunkBuffer = yield* Effect.gen(function* () {
            for (
                let idx = segmentWindow.startIndex;
                idx <= segmentWindow.endIndex;
                idx += 1
            ) {
                yield* coordinator.waitForSegmentEffect(idx)
            }

            const relativeStartMs = Math.max(
                0,
                section.clipStartMs - segmentWindow.playlistStartMs,
            )
            const clipDurationMs = Math.max(
                100,
                section.clipEndMs - section.clipStartMs,
            )
            remuxStartedAt = Date.now()
            return yield* remuxSemaphore.withPermit(
                Effect.gen(function* () {
                    const fatal = coordinator.getFatalError()
                    if (fatal) return yield* Effect.fail(fatal)
                    return yield* remuxLocalSegmentsToM4aEffect({
                        clipDurationMs,
                        directory: tempDir,
                        initLocalNameBySource,
                        isFixture,
                        localSegmentNames,
                        mediaSequence: segmentWindow.startIndex,
                        outputName: `section-${section.sectionIndex}.m4a`,
                        playlistName: `section-${section.sectionIndex}.m3u8`,
                        relativeStartMs,
                        requestId,
                        runFfmpegCommandWithTimeout,
                        segmentWindow,
                    })
                }),
            )
        }).pipe(
            Effect.ensuring(
                coordinator.releaseActiveRemuxEffect(
                    section.sectionIndex,
                    getOpenSectionStartMs,
                ),
            ),
        )
        const remuxDurationMs = Date.now() - remuxStartedAt

        if (chunkBuffer.length > effectiveUploadBudgetBytes) {
            return yield* Effect.fail(
                new Error(
                    `HLS section ${section.sectionIndex} exceeded upload budget (${chunkBuffer.length} > ${effectiveUploadBudgetBytes})`,
                ),
            )
        }

        const uploadStartedAt = Date.now()
        const response = yield* tryPromise(() =>
            groqUploader.enqueue(({ onBackpressure }) =>
                runGroqSection({
                    audioBuffer: chunkBuffer,
                    includeWordTimestamps: true,
                    onBackpressure,
                    section,
                }),
            ),
        )
        const uploadDurationMs = Date.now() - uploadStartedAt
        sectionResults.set(section.sectionIndex, { section, response })

        logStage(requestId, 'Completed HLS section transcription', {
            actualOutputBytes: chunkBuffer.length,
            cutReason: section.cutReason,
            endMs: section.endMs,
            remuxDurationMs,
            sectionIndex: section.sectionIndex,
            startMs: section.startMs,
            uploadDurationMs,
        })

        if (typeof onChunkTranscription === 'function') {
            const globalSegments = offsetSegments(
                response.segments,
                section.clipStartMs / 1000,
            )
            yield* tryPromise(() =>
                Promise.resolve(
                    onChunkTranscription({
                        chunkIndex: section.sectionIndex,
                        contentType: 'audio/mp4',
                        cutReason: section.cutReason,
                        endMs: section.endMs,
                        fileName: `section-${section.sectionIndex}.m4a`,
                        response,
                        segments: clipSegmentsToRange(
                            globalSegments,
                            section.startMs / 1000,
                            section.endMs / 1000,
                        ),
                        source: 'groq',
                        startMs: section.startMs,
                    }),
                ),
            )
        }
    }).pipe(
        Effect.tapError((error) => Effect.sync(() => coordinator.fail(error))),
    )
}

export function transcribeHlsStreamWithGroqEffect({
    downloadConcurrency,
    effectiveUploadBudgetBytes,
    forceChunking = false,
    isFixtureFileUrl,
    logStage,
    logSummary,
    mediaDurationMs,
    mediaPlaylistUrl,
    normalizeMissingAudioStreamError,
    offsetSegments,
    onChunkPlan = null,
    onChunkTranscription = null,
    remuxMaxConcurrency,
    requestId,
    resolveFfmpegBin,
    runFfmpegCommandWithTimeout,
    segmentDownloads,
    segmentEntries,
    segmentTimeoutMs,
    silenceMinDurationSeconds,
    silenceThresholdDb,
    startedAt = Date.now(),
    transcribeSectionAudio,
    uploadMaxConcurrency,
    uploadMinConcurrency,
}) {
    return Effect.acquireUseRelease(
        tryPromise(() => mkdtemp(join(tmpdir(), 'memex-hls-stream-'))),
        (tempDir) =>
            Effect.gen(function* () {
                const isFixture = isFixtureFileUrl(mediaPlaylistUrl)
                const stats = { groq429Count: 0, groqRetryCount: 0 }

                const runGroqSection = ({
                    audioBuffer,
                    includeWordTimestamps,
                    onBackpressure,
                    section,
                }) =>
                    transcribeSectionAudio({
                        audioBuffer,
                        chunkIndex: section.sectionIndex,
                        contentType: 'audio/mp4',
                        fileName: `section-${section.sectionIndex}.m4a`,
                        includeWordTimestamps,
                        onBackpressure,
                        onRetry: ({ status }) => {
                            stats.groqRetryCount += 1
                            if (status === 429) stats.groq429Count += 1
                        },
                    })

                if (
                    !forceChunking &&
                    mediaDurationMs <= SECTION_MAX_DURATION_MS
                ) {
                    const singlePassResult =
                        yield* tryShortHlsSinglePassEffect({
                            effectiveUploadBudgetBytes,
                            isFixture,
                            logSummary,
                            mediaDurationMs,
                            onChunkPlan,
                            onChunkTranscription,
                            requestId,
                            runFfmpegCommandWithTimeout,
                            runGroqSection,
                            segmentDownloads,
                            segmentEntries,
                            segmentTimeoutMs,
                            startedAt,
                            stats,
                            tempDir,
                        })
                    if (singlePassResult) return singlePassResult
                }

                const abortController = new AbortController()
                const downloadStartedAt = Date.now()
                const {
                    downloaded,
                    initBufferBySource,
                    initLocalNameBySource,
                    localSegmentNames,
                    localSegmentPaths,
                } = yield* prepareHlsSegmentFilesEffect({
                    abortSignal: abortController.signal,
                    isFixture,
                    segmentDownloads,
                    segmentEntries,
                    segmentTimeoutMs,
                    tempDir,
                })

                const coordinator = createHlsStreamCoordinator({
                    abortController,
                    downloadConcurrency,
                    downloadStartedAt,
                    downloaded,
                    isFixture,
                    localSegmentPaths,
                    logStage,
                    requestId,
                    segmentEntries,
                })

                const remuxSemaphore = yield* Semaphore.make(
                    Math.max(1, remuxMaxConcurrency),
                )
                const groqUploader = createAdaptiveGroqUploader({
                    maxConcurrency: uploadMaxConcurrency,
                    minConcurrency: uploadMinConcurrency,
                    onConcurrencyChange: ({
                        currentConcurrency,
                        previousConcurrency,
                        reason,
                    }) => {
                        logStage(
                            requestId,
                            reason === 'backpressure'
                                ? 'Reduced HLS upload concurrency after Groq backpressure'
                                : 'Recovered HLS upload concurrency after successful sections',
                            { currentConcurrency, previousConcurrency },
                        )
                    },
                    signal: abortController.signal,
                })

                const sectionResults = new Map()
                const sectionQueue = yield* Queue.unbounded()
                let planner = null
                const getOpenSectionStartMs = () =>
                    planner ? planner.getCurrentSectionStartMs() : null

                const sectionDispatcherFiber = yield* Effect.forkChild(
                    Effect.gen(function* () {
                        const sectionFibers = []
                        while (true) {
                            const item = yield* Queue.take(sectionQueue)
                            if (item === null) break
                            const fiber = yield* Effect.forkChild(
                                runHlsSectionEffect({
                                    coordinator,
                                    effectiveUploadBudgetBytes,
                                    getOpenSectionStartMs,
                                    groqUploader,
                                    initLocalNameBySource,
                                    isFixture,
                                    localSegmentNames,
                                    logStage,
                                    offsetSegments,
                                    onChunkTranscription,
                                    remuxSemaphore,
                                    requestId,
                                    runFfmpegCommandWithTimeout,
                                    runGroqSection,
                                    section: item.section,
                                    sectionResults,
                                    segmentWindow: item.segmentWindow,
                                    tempDir,
                                }),
                            )
                            sectionFibers.push(fiber)
                        }
                        if (sectionFibers.length > 0) {
                            yield* Fiber.awaitAll(sectionFibers)
                        }
                    }),
                )

                planner = createStreamingSectionPlanner({
                    mediaDurationMs,
                    onSection: (section) => {
                        if (abortController.signal.aborted) return
                        if (section.sectionIndex === 0) {
                            onChunkPlan?.({ chunkCount: null, mediaDurationMs })
                        }
                        const segmentWindow = findSegmentWindowForRange(
                            segmentEntries,
                            section.clipStartMs,
                            section.clipEndMs,
                        )
                        // Register before the planner advances so segment
                        // cleanup cannot unlink files this section still needs.
                        coordinator.trackActiveRemux(
                            section.sectionIndex,
                            segmentWindow.startIndex,
                        )
                        Queue.offerUnsafe(sectionQueue, {
                            section,
                            segmentWindow,
                        })
                    },
                })

                const decoder = spawnHlsSilenceDecoder({
                    abortSignal: abortController.signal,
                    mediaPlaylistUrl,
                    normalizeMissingAudioStreamError,
                    onFail: coordinator.fail,
                    onProgressMs: (ms) => planner.advanceTime(ms),
                    onSilenceEvent: (event) => planner.onSilenceEvent(event),
                    resolveFfmpegBin,
                    silenceMinDurationSeconds,
                    silenceThresholdDb,
                })

                const downloadAllEffect = downloadHlsSegmentsStreamEffect({
                    abortController,
                    coordinator,
                    isFixture,
                    localSegmentPaths,
                    segmentDownloads,
                    segmentEntries,
                    segmentTimeoutMs,
                })
                const feedDecoderEffect = feedHlsSilenceDecoderEffect({
                    abortController,
                    coordinator,
                    decoder,
                    getOpenSectionStartMs,
                    initBufferBySource,
                    localSegmentPaths,
                    segmentEntries,
                })
                const decoderClosedEffect = decoder.closedEffect.pipe(
                    Effect.catch((error) =>
                        Effect.sync(() => coordinator.fail(error)),
                    ),
                )

                yield* Effect.gen(function* () {
                    yield* Effect.all(
                        [
                            downloadAllEffect,
                            feedDecoderEffect,
                            decoderClosedEffect,
                        ],
                        { concurrency: 'unbounded', discard: true },
                    )

                    if (!coordinator.getFatalError()) {
                        planner.finish(mediaDurationMs)
                        onChunkPlan?.({
                            chunkCount: planner.getSectionCount(),
                            mediaDurationMs,
                        })
                    }

                    yield* Queue.offer(sectionQueue, null)
                    yield* Fiber.await(sectionDispatcherFiber)
                }).pipe(
                    Effect.onInterrupt(() =>
                        Effect.sync(() =>
                            coordinator.fail(
                                new Error(
                                    'HLS streaming transcription interrupted',
                                ),
                            ),
                        ),
                    ),
                )

                const fatalError = coordinator.getFatalError()
                if (fatalError) return yield* Effect.fail(fatalError)

                const orderedSections = [...sectionResults.entries()]
                    .sort(([leftIndex], [rightIndex]) => leftIndex - rightIndex)
                    .map(([, item]) => item)
                if (orderedSections.length === 0) {
                    return yield* Effect.fail(
                        new Error(
                            'HLS transcription produced no section outputs',
                        ),
                    )
                }

                const merged = mergeSectionTranscriptions(
                    orderedSections,
                    mediaDurationMs,
                )
                const totalMs = Date.now() - startedAt
                const downloadFinishedAt = coordinator.getDownloadFinishedAt()
                const downloadMs =
                    downloadFinishedAt != null
                        ? Math.max(0, downloadFinishedAt - downloadStartedAt)
                        : 0
                const transcriptionMs =
                    groqUploader.getTranscriptionDurationMs()

                logStage(requestId, 'Completed HLS streaming transcription', {
                    downloadMs,
                    groq429Count: stats.groq429Count,
                    groqRetryCount: stats.groqRetryCount,
                    mediaDurationMs,
                    sectionCount: orderedSections.length,
                    segmentCount: merged.segments.length,
                    totalMs,
                    transcriptionMs,
                })
                logSummary({
                    downloadMs,
                    groq429Count: stats.groq429Count,
                    groqRetryCount: stats.groqRetryCount,
                    mediaDurationMs,
                    requestId,
                    sectionCount: orderedSections.length,
                    source: 'hls',
                    totalMs,
                    transcriptionMs,
                })

                return merged
            }),
        (tempDir) =>
            Effect.promise(() => rm(tempDir, { recursive: true, force: true })),
    )
}

// Promise boundary for the legacy Promise-based caller in server.mjs.
export function transcribeHlsStreamWithGroq(params) {
    return Effect.runPromise(transcribeHlsStreamWithGroqEffect(params))
}
