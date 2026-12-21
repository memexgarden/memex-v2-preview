import { Duration, Effect, Schedule, Semaphore } from 'effect'
import { createWriteStream } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { buildSubsetHlsPlaylistContents } from './hls-playlist.mjs'

// The CDN now and then closes a connection mid-segment; one request downloads
// thousands of segments, so a dropped one is tried again before the part fails.
const SEGMENT_DOWNLOAD_MAX_ATTEMPTS = 3
const SEGMENT_RETRY_DELAY_MS = 250

function tryPromise(tryFn) {
    return Effect.tryPromise({
        try: tryFn,
        catch: (error) => error,
    })
}

function waitForAbortEffect(signal) {
    return Effect.callback((resume) => {
        if (signal.aborted) {
            resume(Effect.fail(signal.reason))
            return
        }
        const onAbort = () => resume(Effect.fail(signal.reason))
        signal.addEventListener('abort', onAbort, { once: true })
        return Effect.sync(() => {
            signal.removeEventListener('abort', onAbort)
        })
    })
}

// A refilling queue: when a download finishes, its slot goes straight to the
// next waiting one, so `maxConcurrency` downloads stay in flight until the
// queue is empty. A waiting task whose signal aborts leaves the queue without
// taking a slot.
export function createConcurrencyLimiter(maxConcurrency) {
    const semaphore = Semaphore.makeUnsafe(maxConcurrency)

    function runEffect(effect, signal) {
        if (signal?.aborted) {
            return Effect.fail(signal.reason)
        }
        const guarded = semaphore.withPermit(effect)
        return signal
            ? Effect.raceFirst(guarded, waitForAbortEffect(signal))
            : guarded
    }

    function runInQueue(task, signal) {
        return Effect.runPromise(
            runEffect(
                tryPromise(() => task()),
                signal,
            ),
        )
    }

    runInQueue.runEffect = runEffect
    return runInQueue
}

export function localSegmentName(prefix, index, url) {
    const extension =
        /\.([a-z0-9]{1,5})$/i.exec(new URL(url).pathname)?.[1] ?? 'ts'
    return `${prefix}-${index}.${extension.toLowerCase()}`
}

function downloadSegmentOnceEffect({
    byteRange,
    fetchRemote,
    path,
    signal,
    timeoutMs,
    url,
}) {
    return Effect.gen(function* () {
        const { response } = yield* Effect.tryPromise({
            try: (effectSignal) =>
                fetchRemote(url, {
                    headers: byteRange
                        ? {
                              range: `bytes=${byteRange.offset}-${byteRange.offset + byteRange.length - 1}`,
                          }
                        : undefined,
                    signal: AbortSignal.any([
                        signal,
                        effectSignal,
                        AbortSignal.timeout(timeoutMs),
                    ]),
                }),
            catch: (error) => error,
        })
        if (
            !response.ok ||
            !response.body ||
            (byteRange && response.status !== 206)
        ) {
            yield* Effect.ignore(tryPromise(() => response.body?.cancel()))
            return yield* Effect.fail(
                Object.assign(
                    new Error(
                        `HLS segment download failed (${response.status})`,
                    ),
                    { status: response.status },
                ),
            )
        }
        yield* Effect.tryPromise({
            try: (effectSignal) =>
                pipeline(
                    Readable.fromWeb(response.body),
                    createWriteStream(path),
                    { signal: AbortSignal.any([signal, effectSignal]) },
                ),
            catch: (error) => error,
        })
    })
}

// A URL the outbound policy blocks carries `statusCode` 422 and is not retried.
function isRetryableSegmentError(error) {
    const status = error?.status ?? error?.statusCode
    return status == null || status === 408 || status === 429 || status >= 500
}

function downloadSegmentEffect(params) {
    if (params.signal.aborted) {
        return Effect.fail(params.signal.reason)
    }
    const retried = downloadSegmentOnceEffect(params).pipe(
        Effect.retry({
            times: SEGMENT_DOWNLOAD_MAX_ATTEMPTS - 1,
            while: (error) =>
                !params.signal.aborted && isRetryableSegmentError(error),
            schedule: Schedule.exponential(
                Duration.millis(SEGMENT_RETRY_DELAY_MS),
            ),
        }),
    )
    return Effect.raceFirst(retried, waitForAbortEffect(params.signal))
}

