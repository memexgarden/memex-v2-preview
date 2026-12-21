import { Deferred, Effect, Exit } from 'effect'
import { spawn } from 'node:child_process'
import { readFile, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildSubsetHlsPlaylistContents } from './hls-playlist.mjs'
import {
    downloadHlsSegmentToFileEffect,
    localSegmentName,
} from './hls-segment-download.mjs'
import { mergeSectionTranscriptions } from './groq-section-merge.mjs'
import { parseSilenceDetectionLine } from './groq-section-planner.mjs'

const SECTION_REMUX_TIMEOUT_MS = 60 * 1000
const SILENCE_DECODER_TIMEOUT_MS = 10 * 60 * 1000

function tryPromise(tryFn) {
    return Effect.tryPromise({
        try: tryFn,
        catch: (error) => error,
    })
}

export function formatSeconds(ms) {
    return (Math.max(0, ms) / 1000).toFixed(3)
}

export function parseProgressTimeMs(rawValue) {
    const match = String(rawValue ?? '')
        .trim()
        .match(/^(\d+):(\d+):(\d+(?:\.\d+)?)$/)
    if (!match) return null
    const totalSeconds =
        Number.parseInt(match[1], 10) * 3600 +
        Number.parseInt(match[2], 10) * 60 +
        Number.parseFloat(match[3])
    return Number.isFinite(totalSeconds) ? Math.round(totalSeconds * 1000) : null
}

export function attachStderrLineReader(stream, onLine) {
    let buffer = ''
    stream.on('data', (chunk) => {
        buffer += chunk.toString('utf8')
        let newlineIdx
        while ((newlineIdx = buffer.indexOf('\n')) !== -1) {
            const line = buffer.slice(0, newlineIdx).replace(/\r$/, '')
            buffer = buffer.slice(newlineIdx + 1)
            onLine(line)
        }
    })
    stream.on('end', () => {
        if (buffer.length > 0) {
            onLine(buffer.replace(/\r$/, ''))
            buffer = ''
        }
    })
}

export function writeToStreamEffect(stream, buffer, signal) {
    return Effect.suspend(() => {
        if (signal?.aborted) {
            return Effect.fail(signal.reason ?? new Error('Stream aborted'))
        }
        if (stream.destroyed || stream.writableEnded) return Effect.void
        if (stream.write(buffer)) return Effect.void
        return Effect.callback((resume) => {
            const cleanup = () => {
                stream.off('drain', onDrain)
                stream.off('error', onError)
                stream.off('close', onClose)
                signal?.removeEventListener('abort', onAbort)
            }
            const onDrain = () => {
                cleanup()
                resume(Effect.void)
            }
            const onClose = () => {
                cleanup()
                resume(Effect.void)
            }
            const onError = (error) => {
                cleanup()
                resume(Effect.fail(error))
            }
            const onAbort = () => {
                cleanup()
                resume(
                    Effect.fail(
                        signal.reason ?? new Error('Stream aborted'),
                    ),
                )
            }
            stream.once('drain', onDrain)
            stream.once('error', onError)
            stream.once('close', onClose)
            signal?.addEventListener('abort', onAbort, { once: true })
            return Effect.sync(cleanup)
        })
    })
}

export function remuxLocalSegmentsToM4aEffect({
    clipDurationMs,
    directory,
    initLocalNameBySource,
    isFixture,
    localSegmentNames,
    mediaSequence,
    outputName,
    playlistName,
    relativeStartMs,
    requestId,
    runFfmpegCommandWithTimeout,
    segmentWindow,
}) {
    return Effect.gen(function* () {
        const playlistSegments = segmentWindow.segments.map(
            (segment, offset) => {
                const segmentIndex = segmentWindow.startIndex + offset
                const localInit =
                    segment.initSegment && !isFixture
                        ? {
                              url: initLocalNameBySource.get(
                                  segment.initSegment,
                              ),
                              byteRange: null,
                          }
                        : (segment.initSegment ?? null)
                return {
                    durationMs: segment.durationMs,
                    url: isFixture
                        ? segment.url
                        : localSegmentNames[segmentIndex],
                    ...(localInit && { initSegment: localInit }),
                }
            },
        )

        const playlistPath = join(directory, playlistName)
        const outputPath = join(directory, outputName)
        yield* tryPromise(() =>
            writeFile(
                playlistPath,
                buildSubsetHlsPlaylistContents({
                    mediaSequence,
                    segments: playlistSegments,
                }),
                'utf8',
            ),
        )

        return yield* Effect.gen(function* () {
            yield* tryPromise(() =>
                runFfmpegCommandWithTimeout({
                    args: [
                        '-hide_banner',
                        '-nostdin',
                        '-loglevel',
                        'error',
                        '-fflags',
                        '+genpts',
                        '-protocol_whitelist',
                        'file',
                        '-allowed_extensions',
                        'ALL',
                        '-i',
                        playlistPath,
                        '-map',
                        '0:a:0',
                        ...(relativeStartMs > 0
                            ? ['-ss', formatSeconds(relativeStartMs)]
                            : []),
                        ...(clipDurationMs != null
                            ? ['-t', formatSeconds(clipDurationMs)]
                            : []),
                        '-c:a',
                        'copy',
                        '-f',
                        'ipod',
                        outputPath,
                    ],
                    cwd: directory,
                    requestId,
                    stage: 'hls-section-remux',
                    timeoutMs: SECTION_REMUX_TIMEOUT_MS,
                }),
            )

            const buffer = yield* tryPromise(() => readFile(outputPath))
            if (buffer.length === 0) {
                return yield* Effect.fail(
                    new Error(
                        'ffmpeg HLS section remux produced an empty output',
                    ),
                )
            }
            return buffer
        }).pipe(
            Effect.ensuring(
                Effect.all(
                    [
                        Effect.ignore(tryPromise(() => unlink(playlistPath))),
                        Effect.ignore(tryPromise(() => unlink(outputPath))),
                    ],
                    { concurrency: 'unbounded', discard: true },
                ),
            ),
        )
    })
}

