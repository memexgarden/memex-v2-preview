import { Deferred, Effect, Exit, Fiber } from 'effect'
import { readFile, unlink } from 'node:fs/promises'
import { SECTION_OVERLAP_MS } from './groq-section-planner.mjs'
import { writeToStreamEffect } from './hls-section-remux.mjs'
import { downloadHlsSegmentToFileEffect } from './hls-segment-download.mjs'

function tryPromise(tryFn) {
    return Effect.tryPromise({
        try: tryFn,
        catch: (error) => error,
    })
}

function findSegmentIndexAtMs(segmentEntries, targetMs) {
    if (targetMs <= 0) return 0
    const idx = segmentEntries.findIndex((entry) => entry.endMs > targetMs)
    return idx === -1 ? segmentEntries.length - 1 : idx
}

export function createHlsStreamCoordinator({
    abortController,
    downloadConcurrency,
    downloadStartedAt,
    downloaded,
    isFixture,
    localSegmentPaths,
    logStage,
    requestId,
    segmentEntries,
}) {
    const segmentCount = segmentEntries.length
    const deleted = new Uint8Array(segmentCount)
    const segmentDeferreds = new Map()
    const lookaheadWaiters = []
    const activeRemuxMinSegmentIndices = new Map()
    const maxLookahead = Math.max(downloadConcurrency * 3, 250)

    let fatalError = null
    let downloadFinishedAt = isFixture ? downloadStartedAt : null
    let downloadedCount = isFixture ? segmentCount : 0
    let nextToDecode = 0
    let deletedUpTo = 0

    const fail = (error) => {
        if (fatalError) return
        fatalError = error
        abortController.abort(error)
        for (const deferred of segmentDeferreds.values()) {
            Deferred.doneUnsafe(deferred, Exit.fail(error))
        }
        segmentDeferreds.clear()
        while (lookaheadWaiters.length > 0) {
            Deferred.doneUnsafe(
                lookaheadWaiters.shift().deferred,
                Exit.fail(error),
            )
        }
    }

    const waitForSegmentEffect = (index) =>
        Effect.gen(function* () {
            if (fatalError) return yield* Effect.fail(fatalError)
            if (downloaded[index]) return
            let deferred = segmentDeferreds.get(index)
            if (!deferred) {
                deferred = yield* Deferred.make()
                segmentDeferreds.set(index, deferred)
            }
            yield* Deferred.await(deferred)
        })

    const markSegmentDownloaded = (index) => {
        downloaded[index] = 1
        downloadedCount += 1
        if (downloadedCount === segmentCount) {
            downloadFinishedAt = Date.now()
            logStage(requestId, 'Completed HLS segment downloads', {
                downloadDurationMs: downloadFinishedAt - downloadStartedAt,
                segmentCount,
            })
        }
        const deferred = segmentDeferreds.get(index)
        if (deferred) {
            segmentDeferreds.delete(index)
            Deferred.doneUnsafe(deferred, Exit.void)
        }
    }

    const wakeLookahead = () => {
        while (
            lookaheadWaiters.length > 0 &&
            lookaheadWaiters[0].index - nextToDecode < maxLookahead
        ) {
            Deferred.doneUnsafe(lookaheadWaiters.shift().deferred, Exit.void)
        }
    }

    const waitForLookaheadEffect = (index) =>
        Effect.gen(function* () {
            if (fatalError) return yield* Effect.fail(fatalError)
            if (index - nextToDecode < maxLookahead) return
            const deferred = yield* Deferred.make()
            lookaheadWaiters.push({ index, deferred })
            yield* Deferred.await(deferred)
        })

    const cleanupConsumedSegmentsEffect = (getOpenSectionStartMs) =>
        Effect.gen(function* () {
            if (isFixture) return
            const openSectionStartMs = getOpenSectionStartMs?.()
            const openSectionMinIdx =
                openSectionStartMs != null
                    ? findSegmentIndexAtMs(
                          segmentEntries,
                          Math.max(0, openSectionStartMs - SECTION_OVERLAP_MS),
                      )
                    : 0
            let safeUpTo = Math.min(nextToDecode, openSectionMinIdx)
            for (const minIdx of activeRemuxMinSegmentIndices.values()) {
                if (minIdx < safeUpTo) safeUpTo = minIdx
            }
            const pathsToDelete = []
            while (deletedUpTo < safeUpTo) {
                if (downloaded[deletedUpTo] && !deleted[deletedUpTo]) {
                    deleted[deletedUpTo] = 1
                    pathsToDelete.push(localSegmentPaths[deletedUpTo])
                }
                deletedUpTo += 1
            }
            if (pathsToDelete.length === 0) return
            yield* Effect.forEach(
                pathsToDelete,
                (path) => Effect.ignore(tryPromise(() => unlink(path))),
                { concurrency: 'unbounded', discard: true },
            )
        })

    return {
        advanceDecodedSegment(nextIndex) {
            nextToDecode = nextIndex
            wakeLookahead()
        },
        cleanupConsumedSegmentsEffect,
        fail,
        getDownloadFinishedAt() {
            return downloadFinishedAt
        },
        getFatalError() {
            return fatalError
        },
        markSegmentDownloaded,
        releaseActiveRemuxEffect(sectionIndex, getOpenSectionStartMs) {
            return Effect.gen(function* () {
                activeRemuxMinSegmentIndices.delete(sectionIndex)
                yield* cleanupConsumedSegmentsEffect(getOpenSectionStartMs)
            })
        },
        trackActiveRemux(sectionIndex, minSegmentIndex) {
            activeRemuxMinSegmentIndices.set(sectionIndex, minSegmentIndex)
        },
        waitForLookaheadEffect,
        waitForSegmentEffect,
    }
}