export function downloadHlsSegmentToFileEffect(params) {
    return downloadSegmentEffect(params)
}

/**
 * Downloads `segments` into `directory` through the request's queue and
 * returns a playlist that names only those local files, so ffmpeg reads from
 * disk instead of fetching each segment over the network one after another.
 * The first failed download aborts the rest of this call's downloads.
 */
export function downloadHlsSegmentsToLocalPlaylistEffect({
    directory,
    fetchRemote,
    mediaSequence,
    runInQueue,
    segmentTimeoutMs,
    segments,
}) {
    return Effect.gen(function* () {
        const controller = new AbortController()
        const localInitSegments = new Map()
        const downloads = []
        const localSegments = segments.map((segment, index) => {
            let initSegment = null
            if (segment.initSegment) {
                initSegment = localInitSegments.get(segment.initSegment)
                if (!initSegment) {
                    initSegment = {
                        url: localSegmentName(
                            'init',
                            localInitSegments.size,
                            segment.initSegment.url,
                        ),
                        byteRange: null,
                    }
                    localInitSegments.set(segment.initSegment, initSegment)
                    downloads.push({
                        url: segment.initSegment.url,
                        byteRange: segment.initSegment.byteRange,
                        path: join(directory, initSegment.url),
                    })
                }
            }
            const name = localSegmentName('segment', index, segment.url)
            downloads.push({
                url: segment.url,
                byteRange: segment.byteRange ?? null,
                path: join(directory, name),
            })
            return {
                durationMs: segment.durationMs,
                url: name,
                ...(initSegment && { initSegment }),
            }
        })

        yield* Effect.forEach(
            downloads,
            (download) =>
                runInQueue
                    .runEffect(
                        downloadSegmentEffect({
                            ...download,
                            fetchRemote,
                            signal: controller.signal,
                            timeoutMs: segmentTimeoutMs,
                        }),
                        controller.signal,
                    )
                    .pipe(
                        Effect.tapError((error) =>
                            Effect.sync(() => {
                                if (!controller.signal.aborted) {
                                    controller.abort(error)
                                }
                            }),
                        ),
                    ),
            { concurrency: 'unbounded', discard: true },
        ).pipe(
            Effect.catch((error) =>
                Effect.fail(
                    // The abort reason is the download that failed first; the
                    // others in the list were only cancelled because of it.
                    controller.signal.aborted ? controller.signal.reason : error,
                ),
            ),
        )

        return buildSubsetHlsPlaylistContents({
            mediaSequence,
            segments: localSegments,
        })
    })
}

// Remote segments are downloaded by the worker, many at once and through the
// outbound URL policy; ffmpeg then reads only the local copies.
export function buildSegmentHlsFfmpegInputEffect({
    buildHlsFfmpegInput,
    directory,
    isFixtureFileUrl,
    mediaPlaylistUrl,
    mediaSequence,
    playlistName,
    segmentDownloads,
    segmentTimeoutMs,
    segments,
}) {
    return Effect.gen(function* () {
        const playlistPath = join(directory, playlistName)
        if (isFixtureFileUrl(mediaPlaylistUrl)) {
            return yield* tryPromise(() =>
                buildHlsFfmpegInput({
                    mediaPlaylistUrl,
                    playlistContents: buildSubsetHlsPlaylistContents({
                        mediaSequence,
                        segments,
                    }),
                    playlistPath,
                }),
            )
        }

        const playlistContents = yield* downloadHlsSegmentsToLocalPlaylistEffect(
            {
                directory,
                fetchRemote: segmentDownloads.fetchRemote,
                mediaSequence,
                runInQueue: segmentDownloads.runInQueue,
                segmentTimeoutMs,
                segments,
            },
        )
        yield* tryPromise(() =>
            writeFile(playlistPath, playlistContents, 'utf8'),
        )
        return {
            args: [
                '-protocol_whitelist',
                'file',
                '-allowed_extensions',
                'ALL',
                '-i',
                playlistPath,
            ],
            env: undefined,
            stdinText: null,
        }
    })
}

// Promise boundary for the legacy Promise-based callers in server.mjs.
export function buildSegmentHlsFfmpegInput(params) {
    return Effect.runPromise(buildSegmentHlsFfmpegInputEffect(params))
}