export function tryShortHlsSinglePassEffect({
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
}) {
    return Effect.gen(function* () {
        const downloadStartedAt = Date.now()
        const initLocalNameBySource = new Map()
        const localSegmentNames = Array.from({ length: segmentEntries.length })

        if (!isFixture) {
            const controller = new AbortController()
            const downloads = []
            for (let i = 0; i < segmentEntries.length; i += 1) {
                const entry = segmentEntries[i]
                if (
                    entry.initSegment &&
                    !initLocalNameBySource.has(entry.initSegment)
                ) {
                    const initName = localSegmentName(
                        'init',
                        initLocalNameBySource.size,
                        entry.initSegment.url,
                    )
                    initLocalNameBySource.set(entry.initSegment, initName)
                    downloads.push({
                        byteRange: entry.initSegment.byteRange ?? null,
                        path: join(tempDir, initName),
                        url: entry.initSegment.url,
                    })
                }
                const name = localSegmentName('seg', i, entry.url)
                localSegmentNames[i] = name
                downloads.push({
                    byteRange: entry.byteRange ?? null,
                    path: join(tempDir, name),
                    url: entry.url,
                })
            }
            yield* Effect.forEach(
                downloads,
                (download) =>
                    segmentDownloads.runInQueue
                        .runEffect(
                            downloadHlsSegmentToFileEffect({
                                ...download,
                                fetchRemote: segmentDownloads.fetchRemote,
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
                        controller.signal.aborted
                            ? controller.signal.reason
                            : error,
                    ),
                ),
            )
        }
        const downloadMs = Date.now() - downloadStartedAt

        const buffer = yield* remuxLocalSegmentsToM4aEffect({
            clipDurationMs: null,
            directory: tempDir,
            initLocalNameBySource,
            isFixture,
            localSegmentNames,
            mediaSequence: 0,
            outputName: 'single-pass.m4a',
            playlistName: 'single-pass.m3u8',
            relativeStartMs: 0,
            requestId,
            runFfmpegCommandWithTimeout,
            segmentWindow: {
                endIndex: segmentEntries.length - 1,
                playlistEndMs: mediaDurationMs,
                playlistStartMs: 0,
                segments: segmentEntries,
                startIndex: 0,
            },
        })
        if (buffer.length > effectiveUploadBudgetBytes) {
            return null
        }

        onChunkPlan?.({ chunkCount: 1, mediaDurationMs })
        const section = {
            sectionIndex: 0,
            startMs: 0,
            endMs: mediaDurationMs,
            clipStartMs: 0,
            clipEndMs: mediaDurationMs,
            cutReason: 'single-pass',
        }
        const uploadStartedAt = Date.now()
        const response = yield* tryPromise(() =>
            runGroqSection({
                audioBuffer: buffer,
                includeWordTimestamps: false,
                onBackpressure: () => {},
                section,
            }),
        )
        const transcriptionMs = Date.now() - uploadStartedAt
        if (typeof onChunkTranscription === 'function') {
            yield* tryPromise(() =>
                Promise.resolve(
                    onChunkTranscription({
                        chunkIndex: 0,
                        contentType: 'audio/mp4',
                        cutReason: 'single-pass',
                        endMs: mediaDurationMs,
                        fileName: 'section-0.m4a',
                        response,
                        segments: response.segments,
                        source: 'groq',
                        startMs: 0,
                    }),
                ),
            )
        }
        logSummary({
            downloadMs,
            groq429Count: stats.groq429Count,
            groqRetryCount: stats.groqRetryCount,
            mediaDurationMs,
            requestId,
            sectionCount: 1,
            source: 'hls-single-pass',
            totalMs: Date.now() - startedAt,
            transcriptionMs,
        })
        return mergeSectionTranscriptions(
            [{ section, response }],
            mediaDurationMs,
        )
    })
}

export function spawnHlsSilenceDecoder({
    abortSignal,
    mediaPlaylistUrl,
    normalizeMissingAudioStreamError,
    onFail,
    onProgressMs,
    onSilenceEvent,
    resolveFfmpegBin,
    silenceMinDurationSeconds,
    silenceThresholdDb,
}) {
    const ffmpeg = spawn(
        resolveFfmpegBin(),
        [
            '-hide_banner',
            '-nostats',
            '-loglevel',
            'info',
            '-stats_period',
            '0.1',
            '-progress',
            'pipe:2',
            '-i',
            'pipe:0',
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
        { stdio: ['pipe', 'ignore', 'pipe'] },
    )

    const stderrTail = []
    let stderrTailChars = 0
    attachStderrLineReader(ffmpeg.stderr, (line) => {
        stderrTail.push(line)
        stderrTailChars += line.length + 1
        while (stderrTailChars > 4_000 && stderrTail.length > 1) {
            stderrTailChars -= stderrTail.shift().length + 1
        }
        if (line.startsWith('out_time=')) {
            const progressMs = parseProgressTimeMs(
                line.slice('out_time='.length),
            )
            if (progressMs != null) onProgressMs(progressMs)
            return
        }
        const event = parseSilenceDetectionLine(line)
        if (event) onSilenceEvent(event)
    })

    ffmpeg.stdin.on('error', () => undefined)
    const decoderTimeout = setTimeout(() => {
        ffmpeg.kill('SIGKILL')
        onFail(
            new Error(
                `HLS silence decoder timed out after ${SILENCE_DECODER_TIMEOUT_MS}ms`,
            ),
        )
    }, SILENCE_DECODER_TIMEOUT_MS)

    const onAbort = () => ffmpeg.kill('SIGKILL')
    abortSignal.addEventListener('abort', onAbort, { once: true })

    const closed = Deferred.makeUnsafe()
    ffmpeg.on('error', (error) => {
        clearTimeout(decoderTimeout)
        onFail(error)
        Deferred.doneUnsafe(closed, Exit.fail(error))
    })
    ffmpeg.on('close', (code, signal) => {
        clearTimeout(decoderTimeout)
        abortSignal.removeEventListener('abort', onAbort)
        if (abortSignal.aborted) {
            Deferred.doneUnsafe(closed, Exit.void)
            return
        }
        if (code !== 0) {
            const snippet = stderrTail.join('\n').slice(-2_000)
            const normalized = normalizeMissingAudioStreamError(
                new Error(
                    `HLS silence decoder exited with code ${code}, signal ${signal}: ${snippet}`,
                ),
                'hls-silence-decoder',
                { mediaPlaylistUrl },
            )
            onFail(normalized)
            Deferred.doneUnsafe(closed, Exit.fail(normalized))
            return
        }
        Deferred.doneUnsafe(closed, Exit.void)
    })

    return { closedEffect: Deferred.await(closed), stdin: ffmpeg.stdin }
}

export function prepareHlsSegmentFilesEffect({
    abortSignal,
    isFixture,
    segmentDownloads,
    segmentEntries,
    segmentTimeoutMs,
    tempDir,
}) {
    return Effect.gen(function* () {
        const segmentCount = segmentEntries.length
        const localSegmentNames = Array.from({ length: segmentCount })
        const localSegmentPaths = Array.from({ length: segmentCount })
        const downloaded = new Uint8Array(segmentCount)
        const initLocalNameBySource = new Map()
        const initBufferBySource = new Map()
        const uniqueInits = []

        for (let i = 0; i < segmentCount; i += 1) {
            const entry = segmentEntries[i]
            if (
                entry.initSegment &&
                !initLocalNameBySource.has(entry.initSegment)
            ) {
                const initName = localSegmentName(
                    'init',
                    uniqueInits.length,
                    entry.initSegment.url,
                )
                initLocalNameBySource.set(entry.initSegment, initName)
                uniqueInits.push({
                    initSegment: entry.initSegment,
                    path: isFixture
                        ? fileURLToPath(entry.initSegment.url)
                        : join(tempDir, initName),
                })
            }
            if (isFixture) {
                localSegmentNames[i] = entry.url
                localSegmentPaths[i] = fileURLToPath(entry.url)
                downloaded[i] = 1
            } else {
                const name = localSegmentName('seg', i, entry.url)
                localSegmentNames[i] = name
                localSegmentPaths[i] = join(tempDir, name)
            }
        }

        if (uniqueInits.length > 0) {
            yield* Effect.forEach(
                uniqueInits,
                ({ initSegment, path }) =>
                    Effect.gen(function* () {
                        if (!isFixture) {
                            yield* segmentDownloads.runInQueue.runEffect(
                                downloadHlsSegmentToFileEffect({
                                    byteRange: initSegment.byteRange ?? null,
                                    fetchRemote: segmentDownloads.fetchRemote,
                                    path,
                                    signal: abortSignal,
                                    timeoutMs: segmentTimeoutMs,
                                    url: initSegment.url,
                                }),
                                abortSignal,
                            )
                        }
                        const buffer = yield* tryPromise(() => readFile(path))
                        initBufferBySource.set(initSegment, buffer)
                    }),
                { concurrency: 'unbounded', discard: true },
            )
        }

        return {
            downloaded,
            initBufferBySource,
            initLocalNameBySource,
            localSegmentNames,
            localSegmentPaths,
        }
    })
}
