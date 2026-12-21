import { Effect, Semaphore } from 'effect'
import { mkdtemp, readFile, rm, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
    clipSegmentsToRange,
    mergeSectionTranscriptions,
} from './groq-section-merge.mjs'
import {
    parseSilenceDetectionLine,
    planSectionsFromSilences,
} from './groq-section-planner.mjs'
import { createAdaptiveGroqUploader } from './groq-upload-pool.mjs'

const LOCAL_MEDIA_ANALYSIS_TIMEOUT_MS = 5 * 60 * 1000
const LOCAL_MEDIA_CHUNK_CUT_TIMEOUT_MS = 60 * 1000
const FAST_SEEK_BACKOFF_SECONDS = 5

function formatSeconds(ms) {
    return (Math.max(0, ms) / 1000).toFixed(3)
}

function parseProgressTimeMs(rawValue) {
    const match = String(rawValue ?? '')
        .trim()
        .match(/^(\d+):(\d+):(\d+(?:\.\d+)?)$/)
    if (!match) {
        return null
    }
    const totalSeconds =
        Number.parseInt(match[1], 10) * 3600 +
        Number.parseInt(match[2], 10) * 60 +
        Number.parseFloat(match[3])
    return Number.isFinite(totalSeconds) ? Math.round(totalSeconds * 1000) : null
}