export function downloadHlsSegmentsStreamEffect({
    abortController,
    coordinator,
    isFixture,
    localSegmentPaths,
    segmentDownloads,
    segmentEntries,
    segmentTimeoutMs,
}) {
    if (isFixture) return Effect.void
    return Effect.gen(function* () {
        const downloadFibers = []
        for (let i = 0; i < segmentEntries.length; i += 1) {
            const ready = yield* Effect.exit(
                coordinator.waitForLookaheadEffect(i),
            )
            if (Exit.isFailure(ready) || abortController.signal.aborted) {
                break
            }
            const entry = segmentEntries[i]
            const fiber = yield* Effect.forkChild(
                segmentDownloads.runInQueue
                    .runEffect(
                        downloadHlsSegmentToFileEffect({
                            byteRange: entry.byteRange ?? null,
                            fetchRemote: segmentDownloads.fetchRemote,
                            path: localSegmentPaths[i],
                            signal: abortController.signal,
                            timeoutMs: segmentTimeoutMs,
                            url: entry.url,
                        }),
                        abortController.signal,
                    )
                    .pipe(
                        Effect.tap(() =>
                            Effect.sync(() =>
                                coordinator.markSegmentDownloaded(i),
                            ),
                        ),
                        Effect.catch((error) =>
                            Effect.sync(() => coordinator.fail(error)),
                        ),
                    ),
            )
            downloadFibers.push(fiber)
        }
        if (downloadFibers.length > 0) {
            yield* Fiber.awaitAll(downloadFibers)
        }
    })
}

export function feedHlsSilenceDecoderEffect({
    abortController,
    coordinator,
    decoder,
    getOpenSectionStartMs,
    initBufferBySource,
    localSegmentPaths,
    segmentEntries,
}) {
    return Effect.gen(function* () {
        let lastInitPiped = null
        for (let i = 0; i < segmentEntries.length; i += 1) {
            yield* coordinator.waitForSegmentEffect(i)
            if (abortController.signal.aborted) break
            const initSeg = segmentEntries[i].initSegment ?? null
            if (initSeg && initSeg !== lastInitPiped) {
                const initBuf = initBufferBySource.get(initSeg)
                if (initBuf) {
                    yield* writeToStreamEffect(
                        decoder.stdin,
                        initBuf,
                        abortController.signal,
                    )
                }
                lastInitPiped = initSeg
            }
            const segmentBuffer = yield* tryPromise(() =>
                readFile(localSegmentPaths[i]),
            )
            yield* writeToStreamEffect(
                decoder.stdin,
                segmentBuffer,
                abortController.signal,
            )
            coordinator.advanceDecodedSegment(i + 1)
            yield* coordinator.cleanupConsumedSegmentsEffect(
                getOpenSectionStartMs,
            )
        }
        if (!decoder.stdin.destroyed && !decoder.stdin.writableEnded) {
            decoder.stdin.end()
        }
    }).pipe(
        Effect.catch((error) =>
            Effect.sync(() => {
                if (!abortController.signal.aborted) {
                    coordinator.fail(error)
                }
            }),
        ),
    )
}