function parseAudioCodecFromFfmpegLine(line) {
    const match = line.match(/Stream\s+#0:\d+.*:\s+Audio:\s+([a-z0-9_]+)/i)
    return match ? match[1].toLowerCase() : null
}

function resolveCopyContainerForCodec(codec) {
    switch (codec) {
        case 'aac':
            return {
                contentType: 'audio/mp4',
                ext: 'm4a',
                format: 'ipod',
                preserveSourceEncoding: true,
            }
        case 'mp3':
            return {
                contentType: 'audio/mpeg',
                ext: 'mp3',
                format: 'mp3',
                preserveSourceEncoding: true,
            }
        case 'opus':
        case 'vorbis':
            return {
                contentType: 'audio/ogg',
                ext: 'ogg',
                format: 'ogg',
                preserveSourceEncoding: true,
            }
        case 'flac':
            return {
                contentType: 'audio/flac',
                ext: 'flac',
                format: 'flac',
                preserveSourceEncoding: true,
            }
        default:
            return {
                contentType: 'audio/x-matroska',
                ext: 'mka',
                format: 'matroska',
                preserveSourceEncoding: false,
            }
    }
}

function tryPromise(tryFn) {
    return Effect.tryPromise({
        try: tryFn,
        catch: (error) => error,
    })
}

function extractLocalAudioAndSilencesEffect({
    audioPath,
    cwd,
    localMediaInputArgs,
    mediaPath,
    normalizeMissingAudioStreamError,
    requestId,
    runFfmpegCommandWithTimeout,
    silenceMinDurationSeconds,
    silenceThresholdDb,
}) {
    return Effect.gen(function* () {
        const silenceEvents = []
        let mediaDurationMs = 0
        let audioCodec = null

        yield* Effect.tryPromise({
            try: () =>
                runFfmpegCommandWithTimeout({
                    args: [
                        '-hide_banner',
                        '-nostdin',
                        '-nostats',
                        '-progress',
                        'pipe:2',
                        '-y',
                        ...localMediaInputArgs,
                        '-i',
                        mediaPath,
                        '-map',
                        '0:a:0',
                        '-vn',
                        '-c:a',
                        'copy',
                        '-f',
                        'matroska',
                        audioPath,
                        '-map',
                        '0:a:0',
                        '-vn',
                        '-ac',
                        '1',
                        '-ar',
                        '16000',
                        '-af',
                        `silencedetect=n=${silenceThresholdDb}dB:d=${silenceMinDurationSeconds}`,
                        '-f',
                        'null',
                        '-',
                    ],
                    cwd,
                    requestId,
                    stage: 'local-media-silence-analysis',
                    stderrLineHandler: (line) => {
                        if (!audioCodec) {
                            const detected = parseAudioCodecFromFfmpegLine(line)
                            if (detected) {
                                audioCodec = detected
                            }
                        }
                        if (line.startsWith('out_time=')) {
                            const progressMs = parseProgressTimeMs(
                                line.slice('out_time='.length),
                            )
                            if (progressMs != null) {
                                mediaDurationMs = Math.max(
                                    mediaDurationMs,
                                    progressMs,
                                )
                            }
                            return
                        }
                        const event = parseSilenceDetectionLine(line)
                        if (event) {
                            silenceEvents.push(event)
                        }
                    },
                    timeoutMs: LOCAL_MEDIA_ANALYSIS_TIMEOUT_MS,
                }),
            catch: (error) =>
                normalizeMissingAudioStreamError(
                    error,
                    'local-media-silence-analysis',
                ),
        })

        return { audioCodec, mediaDurationMs, silenceEvents }
    })
}

function cutLocalAudioSectionEffect({
    audioPath,
    container,
    cwd,
    outputPath,
    requestId,
    runFfmpegCommandWithTimeout,
    section,
}) {
    return Effect.gen(function* () {
        const clipStartSec = section.clipStartMs / 1000
        const clipDurMs = Math.max(100, section.clipEndMs - section.clipStartMs)
        // Coarse input seek + short output trim avoids O(N^2) scanning on long
        // files while keeping cuts packet-accurate past sparse Matroska cues.
        const fastSeekSec = Math.max(
            0,
            clipStartSec - FAST_SEEK_BACKOFF_SECONDS,
        )
        const trimStartMs = Math.round((clipStartSec - fastSeekSec) * 1000)

        yield* tryPromise(() =>
            runFfmpegCommandWithTimeout({
                args: [
                    '-hide_banner',
                    '-nostdin',
                    '-loglevel',
                    'error',
                    '-y',
                    ...(fastSeekSec > 0 ? ['-ss', fastSeekSec.toFixed(3)] : []),
                    '-i',
                    audioPath,
                    ...(trimStartMs > 0
                        ? ['-ss', formatSeconds(trimStartMs)]
                        : []),
                    '-t',
                    formatSeconds(clipDurMs),
                    '-map',
                    '0:a:0',
                    '-c:a',
                    'copy',
                    '-f',
                    container.format,
                    outputPath,
                ],
                cwd,
                requestId,
                stage: 'local-media-section-cut',
                timeoutMs: LOCAL_MEDIA_CHUNK_CUT_TIMEOUT_MS,
            }),
        )

        const buffer = yield* tryPromise(() => readFile(outputPath))
        yield* Effect.ignore(tryPromise(() => unlink(outputPath)))
        return buffer
    })
}

export function transcribeLocalMediaWithGroqEffect({
    createStageError,
    localMediaInputArgs,
    logStage,
    logSummary,
    normalizeMissingAudioStreamError,
    offsetSegments,
    onChunkPlan = null,
    onChunkTranscription = null,
    remuxMaxConcurrency,
    requestId,
    runFfmpegCommandWithTimeout,
    silenceMinDurationSeconds,
    silenceThresholdDb,
    sourceType,
    transcribeSectionAudio,
    uploadMaxConcurrency,
    uploadMinConcurrency,
    writeSourceMedia,
}) {
    return Effect.acquireUseRelease(
        tryPromise(() =>
            mkdtemp(join(tmpdir(), 'memex-local-media-transcription-')),
        ),
        (tempDir) =>
            Effect.gen(function* () {
                const startedAt = Date.now()
                const stats = { groq429Count: 0, groqRetryCount: 0 }

                const downloadStartedAt = Date.now()
                const mediaPath = yield* tryPromise(() =>
                    writeSourceMedia(tempDir),
                )
                const downloadMs = Date.now() - downloadStartedAt

                const audioPath = join(tempDir, 'audio.mka')
                const { audioCodec, mediaDurationMs, silenceEvents } =
                    yield* extractLocalAudioAndSilencesEffect({
                        audioPath,
                        cwd: tempDir,
                        localMediaInputArgs,
                        mediaPath,
                        normalizeMissingAudioStreamError,
                        requestId,
                        runFfmpegCommandWithTimeout,
                        silenceMinDurationSeconds,
                        silenceThresholdDb,
                    })

                if (mediaDurationMs <= 0) {
                    return yield* Effect.fail(
                        createStageError(
                            'session-zero-transcribable-chunks',
                            new Error('Local media produced no decodable audio'),
                            { sourceType },
                        ),
                    )
                }

                const sections = planSectionsFromSilences({
                    mediaDurationMs,
                    silenceEvents,
                })
                const container = resolveCopyContainerForCodec(audioCodec)
                const isSinglePass = sections.length === 1

                logStage(requestId, 'Prepared local media sections', {
                    audioCodec,
                    containerFormat: container.format,
                    mediaDurationMs,
                    preserveSourceEncoding: container.preserveSourceEncoding,
                    sectionCount: sections.length,
                    silenceEventCount: silenceEvents.length,
                })
                onChunkPlan?.({ chunkCount: sections.length, mediaDurationMs })

                const cutSemaphore = yield* Semaphore.make(
                    Math.max(1, remuxMaxConcurrency),
                )
                const abortController = new AbortController()
                const groqUploader = createAdaptiveGroqUploader({
                    maxConcurrency: uploadMaxConcurrency,
                    minConcurrency: uploadMinConcurrency,
                    signal: abortController.signal,
                })

                const sectionResults = new Map()
                yield* Effect.forEach(
                    sections,
                    (section) =>
                        Effect.gen(function* () {
                            const audioBuffer = yield* cutSemaphore.withPermit(
                                cutLocalAudioSectionEffect({
                                    audioPath,
                                    container,
                                    cwd: tempDir,
                                    outputPath: join(
                                        tempDir,
                                        `section-${section.sectionIndex}.${container.ext}`,
                                    ),
                                    requestId,
                                    runFfmpegCommandWithTimeout,
                                    section,
                                }),
                            )

                            const response = yield* tryPromise(() =>
                                groqUploader.enqueue(({ onBackpressure }) =>
                                    transcribeSectionAudio({
                                        audioBuffer,
                                        chunkIndex: section.sectionIndex,
                                        contentType: container.contentType,
                                        fileName: `section-${section.sectionIndex}.${container.ext}`,
                                        includeWordTimestamps: !isSinglePass,
                                        onBackpressure,
                                        onRetry: ({ status }) => {
                                            stats.groqRetryCount += 1
                                            if (status === 429) {
                                                stats.groq429Count += 1
                                            }
                                        },
                                        preserveSourceEncoding:
                                            container.preserveSourceEncoding,
                                    }),
                                ),
                            )

                            sectionResults.set(section.sectionIndex, {
                                section,
                                response,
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
                                            endMs: section.endMs,
                                            response,
                                            segments: isSinglePass
                                                ? globalSegments
                                                : clipSegmentsToRange(
                                                      globalSegments,
                                                      section.startMs / 1000,
                                                      section.endMs / 1000,
                                                  ),
                                            startMs: section.startMs,
                                        }),
                                    ),
                                )
                            }
                        }).pipe(
                            Effect.tapError((error) =>
                                Effect.sync(() => abortController.abort(error)),
                            ),
                        ),
                    { concurrency: 'unbounded', discard: true },
                ).pipe(
                    Effect.onInterrupt(() =>
                        Effect.sync(() =>
                            abortController.abort(
                                new Error(
                                    'Local media transcription interrupted',
                                ),
                            ),
                        ),
                    ),
                )

                const orderedSections = [...sectionResults.entries()]
                    .sort(([leftIndex], [rightIndex]) => leftIndex - rightIndex)
                    .map(([, item]) => item)

                const merged = mergeSectionTranscriptions(
                    orderedSections,
                    mediaDurationMs,
                )
                const totalMs = Date.now() - startedAt
                const transcriptionMs =
                    groqUploader.getTranscriptionDurationMs()

                logSummary({
                    downloadMs,
                    groq429Count: stats.groq429Count,
                    groqRetryCount: stats.groqRetryCount,
                    mediaDurationMs,
                    requestId,
                    sectionCount: orderedSections.length,
                    source: sourceType || 'local-media',
                    totalMs,
                    transcriptionMs,
                })

                return merged
            }),
        (tempDir) =>
            Effect.promise(() => rm(tempDir, { force: true, recursive: true })),
    )
}

// Promise boundary for the legacy Promise-based caller in server.mjs.
export function transcribeLocalMediaWithGroq(params) {
    return Effect.runPromise(transcribeLocalMediaWithGroqEffect(params))
}
