import { Readable } from 'node:stream'
import { finished, pipeline } from 'node:stream/promises'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { once } from 'node:events'
import { createWriteStream } from 'node:fs'
import {
    access,
    mkdir,
    mkdtemp,
    readFile,
    readdir,
    rm,
    writeFile,
} from 'node:fs/promises'
import http from 'node:http'
import https from 'node:https'
import {
    BlockList,
    connect as connectTcp,
    createServer as createNetServer,
    isIP,
} from 'node:net'
import { tmpdir } from 'node:os'
import { mapWithConcurrency } from './map-with-concurrency.mjs'
import {
    buildSubsetHlsPlaylistContents,
    findSegmentWindowForRange,
    parseM3u8AttributeList,
    parseRemoteHlsMediaPlaylist,
} from './hls-playlist.mjs'
import {
    buildSegmentHlsFfmpegInput as buildSegmentHlsFfmpegInputWithEffect,
    createConcurrencyLimiter,
} from './hls-segment-download.mjs'
import { transcribeChunkBufferWithGroqRetry as transcribeChunkBufferWithGroqRetryWithEffect } from './groq-chunk-retry.mjs'
import { createHedgedGroqSections } from './groq-section-hedge.mjs'
import { fetchPublicRemoteUrlWithEffect } from './public-remote-fetch.mjs'
import { normalizeGroqResponseWithWords } from './groq-section-merge.mjs'
import { transcribeHlsStreamWithGroq } from './hls-streaming-groq.mjs'
import { transcribeLocalMediaWithGroq } from './local-media-groq.mjs'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib'

const PORT = Number.parseInt(process.env.PORT ?? '8080', 10)
// Provider uploads are normalized to 16 kHz mono PCM, so keep the default
// chunk window below the 22 MiB Groq upload budget.
const DEFAULT_MAX_CHUNK_DURATION_MS = 11 * 60 * 1000
const DEFAULT_MIN_SILENCE_SPLIT_CHUNK_MS = 9 * 60 * 1000
const DEFAULT_TARGET_CHUNK_DURATION_MS = 10 * 60 * 1000
const DEFAULT_SILENCE_WINDOW_BEFORE_MS = 60 * 1000
const DEFAULT_SILENCE_WINDOW_AFTER_MS = 60 * 1000
const MIN_MERGEABLE_CHUNK_DURATION_MS = 10 * 1000
const SEGMENT_DURATION_MS = 500
const FMP4_INIT_SEGMENT_FILE_NAME = 'init.mp4'
const SILENCE_THRESHOLD_DB = -35
const SILENCE_MIN_DURATION_SECONDS = 0.5
const GROQ_AUDIO_TRANSCRIPTION_URL =
    'https://api.groq.com/openai/v1/audio/transcriptions'
const XAI_SPEECH_TO_TEXT_URL = 'https://api.x.ai/v1/stt'
const ELEVENLABS_SPEECH_TO_TEXT_URL =
    'https://api.elevenlabs.io/v1/speech-to-text'
const GROQ_TRANSCRIPTION_MODEL = 'whisper-large-v3-turbo'
const ELEVENLABS_TRANSCRIPTION_MODEL = 'scribe_v2'
const TRANSCRIPTION_AUDIO_SAMPLE_RATE = 16_000
const TRANSCRIPTION_AUDIO_BYTES_PER_SECOND = TRANSCRIPTION_AUDIO_SAMPLE_RATE * 2
const TRANSCRIPTION_AUDIO_DENOISE_FILTER =
    'highpass=f=80,lowpass=f=7600,afftdn=nr=15:nf=-45:om=o'
const TRANSCRIPTION_VAD_SILENCE_THRESHOLD_DB = -35
const TRANSCRIPTION_VAD_MIN_SPEECH_DURATION_MS = 150
const WHISPER_NO_SPEECH_PROBABILITY_THRESHOLD = 0.6
const WHISPER_LOW_LOGPROB_THRESHOLD = -1
const WHISPER_HALLUCINATION_NO_SPEECH_PROBABILITY_THRESHOLD = 0.85
const WHISPER_HALLUCINATION_PHRASES = new Set([
    'thanks for watching',
    'thank you',
    'thank you for watching',
    'subtitles by',
])
const GROQ_DEFAULT_MAX_CONCURRENCY = 30
const GROQ_DEFAULT_MIN_CONCURRENCY = 6
const GROQ_DEFAULT_MAX_ATTEMPTS = 3
const GROQ_TRANSCRIPTION_FETCH_TIMEOUT_MS = 75 * 1000
const XAI_FILE_STT_FETCH_TIMEOUT_MS = Number.parseInt(
    process.env.XAI_FILE_STT_FETCH_TIMEOUT_MS ?? String(15 * 60 * 1000),
    10,
)
const XAI_FILE_STT_MAX_ATTEMPTS = Number.parseInt(
    process.env.XAI_FILE_STT_MAX_ATTEMPTS ?? '3',
    10,
)
const ELEVENLABS_STT_FETCH_TIMEOUT_MS = Number.parseInt(
    process.env.ELEVENLABS_STT_FETCH_TIMEOUT_MS ?? String(15 * 60 * 1000),
    10,
)
const XAI_FILE_STT_AUDIO_EXTRACTION_TIMEOUT_MS = Number.parseInt(
    process.env.XAI_FILE_STT_AUDIO_EXTRACTION_TIMEOUT_MS ??
        String(10 * 60 * 1000),
    10,
)
const XAI_FILE_STT_DEFAULT_CHUNK_DURATION_SECONDS = 45 * 60
const XAI_FILE_STT_DEFAULT_CHUNK_CONCURRENCY = 4
const XAI_FILE_STT_DEFAULT_SAMPLE_SECONDS = 30
const XAI_FILE_STT_DEFAULT_SAMPLE_SILENCE_SECONDS = 1
const XAI_FILE_STT_DEFAULT_MIN_SPEAKER_SECONDS = 30
const XAI_FILE_STT_DEFAULT_MIN_SPEAKER_RATIO = 0.02
const XAI_FILE_STT_DEFAULT_RECONCILIATION_THRESHOLD = 0.9
const XAI_FILE_STT_MAX_SEGMENT_DURATION_SECONDS = 20
const XAI_FILE_STT_MAX_WORD_GAP_SECONDS = 1.5
const GROQ_CONCURRENCY_REDUCE_STEP = 6
const GROQ_CONCURRENCY_RECOVERY_STEP = 2
const GROQ_SUCCESS_STREAK_FOR_RECOVERY = 6
const GROQ_BACKPRESSURE_STATUSES = new Set([429, 503])
const TRANSIENT_HTTP_STATUSES = new Set([408, 425, 429])
const GROQ_NETWORK_CONNECTION_LOST_ERROR_PATTERN = 'network connection lost'
const AUDIO_RECORDING_TRANSCRIPTION_FFMPEG_TIMEOUT_MS = 2 * 60 * 1000
const SESSION_SEGMENT_LIST_FINALIZATION_TIMEOUT_MS = 1000
const SESSION_SEGMENT_LIST_FINALIZATION_POLL_MS = 25
const DEFAULT_HLS_CHUNK_REMUX_MAX_CONCURRENCY = 6
const ENABLE_HLS_DIRECT_SEGMENT_PIPELINE = true
const DEFAULT_HLS_EFFECTIVE_UPLOAD_BUDGET_BYTES = 22 * 1024 * 1024
const DEFAULT_HLS_SHORT_TARGET_CHUNK_DURATION_MS = 10 * 60 * 1000
const DEFAULT_HLS_LONG_TARGET_CHUNK_DURATION_MS = 10 * 60 * 1000
const DEFAULT_HLS_LONG_FORM_DURATION_THRESHOLD_MS = 30 * 60 * 1000
const DEFAULT_HLS_TAIL_MERGE_MIN_DURATION_MS = 2 * 60 * 1000
const DEFAULT_HLS_FALLBACK_ESTIMATED_BITRATE_BITS_PER_SECOND = 128 * 1024
const DEFAULT_HLS_ENABLE_SILENCE_ANALYSIS_MAX_DURATION_MS = 4 * 60 * 60 * 1000
const DEFAULT_HLS_TARGET_AUDIO_BITRATE_BITS_PER_SECOND = 64 * 1024
const DEFAULT_HLS_LONG_FORM_TARGET_AUDIO_BITRATE_BITS_PER_SECOND = 32 * 1024
const HLS_PLAYLIST_FETCH_TIMEOUT_MS = 15 * 1000
const HLS_PLAYLIST_FETCH_MAX_ATTEMPTS = 2
const HLS_SEGMENT_FETCH_TIMEOUT_MS = 30 * 1000
const DEFAULT_HLS_SEGMENT_DOWNLOAD_CONCURRENCY = 150
const HLS_SEGMENT_DOWNLOAD_CONCURRENCY = Number.parseInt(
    process.env.HLS_SEGMENT_DOWNLOAD_CONCURRENCY ??
        String(DEFAULT_HLS_SEGMENT_DOWNLOAD_CONCURRENCY),
    10,
)
const HLS_SILENCE_ANALYSIS_TIMEOUT_MS = 5 * 60 * 1000
const HLS_SILENCE_ANALYSIS_MAX_ATTEMPTS = 2
const DEFAULT_HLS_SILENCE_ANALYSIS_SCAN_CONCURRENCY = 4
const HLS_CHUNK_REMUX_TIMEOUT_MS = 120 * 1000
const HLS_CHUNK_REMUX_MAX_ATTEMPTS = 2
const HLS_QUEUE_WAIT_WARNING_MS = 10 * 1000
const DIRECT_MEDIA_DOWNLOAD_MAX_BYTES = 1024 * 1024 * 1024
const DIRECT_MEDIA_HEAD_TIMEOUT_MS = 15 * 1000
const DIRECT_MEDIA_DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000
const SESSION_WAIT_WARNING_MS = 15 * 1000
const SESSION_PRODUCER_STALL_WARNING_MS = 30 * 1000
const MAX_SESSION_PRODUCER_STDERR_SNIPPET_CHARS = 2_000
const IMAGE_CONVERSION_DEFAULT_QUALITY = 82
const IMAGE_CONVERSION_MAX_INPUT_BYTES = Number.parseInt(
    process.env.IMAGE_CONVERSION_MAX_INPUT_BYTES ?? String(25 * 1024 * 1024),
    10,
)
const IMAGE_CONVERSION_TIMEOUT_MS = Number.parseInt(
    process.env.IMAGE_CONVERSION_TIMEOUT_MS ?? String(60 * 1000),
    10,
)
const REMOTE_IMAGE_CONVERSION_DEFAULT_MAX_DIMENSION = Number.parseInt(
    process.env.REMOTE_IMAGE_CONVERSION_DEFAULT_MAX_DIMENSION ?? '1200',
    10,
)
const MEDIA_TRANSCRIPTION_TEST_FIXTURE_ROOT_PATH = fileURLToPath(
    new URL('./test-fixtures', import.meta.url),
)
const MEDIA_TRANSCRIPTION_TEST_FIXTURE_MANIFEST_PATH = resolve(
    MEDIA_TRANSCRIPTION_TEST_FIXTURE_ROOT_PATH,
    'manifest.json',
)
const SYNTHETIC_FIXTURE_DEFAULT_SEGMENT_DURATION_MS = 3_000
const NO_AUDIO_STREAM_ERROR_SIGNATURES = [
    ['missing audio stream'],
    ["stream map '0:a:0' matches no streams"],
    ["failed to set value '0:a:0' for option 'map'"],
    ['matches no streams', '0:a:0'],
    ['ffmpeg audio extraction failed', 'matches no streams'],
]
const DEEPINFRA_SPEECH_MODEL = 'openai/whisper-large-v3-turbo'
const DEEPINFRA_AUDIO_TRANSCRIPTION_URL = `https://api.deepinfra.com/v1/inference/${DEEPINFRA_SPEECH_MODEL}`
const DEEPINFRA_TRANSCRIPTION_FETCH_TIMEOUT_MS = 75 * 1000
const ENABLE_DEEPINFRA_PRIMARY_TRANSCRIPTION = false
// Local inputs never need a network protocol or a demuxer that opens other
// files, such as hls, concat or dash.
const LOCAL_MEDIA_INPUT_ARGS = [
    '-protocol_whitelist',
    'file,pipe',
    '-format_whitelist',
    'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,mp3,aac,ogg,wav,flac,mpegts,flv,avi,asf,mpeg,aiff,caf,amr',
]
const INPUT_FORMAT_HINT_DEMUXERS = new Map([
    ['aac', 'aac'],
    ['audio/aac', 'aac'],
    ['audio/mp3', 'mp3'],
    ['audio/mp4', 'mp4'],
    ['audio/mpeg', 'mp3'],
    ['audio/ogg', 'ogg'],
    ['audio/wav', 'wav'],
    ['audio/webm', 'matroska'],
    ['audio/x-wav', 'wav'],
    ['flac', 'flac'],
    ['m4a', 'm4a'],
    ['m4v', 'mp4'],
    ['matroska', 'matroska'],
    ['mov', 'mov'],
    ['mp3', 'mp3'],
    ['mp4', 'mp4'],
    ['ogg', 'ogg'],
    ['video/mp4', 'mp4'],
    ['video/webm', 'matroska'],
    ['wav', 'wav'],
    ['webm', 'matroska'],
])
const WAVEFORM_SAMPLE_COUNT = 256
const WAVEFORM_PCM_SAMPLE_RATE = 1000

const HLS_CHUNK_REMUX_MAX_CONCURRENCY = Number.parseInt(
    process.env.HLS_CHUNK_REMUX_MAX_CONCURRENCY ??
        String(DEFAULT_HLS_CHUNK_REMUX_MAX_CONCURRENCY),
    10,
)
const HLS_LONG_TARGET_CHUNK_DURATION_MS = Number.parseInt(
    process.env.HLS_LONG_TARGET_CHUNK_DURATION_MS ??
        String(DEFAULT_HLS_LONG_TARGET_CHUNK_DURATION_MS),
    10,
)
const HLS_ENABLE_SILENCE_ANALYSIS_MAX_DURATION_MS = Number.parseInt(
    process.env.HLS_ENABLE_SILENCE_ANALYSIS_MAX_DURATION_MS ??
        String(DEFAULT_HLS_ENABLE_SILENCE_ANALYSIS_MAX_DURATION_MS),
    10,
)

const defaultTranscriptionLogger = {
    info(message, fields) {
        process.stdout.write(`INFO ${message} ${JSON.stringify(fields)}\n`)
    },
}

function emitTranscriptionSummary(logger, summary) {
    ;(logger ?? defaultTranscriptionLogger).info(
        '[media-transcription] completed',
        summary,
    )
}

const sessions = new Map()
let cachedMediaTranscriptionFixtureManifest = null

function sendJson(response, status, body, headers = {}) {
    response.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'access-control-allow-origin': '*',
        'access-control-allow-headers':
            'authorization, content-type, x-request-id',
        'access-control-allow-methods': 'GET, POST, OPTIONS',
        ...headers,
    })
    response.end(JSON.stringify(body))
}

function logStage() {}

function attachContainerRequestLifecycleLogging({
    request,
    requestId,
    route,
    method,
    response,
}) {
    let responseFinished = false

    const logAborted = () => {
        logStage(
            requestId,
            'Container request aborted before response completion',
            {
                route,
                method,
                requestAborted: request.aborted === true,
                responseFinished,
                responseWritableEnded: response.writableEnded === true,
            },
        )
    }

    const logRequestError = (error) => {
        logStage(requestId, 'Container request stream error', {
            route,
            method,
            requestAborted: request.aborted === true,
            responseFinished,
            responseWritableEnded: response.writableEnded === true,
            errorDetails: serializeErrorDetails(error),
        })
    }

    const logResponseClosed = () => {
        if (responseFinished || response.writableEnded === true) {
            return
        }

        logStage(requestId, 'Container response stream closed before finish', {
            route,
            method,
            requestAborted: request.aborted === true,
            responseFinished,
            responseWritableEnded: response.writableEnded === true,
        })
    }

    const markResponseFinished = () => {
        responseFinished = true
    }

    request.once('aborted', logAborted)
    request.once('error', logRequestError)
    response.once('finish', markResponseFinished)
    response.once('close', logResponseClosed)

    return () => {
        request.removeListener('aborted', logAborted)
        request.removeListener('error', logRequestError)
        response.removeListener('finish', markResponseFinished)
        response.removeListener('close', logResponseClosed)
    }
}

async function runLoggedStep({
    requestId,
    step,
    details = {},
    operation,
    successDetails = null,
    failureDetails = null,
}) {
    const startedAt = Date.now()
    logStage(requestId, `${step} started`, details)

    try {
        const result = await operation()
        logStage(requestId, `${step} succeeded`, {
            ...details,
            durationMs: Date.now() - startedAt,
            ...(successDetails ? successDetails(result) : {}),
        })
        return result
    } catch (error) {
        logStage(requestId, `${step} failed`, {
            ...details,
            durationMs: Date.now() - startedAt,
            message: error instanceof Error ? error.message : String(error),
            errorDetails: serializeErrorDetails(error),
            ...(failureDetails ? failureDetails(error) : {}),
        })
        throw error
    }
}

function startWaitWarning({
    requestId,
    message,
    details = {},
    thresholdMs = SESSION_WAIT_WARNING_MS,
}) {
    const startedAt = Date.now()
    const timeoutHandle = setTimeout(() => {
        logStage(requestId, message, {
            ...details,
            waitDurationMs: Date.now() - startedAt,
            thresholdMs,
        })
    }, thresholdMs)

    return () => {
        clearTimeout(timeoutHandle)
    }
}

function normalizeErrorBodySnippet(body) {
    const normalized = String(body ?? '')
        .replace(/\s+/g, ' ')
        .trim()
    if (normalized.length <= 800) {
        return normalized
    }

    return `${normalized.slice(0, 800)}...`
}

function safeJsonParse(value) {
    try {
        return JSON.parse(String(value))
    } catch {
        return null
    }
}

function appendSessionProducerStderrSnippet(session, line) {
    const normalizedLine = String(line ?? '').trim()
    if (normalizedLine.length === 0) {
        return
    }

    const combined =
        session.producerStderrSnippet?.length > 0
            ? `${session.producerStderrSnippet}\n${normalizedLine}`
            : normalizedLine
    session.producerStderrSnippet = combined.slice(
        -MAX_SESSION_PRODUCER_STDERR_SNIPPET_CHARS,
    )
}

function extractIncomingHeader(request, name) {
    const value = request.headers[name]
    if (Array.isArray(value)) {
        return typeof value[0] === 'string' ? value[0] : ''
    }
    return typeof value === 'string' ? value : ''
}

function isRecord(value) {
    return typeof value === 'object' && value != null && !Array.isArray(value)
}

function resolveFfmpegBin() {
    const configured = process.env.FFMPEG_BIN?.trim()
    return configured && configured.length > 0 ? configured : 'ffmpeg'
}

function getRuntimeDiagnostics() {
    return {
        arch: process.arch,
        configuredFfmpegBin: process.env.FFMPEG_BIN?.trim() || null,
        ffmpegBin: resolveFfmpegBin(),
        node: process.version,
        platform: process.platform,
        railwayEnvironment: process.env.RAILWAY_ENVIRONMENT_NAME ?? null,
        railwayService: process.env.RAILWAY_SERVICE_NAME ?? null,
    }
}

async function probeFfmpegVersion(bin = resolveFfmpegBin()) {
    return new Promise((resolve) => {
        const startedAt = Date.now()
        const child = spawn(bin, ['-version'], {
            stdio: ['ignore', 'pipe', 'pipe'],
        })
        const stdoutChunks = []
        const stderrChunks = []
        let settled = false

        const settle = (result) => {
            if (settled) {
                return
            }
            settled = true
            resolve({
                bin,
                durationMs: Date.now() - startedAt,
                ...result,
            })
        }

        child.stdout.on('data', (chunk) => {
            stdoutChunks.push(Buffer.from(chunk))
        })
        child.stderr.on('data', (chunk) => {
            stderrChunks.push(Buffer.from(chunk))
        })
        child.on('error', (error) => {
            settle({
                ok: false,
                errorMessage:
                    error instanceof Error ? error.message : String(error),
                errorName: error instanceof Error ? error.name : null,
                stderrSnippet: Buffer.concat(stderrChunks)
                    .toString('utf8')
                    .slice(0, 1000),
                stdoutSnippet: Buffer.concat(stdoutChunks)
                    .toString('utf8')
                    .slice(0, 1000),
            })
        })
        child.on('close', (code, signal) => {
            settle({
                ok: code === 0,
                code,
                signal,
                stderrSnippet: Buffer.concat(stderrChunks)
                    .toString('utf8')
                    .slice(0, 1000),
                stdoutSnippet: Buffer.concat(stdoutChunks)
                    .toString('utf8')
                    .slice(0, 1000),
            })
        })
    })
}

function normalizeComparableUrl(value) {
    if (typeof value !== 'string' || value.trim().length === 0) {
        return ''
    }

    try {
        const parsed = new URL(value.trim())
        parsed.hash = ''
        parsed.search = ''
        return parsed.toString()
    } catch {
        return value.trim()
    }
}

function isMediaTranscriptionTestModeEnabled() {
    return process.env.MEDIA_TRANSCRIPTION_ENABLE_TEST_MODE === 'true'
}

function parsePublicTranscriptionTestMode(value) {
    if (!isRecord(value)) {
        return null
    }

    if (value.enabled !== true) {
        return null
    }

    const fixtureId =
        typeof value.fixtureId === 'string' && value.fixtureId.trim().length > 0
            ? value.fixtureId.trim()
            : null

    return {
        enabled: true,
        fixtureId,
        validateAudioProbe:
            typeof value.validateAudioProbe === 'boolean'
                ? value.validateAudioProbe
                : true,
    }
}

function resolveFixturePath(relativePath) {
    if (typeof relativePath !== 'string' || relativePath.trim().length === 0) {
        throw new Error('Fixture path must be a non-empty string')
    }

    const absolutePath = resolve(
        MEDIA_TRANSCRIPTION_TEST_FIXTURE_ROOT_PATH,
        relativePath,
    )
    const rootWithTrailingSlash =
        MEDIA_TRANSCRIPTION_TEST_FIXTURE_ROOT_PATH.endsWith('/')
            ? MEDIA_TRANSCRIPTION_TEST_FIXTURE_ROOT_PATH
            : `${MEDIA_TRANSCRIPTION_TEST_FIXTURE_ROOT_PATH}/`

    if (!absolutePath.startsWith(rootWithTrailingSlash)) {
        throw new Error(`Fixture path escapes root: ${relativePath}`)
    }

    return absolutePath
}

function normalizeSyntheticHlsSilenceWindows(rawWindows, totalDurationMs) {
    if (!Array.isArray(rawWindows)) {
        return []
    }

    return rawWindows
        .map((windowValue) => {
            if (!Array.isArray(windowValue) || windowValue.length !== 2) {
                return null
            }

            const rawStart = Number(windowValue[0])
            const rawEnd = Number(windowValue[1])
            if (!Number.isFinite(rawStart) || !Number.isFinite(rawEnd)) {
                return null
            }

            const startMs = Math.max(0, Math.min(rawStart, totalDurationMs))
            const endMs = Math.max(0, Math.min(rawEnd, totalDurationMs))
            if (endMs <= startMs) {
                return null
            }

            return [Math.round(startMs), Math.round(endMs)]
        })
        .filter(Boolean)
        .sort((left, right) => left[0] - right[0])
}

function normalizeSyntheticHlsFixtureSpec(rawSpec) {
    if (!isRecord(rawSpec)) {
        return null
    }

    const segmentDurationMs = Number.parseInt(
        String(rawSpec.segmentDurationMs ?? ''),
        10,
    )
    const totalDurationMs = Number.parseInt(
        String(rawSpec.totalDurationMs ?? ''),
        10,
    )
    if (!Number.isFinite(totalDurationMs) || totalDurationMs <= 0) {
        return null
    }

    return {
        segmentDurationMs:
            Number.isFinite(segmentDurationMs) && segmentDurationMs > 0
                ? segmentDurationMs
                : SYNTHETIC_FIXTURE_DEFAULT_SEGMENT_DURATION_MS,
        totalDurationMs,
        silenceWindowsMs: normalizeSyntheticHlsSilenceWindows(
            rawSpec.silenceWindowsMs,
            totalDurationMs,
        ),
    }
}

async function loadMediaTranscriptionFixtureManifest() {
    if (cachedMediaTranscriptionFixtureManifest) {
        return cachedMediaTranscriptionFixtureManifest
    }

    const payload = JSON.parse(
        await readFile(MEDIA_TRANSCRIPTION_TEST_FIXTURE_MANIFEST_PATH, 'utf8'),
    )
    const fixtures = Array.isArray(payload?.fixtures) ? payload.fixtures : []
    const normalizedFixtures = fixtures
        .filter((fixture) => isRecord(fixture))
        .map((fixture) => {
            const mode =
                fixture.mode === 'synthetic_hls'
                    ? 'synthetic_hls'
                    : fixture.mode === 'recorded_response'
                      ? 'recorded_response'
                      : 'recorded_hls'
            if (
                typeof fixture.id !== 'string' ||
                fixture.id.trim().length === 0 ||
                typeof fixture.sourceUrl !== 'string' ||
                fixture.sourceUrl.trim().length === 0
            ) {
                return null
            }

            const playlistPath =
                typeof fixture.playlistPath === 'string' &&
                fixture.playlistPath.trim().length > 0
                    ? fixture.playlistPath.trim()
                    : null
            const syntheticHls =
                mode === 'synthetic_hls'
                    ? normalizeSyntheticHlsFixtureSpec(
                          isRecord(fixture.syntheticHls)
                              ? fixture.syntheticHls
                              : fixture.synthetic,
                      )
                    : null
            if (mode === 'recorded_hls' && !playlistPath) {
                return null
            }
            if (
                mode === 'recorded_response' &&
                (typeof fixture.responsePath !== 'string' ||
                    fixture.responsePath.trim().length === 0)
            ) {
                return null
            }
            if (mode === 'synthetic_hls' && !playlistPath) {
                return null
            }
            if (mode === 'synthetic_hls' && !syntheticHls) {
                return null
            }

            return {
                id: fixture.id.trim(),
                sourceUrl: fixture.sourceUrl.trim(),
                mode,
                playlistPath,
                syntheticHls,
                chunkTranscriptionsPath:
                    typeof fixture.chunkTranscriptionsPath === 'string' &&
                    fixture.chunkTranscriptionsPath.trim().length > 0
                        ? fixture.chunkTranscriptionsPath.trim()
                        : null,
                responsePath:
                    typeof fixture.responsePath === 'string' &&
                    fixture.responsePath.trim().length > 0
                        ? fixture.responsePath.trim()
                        : null,
                responseStatus:
                    Number.isInteger(fixture.responseStatus) &&
                    fixture.responseStatus >= 100 &&
                    fixture.responseStatus <= 599
                        ? fixture.responseStatus
                        : 200,
            }
        })
        .filter(Boolean)

    cachedMediaTranscriptionFixtureManifest = {
        fixtures: normalizedFixtures,
    }

    return cachedMediaTranscriptionFixtureManifest
}

async function resolveMediaTranscriptionFixture({
    fixtureId = null,
    mediaUrl = null,
}) {
    const manifest = await loadMediaTranscriptionFixtureManifest()
    const normalizedMediaUrl = normalizeComparableUrl(mediaUrl)

    return (
        manifest.fixtures.find((fixture) => {
            if (fixtureId && fixture.id !== fixtureId) {
                return false
            }

            if (normalizedMediaUrl.length === 0) {
                return true
            }

            return (
                normalizeComparableUrl(fixture.sourceUrl) ===
                    normalizedMediaUrl || fixture.sourceUrl === mediaUrl
            )
        }) ?? null
    )
}

async function loadMediaTranscriptionFixtureResponse(fixture) {
    if (
        typeof fixture.responsePath !== 'string' ||
        fixture.responsePath.trim().length === 0
    ) {
        throw new Error(`Fixture ${fixture.id} is missing responsePath`)
    }

    const absolutePath = resolveFixturePath(fixture.responsePath)
    const payload = JSON.parse(await readFile(absolutePath, 'utf8'))
    const responsePayload = isRecord(payload?.response)
        ? payload.response
        : payload
    if (!isRecord(responsePayload)) {
        throw new Error(`Fixture ${fixture.id} response must be an object`)
    }

    return responsePayload
}

function normalizeFixtureChunkResponse(value) {
    if (!isRecord(value)) {
        throw new Error('Chunk fixture response must be an object')
    }

    const rawSegments = Array.isArray(value.segments) ? value.segments : []
    const normalizedSegments = rawSegments
        .filter((segment) => isRecord(segment))
        .map((segment) => ({
            start:
                typeof segment.start === 'number' &&
                Number.isFinite(segment.start)
                    ? segment.start
                    : 0,
            end:
                typeof segment.end === 'number' && Number.isFinite(segment.end)
                    ? segment.end
                    : 0,
            text: typeof segment.text === 'string' ? segment.text : '',
        }))

    const rawInfo = isRecord(value.transcription_info)
        ? value.transcription_info
        : {}

    const language =
        typeof rawInfo.language === 'string' &&
        rawInfo.language.trim().length > 0
            ? rawInfo.language.trim()
            : typeof value.language === 'string' &&
                value.language.trim().length > 0
              ? value.language.trim()
              : undefined
    const duration =
        typeof rawInfo.duration === 'number' &&
        Number.isFinite(rawInfo.duration)
            ? rawInfo.duration
            : typeof value.duration === 'number' &&
                Number.isFinite(value.duration)
              ? value.duration
              : undefined
    const durationAfterVad =
        typeof rawInfo.duration_after_vad === 'number' &&
        Number.isFinite(rawInfo.duration_after_vad)
            ? rawInfo.duration_after_vad
            : undefined

    return {
        text: typeof value.text === 'string' ? value.text : '',
        segments: normalizedSegments,
        transcription_info: {
            language,
            duration,
            duration_after_vad: durationAfterVad,
        },
    }
}

async function loadMediaTranscriptionFixtureChunkResponses(fixture) {
    if (
        typeof fixture.chunkTranscriptionsPath !== 'string' ||
        fixture.chunkTranscriptionsPath.trim().length === 0
    ) {
        throw new Error(
            `Fixture ${fixture.id} is missing chunkTranscriptionsPath`,
        )
    }

    const absolutePath = resolveFixturePath(fixture.chunkTranscriptionsPath)
    const payload = JSON.parse(await readFile(absolutePath, 'utf8'))
    const chunkEntries = Array.isArray(payload?.chunks) ? payload.chunks : []
    if (chunkEntries.length === 0) {
        throw new Error(
            `Fixture ${fixture.id} has no chunk transcription entries`,
        )
    }

    const byChunkIndex = new Map()
    const normalizedChunks = chunkEntries.map((entry) => {
        if (!isRecord(entry)) {
            throw new Error(
                `Fixture ${fixture.id} chunk entry must be an object`,
            )
        }

        const chunkIndex = Number.parseInt(String(entry.chunkIndex), 10)
        if (!Number.isInteger(chunkIndex) || chunkIndex < 0) {
            throw new Error(
                `Fixture ${fixture.id} has invalid chunkIndex: ${String(entry.chunkIndex)}`,
            )
        }

        if (byChunkIndex.has(chunkIndex)) {
            throw new Error(
                `Fixture ${fixture.id} has duplicate chunkIndex: ${chunkIndex}`,
            )
        }

        const normalized = {
            chunkIndex,
            startMs:
                typeof entry.startMs === 'number' &&
                Number.isFinite(entry.startMs)
                    ? entry.startMs
                    : null,
            endMs:
                typeof entry.endMs === 'number' && Number.isFinite(entry.endMs)
                    ? entry.endMs
                    : null,
            cutReason:
                typeof entry.cutReason === 'string' &&
                entry.cutReason.trim().length > 0
                    ? entry.cutReason.trim()
                    : null,
            contentType:
                typeof entry.contentType === 'string' &&
                entry.contentType.trim().length > 0
                    ? entry.contentType.trim()
                    : null,
            fileName:
                typeof entry.fileName === 'string' &&
                entry.fileName.trim().length > 0
                    ? entry.fileName.trim()
                    : null,
            response: normalizeFixtureChunkResponse(entry.response),
        }

        byChunkIndex.set(chunkIndex, normalized)
        return normalized
    })

    return {
        fixtureId: fixture.id,
        byChunkIndex,
        chunks: normalizedChunks,
    }
}

async function probeMediaTranscriptionFixtureAudio({ fixture, requestId }) {
    if (!fixture.playlistPath) {
        throw new Error(`Fixture ${fixture.id} is missing playlistPath`)
    }
    const resolvedSourceUrl = pathToFileURL(
        resolveFixturePath(fixture.playlistPath),
    ).toString()
    const { mediaPlaylistUrl, mediaPlaylistContents } =
        await resolveHlsMediaPlaylist({
            requestId,
            sourceUrl: resolvedSourceUrl,
        })
    const { initSegmentUrl, mediaDurationMs, segmentEntries } =
        parseRemoteHlsMediaPlaylist({
            mediaPlaylistContents,
            mediaPlaylistUrl,
        })

    if (segmentEntries.length === 0) {
        throw new Error('Fixture media playlist contains no segments')
    }

    const probeChunkEndMs = Math.max(1, Math.min(mediaDurationMs, 30_000))
    const { buffer, remuxDurationMs } = await remuxHlsChunkBuffer({
        chunk: {
            chunkIndex: 0,
            startMs: 0,
            endMs: probeChunkEndMs,
            cutReason: 'fixture-audio-probe',
            targetBoundaryMs: probeChunkEndMs,
            estimatedBytes: null,
        },
        initSegmentUrl,
        mediaPlaylistUrl,
        requestId,
        segmentEntries,
    })

    if (buffer.length === 0) {
        throw new Error('Fixture audio probe generated an empty remux output')
    }

    return {
        mediaDurationMs,
        remuxDurationMs,
        segmentCount: segmentEntries.length,
        sourceUrl: resolvedSourceUrl,
    }
}

function resolveMediaTranscriptionAuthToken() {
    return (
        process.env.MEDIA_TRANSCRIPTION_SERVICE_TOKEN?.trim() ||
        process.env.MEDIA_TRANSCRIPTION_SHARED_TOKEN?.trim() ||
        ''
    )
}

const BLOCKED_REMOTE_HOSTNAMES = new Set([
    'localhost',
    'host.docker.internal',
    'metadata.google.internal',
    'kubernetes.default.svc',
    'kubernetes.default.svc.cluster.local',
])
const ALLOWED_REMOTE_PORTS = new Set(['', '80', '443'])
const REMOTE_FETCH_MAX_REDIRECTS = 5
const REMOTE_MEDIA_MAX_BYTES = 4 * 1024 * 1024 * 1024
const REMOTE_MEDIA_FETCH_TIMEOUT_MS = 30 * 60 * 1000
// One list per family: a BlockList also matches IPv4 addresses against its
// IPv4-mapped IPv6 rule (::ffff:0:0/96), which would block every IPv4 host.
const blockedRemoteIpv4Addresses = new BlockList()
const blockedRemoteIpv6Addresses = new BlockList()

for (const [network, prefix] of [
    ['0.0.0.0', 8],
    ['10.0.0.0', 8],
    ['100.64.0.0', 10],
    ['127.0.0.0', 8],
    ['169.254.0.0', 16],
    ['172.16.0.0', 12],
    ['192.0.0.0', 24],
    ['192.0.2.0', 24],
    ['192.88.99.0', 24],
    ['192.168.0.0', 16],
    ['198.18.0.0', 15],
    ['198.51.100.0', 24],
    ['203.0.113.0', 24],
    ['224.0.0.0', 4],
    ['240.0.0.0', 4],
]) {
    blockedRemoteIpv4Addresses.addSubnet(network, prefix, 'ipv4')
}

for (const [network, prefix] of [
    ['::', 96],
    ['::ffff:0:0', 96],
    ['64:ff9b::', 96],
    ['64:ff9b:1::', 48],
    ['100::', 64],
    ['2001::', 23],
    ['2001:db8::', 32],
    ['2002::', 16],
    ['fc00::', 7],
    ['fe80::', 10],
    ['fec0::', 10],
    ['ff00::', 8],
]) {
    blockedRemoteIpv6Addresses.addSubnet(network, prefix, 'ipv6')
}

function createBlockedRemoteUrlError() {
    return Object.assign(new Error('Blocked remote media URL'), {
        statusCode: 422,
    })
}

function isBlockedRemoteAddress(address) {
    const family = isIP(address)
    if (family === 4) return blockedRemoteIpv4Addresses.check(address, 'ipv4')
    if (family === 6) return blockedRemoteIpv6Addresses.check(address, 'ipv6')
    return true
}

// Read MEMEX_OUTBOUND_PRIVATE_HOSTS from the server environment for local
// and self-hosted media hosts.
function isConfiguredPrivateRemoteHost(url) {
    const configuredHosts = (process.env.MEMEX_OUTBOUND_PRIVATE_HOSTS ?? '')
        .split(',')
        .map((host) => host.trim().toLowerCase())
        .filter(Boolean)
    return (
        configuredHosts.includes(url.hostname.toLowerCase()) ||
        configuredHosts.includes(url.host.toLowerCase())
    )
}

async function lookupRemoteAddresses(hostname) {
    return isIP(hostname) !== 0
        ? [hostname]
        : lookup(hostname, { all: true, verbatim: true }).then(
              (records) => records.map((record) => record.address),
              () => [],
          )
}

// Returns the addresses that were checked, so the connection can be bound to
// them instead of resolving the name again. Configured private hosts are
// trusted by the operator and come back without addresses.
async function resolvePublicRemoteDestination(rawUrl) {
    let url
    try {
        url = new URL(rawUrl)
    } catch {
        throw createBlockedRemoteUrlError()
    }

    if (
        (url.protocol !== 'http:' && url.protocol !== 'https:') ||
        url.username ||
        url.password
    ) {
        throw createBlockedRemoteUrlError()
    }
    if (isConfiguredPrivateRemoteHost(url)) {
        return { url, addresses: [] }
    }
    if (!ALLOWED_REMOTE_PORTS.has(url.port)) {
        throw createBlockedRemoteUrlError()
    }

    const hostname = url.hostname
        .toLowerCase()
        .replace(/\.$/, '')
        .replace(/^\[|\]$/g, '')
    if (
        !hostname ||
        BLOCKED_REMOTE_HOSTNAMES.has(hostname) ||
        hostname.endsWith('.local') ||
        hostname.endsWith('.internal') ||
        hostname.endsWith('.localhost')
    ) {
        throw createBlockedRemoteUrlError()
    }

    const addresses = await lookupRemoteAddresses(hostname)
    if (addresses.length === 0 || addresses.some(isBlockedRemoteAddress)) {
        throw createBlockedRemoteUrlError()
    }

    return { url, addresses }
}

function pickRemoteAddress(addresses) {
    return addresses.find((address) => isIP(address) === 4) ?? addresses[0]
}

function decodeRemoteResponseBody(upstream, headers) {
    const encoding = headers.get('content-encoding')?.trim().toLowerCase()
    const decoder =
        encoding === 'gzip'
            ? createGunzip()
            : encoding === 'br'
              ? createBrotliDecompress()
              : encoding === 'deflate'
                ? createInflate()
                : null
    if (!decoder) return upstream

    headers.delete('content-encoding')
    headers.delete('content-length')
    upstream.on('error', (error) => decoder.destroy(error))
    return upstream.pipe(decoder)
}

// One request hop, connected to a checked address. Same transport as
// server/src/services/safe-outbound-node-transport.ts.
function requestRemoteDestination({ url, addresses }, init) {
    return new Promise((resolvePromise, reject) => {
        const address = pickRemoteAddress(addresses)
        const family = address ? isIP(address) : 0
        const headers = { 'accept-encoding': 'gzip, deflate, br' }
        new Headers(init.headers).forEach((value, name) => {
            if (name !== 'accept-encoding') {
                headers[name] = value
            }
        })
        const upstreamRequest = (
            url.protocol === 'https:' ? https : http
        ).request(
            url,
            {
                method: init.method ?? 'GET',
                headers,
                agent: false,
                ...(address
                    ? {
                          lookup: (_hostname, options, callback) => {
                              if (options.all) {
                                  callback(null, [{ address, family }])
                                  return
                              }
                              callback(null, address, family)
                          },
                      }
                    : {}),
                signal: init.signal ?? undefined,
            },
            (upstream) => {
                // This runs on a later network event, outside the Promise
                // executor, so anything thrown here would crash the process.
                try {
                    const status = upstream.statusCode ?? 502
                    if (status < 200 || status > 599) {
                        throw new Error(
                            `Remote server returned unsupported status ${status}`,
                        )
                    }
                    const responseHeaders = new Headers()
                    for (
                        let index = 0;
                        index < upstream.rawHeaders.length;
                        index += 2
                    ) {
                        responseHeaders.append(
                            upstream.rawHeaders[index],
                            upstream.rawHeaders[index + 1],
                        )
                    }
                    if (
                        init.method === 'HEAD' ||
                        [204, 205, 304].includes(status)
                    ) {
                        upstream.resume()
                        resolvePromise(
                            new Response(null, {
                                status,
                                headers: responseHeaders,
                            }),
                        )
                        return
                    }
                    resolvePromise(
                        new Response(
                            Readable.toWeb(
                                decodeRemoteResponseBody(
                                    upstream,
                                    responseHeaders,
                                ),
                            ),
                            {
                                status,
                                statusText: upstream.statusMessage,
                                headers: responseHeaders,
                            },
                        ),
                    )
                } catch (error) {
                    upstream.destroy()
                    reject(error)
                }
            },
        )
        upstreamRequest.on('error', reject)
        upstreamRequest.end()
    })
}

function fetchPublicRemoteUrl(
    rawUrl,
    init = {},
    resolveDestination = resolvePublicRemoteDestination,
) {
    return fetchPublicRemoteUrlWithEffect(rawUrl, init, resolveDestination, {
        createBlockedRemoteUrlError,
        maxRedirects: REMOTE_FETCH_MAX_REDIRECTS,
        requestRemoteDestination,
    })
}

async function downloadRemoteMediaToFile({ mediaUrl, outputPath }) {
    const { response } = await fetchPublicRemoteUrl(mediaUrl, {
        signal: AbortSignal.timeout(REMOTE_MEDIA_FETCH_TIMEOUT_MS),
    })
    if (!response.ok || !response.body) {
        throw new Error(`Failed to download remote media (${response.status})`)
    }

    let totalBytes = 0
    await pipeline(
        Readable.fromWeb(response.body),
        async function* limitBytes(source) {
            for await (const chunk of source) {
                totalBytes += chunk.length
                if (totalBytes > REMOTE_MEDIA_MAX_BYTES) {
                    throw new Error('Remote media exceeded size limit')
                }
                yield chunk
            }
        },
        createWriteStream(outputPath),
    )
}

function isFixtureFileUrl(url) {
    if (!isMediaTranscriptionTestModeEnabled()) {
        return false
    }

    try {
        const parsed = new URL(url)
        return (
            parsed.protocol === 'file:' &&
            fileURLToPath(parsed).startsWith(
                `${MEDIA_TRANSCRIPTION_TEST_FIXTURE_ROOT_PATH.replace(/[\\/]+$/, '')}${sep}`,
            )
        )
    } catch {
        return false
    }
}

// Segment URIs come from a stranger's playlist, and ffmpeg opens whatever they
// name. Fixture playlists are the only source allowed to reference local files.
async function assertHlsSegmentsAllowed({
    initSegmentUrl,
    mediaPlaylistUrl,
    segmentEntries,
}) {
    const segmentUrls = [
        ...(initSegmentUrl ? [initSegmentUrl] : []),
        ...segmentEntries.flatMap((segment) =>
            segment.initSegment
                ? [segment.initSegment.url, segment.url]
                : [segment.url],
        ),
    ]

    if (isFixtureFileUrl(mediaPlaylistUrl)) {
        if (!segmentUrls.every(isFixtureFileUrl)) {
            throw createBlockedRemoteUrlError()
        }
        return
    }

    const urlsByOrigin = new Map()
    for (const segmentUrl of segmentUrls) {
        urlsByOrigin.set(new URL(segmentUrl).origin, segmentUrl)
    }
    await Promise.all(
        [...urlsByOrigin.values()].map((segmentUrl) =>
            resolvePublicRemoteDestination(segmentUrl),
        ),
    )
}

const HLS_EGRESS_PROXY_MAX_HEAD_BYTES = 64 * 1024
let hlsEgressProxyUrlPromise = null

// ffmpeg resolves names and follows segment redirects on its own. For remote
// HLS it gets `http_proxy` pointing here, so every connection it opens, each
// redirect included, passes the remote URL policy and goes to a checked
// address. `https` reaches this proxy as CONNECT through ffmpeg's `httpproxy`.
async function openHlsEgressConnection(client, head) {
    const headEnd = head.indexOf('\r\n\r\n')
    const lineEnd = head.indexOf('\r\n')
    const [method, target, version] = head
        .subarray(0, lineEnd)
        .toString('latin1')
        .split(' ')
    const isConnect = method === 'CONNECT'
    const url = new URL(isConnect ? `https://${target}/` : target)
    if (!isConnect && url.protocol !== 'http:') {
        throw createBlockedRemoteUrlError()
    }

    const { addresses } = await resolvePublicRemoteDestination(url)
    const upstream = connectTcp({
        host: pickRemoteAddress(addresses) ?? url.hostname,
        port: Number(url.port) || (isConnect ? 443 : 80),
    })
    client.once('close', () => upstream.destroy())
    upstream.once('close', () => client.destroy())
    upstream.on('error', () => undefined)
    if (client.destroyed) upstream.destroy()
    await once(upstream, 'connect')

    if (isConnect) {
        client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
        upstream.write(head.subarray(headEnd + 4))
    } else {
        upstream.write(
            Buffer.concat([
                Buffer.from(
                    `${method} ${url.pathname}${url.search} ${version}`,
                    'latin1',
                ),
                head.subarray(lineEnd),
            ]),
        )
    }
    client.pipe(upstream)
    upstream.pipe(client)
    client.resume()
}

function handleHlsEgressProxyConnection(client) {
    let head = Buffer.alloc(0)
    client.on('error', () => undefined)
    const onData = (chunk) => {
        head = Buffer.concat([head, chunk])
        if (head.indexOf('\r\n\r\n') === -1) {
            if (head.length > HLS_EGRESS_PROXY_MAX_HEAD_BYTES) {
                client.destroy()
            }
            return
        }
        client.off('data', onData)
        client.pause()
        openHlsEgressConnection(client, head).catch(() => {
            client.end(
                'HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n',
            )
        })
    }
    client.on('data', onData)
}

function getHlsEgressProxyUrl() {
    hlsEgressProxyUrlPromise ??= new Promise((resolvePromise, reject) => {
        const server = createNetServer(handleHlsEgressProxyConnection)
        server.once('error', reject)
        server.listen(0, '127.0.0.1', () => {
            server.unref()
            resolvePromise(`http://127.0.0.1:${server.address().port}`)
        })
    }).catch((error) => {
        hlsEgressProxyUrlPromise = null
        throw error
    })
    return hlsEgressProxyUrlPromise
}

// The playlist goes in on stdin so `file` can stay off the whitelist: ffmpeg
// applies that list to everything the playlist and its segments go on to open.
async function buildHlsFfmpegInput({
    mediaPlaylistUrl,
    playlistContents,
    playlistPath,
}) {
    if (isFixtureFileUrl(mediaPlaylistUrl)) {
        await writeFile(playlistPath, playlistContents, 'utf8')
        return {
            args: [
                '-protocol_whitelist',
                'file,http,https,tcp,tls',
                '-allowed_extensions',
                'ALL',
                '-i',
                playlistPath,
            ],
            env: undefined,
            stdinText: null,
        }
    }

    return {
        args: [
            '-protocol_whitelist',
            'pipe,http,https,httpproxy,tcp,tls,crypto',
            '-f',
            'hls',
            '-i',
            'pipe:0',
        ],
        env: {
            ...process.env,
            http_proxy: await getHlsEgressProxyUrl(),
            no_proxy: '',
        },
        stdinText: playlistContents,
    }
}

// One transcription downloads thousands of segments from one or two CDN hosts.
// Each host is resolved and checked once per request and every segment
// connection is pinned to those addresses, instead of one DNS lookup per
// segment (a failed lookup reads as a blocked URL).
function createHlsSegmentDownloads() {
    const destinationsByOrigin = new Map()
    const resolveDestination = async (rawUrl) => {
        let url
        try {
            url = new URL(rawUrl)
        } catch {
            throw createBlockedRemoteUrlError()
        }
        if (url.username || url.password) {
            throw createBlockedRemoteUrlError()
        }
        let destination = destinationsByOrigin.get(url.origin)
        if (!destination) {
            destination = resolvePublicRemoteDestination(url.origin)
            destinationsByOrigin.set(url.origin, destination)
        }
        return { url, addresses: (await destination).addresses }
    }
    return {
        fetchRemote: (url, init) =>
            fetchPublicRemoteUrl(url, init, resolveDestination),
        runInQueue: createConcurrencyLimiter(HLS_SEGMENT_DOWNLOAD_CONCURRENCY),
    }
}

function buildSegmentHlsFfmpegInput(params) {
    return buildSegmentHlsFfmpegInputWithEffect({
        ...params,
        buildHlsFfmpegInput,
        isFixtureFileUrl,
        segmentTimeoutMs: HLS_SEGMENT_FETCH_TIMEOUT_MS,
    })
}

function rejectUnauthorizedSessionRequest(request, response) {
    const expectedToken = resolveMediaTranscriptionAuthToken()
    if (!expectedToken) {
        sendJson(response, 500, {
            error: 'Missing MEDIA_TRANSCRIPTION_SERVICE_TOKEN configuration',
        })
        return true
    }
    if (!isAuthorizedBearer(request, expectedToken)) {
        sendJson(response, 401, { error: 'Unauthorized' })
        return true
    }
    return false
}

function isAuthorizedBearer(request, expectedToken) {
    const authorizationHeader = extractIncomingHeader(request, 'authorization')
    const bearerToken = authorizationHeader.startsWith('Bearer ')
        ? authorizationHeader.slice(7).trim()
        : ''

    return expectedToken.length > 0 && bearerToken === expectedToken
}

function corsHeadersForRequest(request) {
    const origin = extractIncomingHeader(request, 'origin')
    return {
        'access-control-allow-origin': origin || '*',
        'access-control-allow-headers':
            'authorization, content-type, x-request-id',
        'access-control-allow-methods': 'GET, POST, OPTIONS',
        vary: 'origin',
    }
}

function getRequiredEnv(name) {
    const value = process.env[name]?.trim()
    if (!value) {
        throw Object.assign(new Error(`Missing ${name} configuration`), {
            statusCode: 500,
        })
    }
    return value
}

// The transcription runtime sends progress updates through the Memex REST API.
function createAdminRpcCaller() {
    const apiUrl = getRequiredEnv('MEMEX_API_URL').replace(/\/+$/g, '')
    const serviceRoleKey = getRequiredEnv('MEMEX_SERVICE_ROLE_KEY')
    return async (rpcName, params) => {
        const response = await fetch(`${apiUrl}/api/v1/rest/rpc/${rpcName}`, {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                'x-memex-key': serviceRoleKey,
                authorization: `Bearer ${serviceRoleKey}`,
            },
            body: JSON.stringify(params),
        })
        const body = await response.text()
        if (!response.ok) {
            throw new Error(`HTTP ${response.status}: ${body}`)
        }
    }
}

// Latest transcription attempt per processing request and video, so a retried
// request's writes wait for and replace the earlier attempt's writes.
const transcriptionProgressAttempts = new Map()

function toTranscriptionProgressMs(value) {
    const parsed = Number(value)
    return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed) : null
}

function toTranscriptionProgressSegments(segments) {
    return (Array.isArray(segments) ? segments : []).map((segment) => ({
        start: segment.start,
        end: segment.end,
        text: segment.text,
    }))
}

// Reports live transcription progress for one video of a content processing
// request. Writes are a side channel: they run one at a time in call order,
// never throw, and never block the transcription that triggers them.
function createTranscriptionProgressReporter({ progress, requestId }) {
    const processingRequestId =
        typeof progress?.processingRequestId === 'string'
            ? progress.processingRequestId.trim()
            : ''
    const mediaKey =
        typeof progress?.mediaKey === 'string' ? progress.mediaKey.trim() : ''
    if (!processingRequestId || !mediaKey) {
        return null
    }

    const logWriteFailure = (rpcName, error) => {
        console.warn(
            JSON.stringify({
                event: 'transcription_progress_write_failed',
                requestId,
                processingRequestId,
                mediaKey,
                rpcName,
                message: error instanceof Error ? error.message : String(error),
            }),
        )
    }

    let callRpc
    try {
        callRpc = createAdminRpcCaller()
    } catch (error) {
        logWriteFailure('create-client', error)
        return null
    }

    const attemptKey = `${processingRequestId}:${mediaKey}`
    const previousAttempt = transcriptionProgressAttempts.get(attemptKey)
    if (previousAttempt) {
        previousAttempt.superseded = true
    }
    const attempt = {
        closed: false,
        superseded: false,
        tail: previousAttempt?.tail ?? Promise.resolve(),
    }
    transcriptionProgressAttempts.set(attemptKey, attempt)

    const enqueue = (rpcName, params) => {
        if (attempt.closed) {
            return
        }

        attempt.tail = attempt.tail
            .then(async () => {
                if (attempt.superseded) {
                    return
                }

                await callRpc(rpcName, {
                    p_request_id: processingRequestId,
                    p_media_key: mediaKey,
                    ...params,
                })
            })
            .catch((error) => logWriteFailure(rpcName, error))
    }

    enqueue('start_content_processing_transcription', {})

    return {
        // Drops writes from work that outlives the response, such as chunks
        // still in flight after another chunk failed the request.
        close: () => {
            attempt.closed = true
            void attempt.tail.then(() => {
                if (transcriptionProgressAttempts.get(attemptKey) === attempt) {
                    transcriptionProgressAttempts.delete(attemptKey)
                }
            })
        },
        hooks: {
            onChunkPlan: ({ chunkCount = null, mediaDurationMs = null }) =>
                enqueue('update_content_processing_transcription_progress', {
                    p_stage: 'transcribing',
                    p_total_chunks: chunkCount,
                    p_media_duration_ms:
                        toTranscriptionProgressMs(mediaDurationMs),
                }),
            onSpeakerReconciliationStart: () =>
                enqueue('update_content_processing_transcription_progress', {
                    p_stage: 'identifying-speakers',
                    p_total_chunks: null,
                    p_media_duration_ms: null,
                }),
            onChunkTranscription: ({ chunkIndex, endMs, segments, startMs }) =>
                enqueue('record_content_processing_transcript_chunk', {
                    p_chunk_index: chunkIndex,
                    p_start_ms: toTranscriptionProgressMs(startMs) ?? 0,
                    p_end_ms: toTranscriptionProgressMs(endMs),
                    p_segments: toTranscriptionProgressSegments(segments),
                }),
        },
    }
}

function getAudioRecordingChunkExtension(mimeType) {
    const normalized = String(mimeType ?? '')
        .split(';')[0]
        .trim()
        .toLowerCase()
    if (normalized === 'audio/webm' || normalized === 'video/webm') {
        return 'webm'
    }
    if (normalized === 'audio/mp4' || normalized === 'audio/aac') {
        return 'm4a'
    }
    if (normalized === 'video/mp4') {
        return 'mp4'
    }
    if (normalized === 'audio/wav' || normalized === 'audio/x-wav') {
        return 'wav'
    }
    if (normalized === 'audio/mpeg' || normalized === 'audio/mp3') {
        return 'mp3'
    }
    if (normalized === 'audio/ogg' || normalized === 'application/ogg') {
        return 'ogg'
    }
    if (normalized === 'audio/opus') {
        return 'opus'
    }
    return 'bin'
}

function getAudioRecordingChunkContentType(mimeType) {
    const normalized = String(mimeType ?? '')
        .split(';')[0]
        .trim()
        .toLowerCase()
    if (normalized === 'audio/webm' || normalized === 'video/webm') {
        return 'audio/webm'
    }
    if (normalized === 'audio/mpeg' || normalized === 'audio/mp3') {
        return 'audio/mpeg'
    }
    if (normalized === 'audio/ogg' || normalized === 'application/ogg') {
        return 'audio/ogg'
    }
    if (normalized === 'audio/opus') {
        return 'audio/opus'
    }
    return normalized || 'application/octet-stream'
}

function serializeErrorDetails(error, depth = 0) {
    if (depth >= 4) {
        return {
            message: 'Error cause chain truncated',
        }
    }

    if (error instanceof GroqUpstreamError) {
        return {
            name: error.name,
            message: error.message,
            status: error.status,
            requestId: error.requestId,
            region: error.region,
            cfRay: error.cfRay,
            bodySnippet: normalizeErrorBodySnippet(error.body),
            stack: error.stack ?? null,
        }
    }

    if (error instanceof DeepInfraUpstreamError) {
        return {
            name: error.name,
            message: error.message,
            status: error.status,
            requestId: error.requestId,
            bodySnippet: normalizeErrorBodySnippet(error.body),
            stack: error.stack ?? null,
        }
    }

    if (error instanceof Error) {
        return {
            name: error.name,
            message: error.message,
            stack: error.stack ?? null,
            cause:
                error.cause != null
                    ? serializeErrorCauseDetails(error.cause, depth + 1)
                    : null,
        }
    }

    if (typeof error === 'object' && error != null) {
        return serializeErrorCauseDetails(error, depth + 1)
    }

    return {
        message: String(error),
    }
}

function serializeErrorCauseDetails(value, depth = 0) {
    if (depth >= 4) {
        return {
            message: 'Error cause chain truncated',
        }
    }

    if (value instanceof Error) {
        return serializeErrorDetails(value, depth + 1)
    }

    if (Array.isArray(value)) {
        return value.map((entry) =>
            serializeErrorCauseDetails(entry, depth + 1),
        )
    }

    if (typeof value === 'object' && value != null) {
        try {
            return Object.fromEntries(
                Object.entries(value).map(([key, entry]) => [
                    key,
                    serializeErrorCauseDetails(entry, depth + 1),
                ]),
            )
        } catch {
            return {
                message: String(value),
            }
        }
    }

    return value
}

function createStageError(stage, error, details = {}) {
    const errorDetails = serializeErrorDetails(error)
    const message =
        typeof errorDetails.message === 'string' &&
        errorDetails.message.length > 0
            ? `${stage}: ${errorDetails.message}`
            : stage

    return new Error(message, {
        cause: {
            stage,
            details,
            error: errorDetails,
        },
    })
}

function readRequestBody(request) {
    return new Promise((resolve, reject) => {
        const chunks = []

        request.on('data', (chunk) => {
            chunks.push(chunk)
        })
        request.on('end', () => {
            resolve(Buffer.concat(chunks).toString('utf8'))
        })
        request.on('error', reject)
    })
}

async function readJsonBody(request) {
    const body = await readRequestBody(request)
    return body.trim().length === 0 ? {} : JSON.parse(body)
}

function readRequestBuffer(request, { maxBytes }) {
    return new Promise((resolve, reject) => {
        const chunks = []
        let totalBytes = 0
        let rejected = false

        request.on('data', (chunk) => {
            if (rejected) {
                return
            }

            const buffer = Buffer.from(chunk)
            totalBytes += buffer.length
            if (totalBytes > maxBytes) {
                rejected = true
                reject(
                    Object.assign(
                        new Error(
                            `Request body exceeds ${maxBytes} byte image conversion limit`,
                        ),
                        {
                            statusCode: 413,
                        },
                    ),
                )
                return
            }

            chunks.push(buffer)
        })
        request.on('end', () => {
            if (!rejected) {
                resolve(Buffer.concat(chunks))
            }
        })
        request.on('error', (error) => {
            if (!rejected) {
                reject(error)
            }
        })
    })
}

function parseIntegerInRange(value, fallback, min, max) {
    const parsed = Number.parseInt(String(value ?? ''), 10)
    if (!Number.isFinite(parsed)) {
        return fallback
    }

    return Math.min(max, Math.max(min, parsed))
}

function parseOptionalPositiveInteger(value) {
    const parsed = Number.parseInt(String(value ?? ''), 10)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}

function parseBooleanOption(value, fallback) {
    if (typeof value === 'boolean') {
        return value
    }
    if (typeof value !== 'string') {
        return fallback
    }

    const normalized = value.trim().toLowerCase()
    if (normalized === 'true') {
        return true
    }
    if (normalized === 'false') {
        return false
    }

    return fallback
}

function buildImageScaleFilter({ maxHeight, maxWidth }) {
    if (!maxHeight && !maxWidth) {
        return null
    }

    if (maxWidth && maxHeight) {
        return `scale='min(iw,${maxWidth})':'min(ih,${maxHeight})':force_original_aspect_ratio=decrease`
    }

    if (maxWidth) {
        return `scale='min(iw,${maxWidth})':-2`
    }

    return `scale=-2:'min(ih,${maxHeight})'`
}

async function convertImageBufferToWebp({
    inputBuffer,
    maxHeight = null,
    maxWidth = null,
    quality = IMAGE_CONVERSION_DEFAULT_QUALITY,
    requestId,
}) {
    if (!Buffer.isBuffer(inputBuffer) || inputBuffer.length === 0) {
        throw Object.assign(new Error('Missing image body'), {
            statusCode: 400,
        })
    }

    return new Promise((resolve, reject) => {
        const startedAt = Date.now()
        const ffmpegBin = resolveFfmpegBin()
        const scaleFilter = buildImageScaleFilter({ maxHeight, maxWidth })
        let tempDir
        let outputPath
        let ffmpeg
        const stderrChunks = []
        let settled = false

        const settle = (handler) => (value) => {
            if (settled) {
                return
            }
            settled = true
            clearTimeout(timeoutHandle)
            Promise.resolve(
                tempDir
                    ? rm(tempDir, { force: true, recursive: true })
                    : undefined,
            )
                .catch(() => {})
                .finally(() => handler(value))
        }
        const rejectOnce = settle(reject)
        const resolveOnce = settle(resolve)

        const timeoutHandle = setTimeout(() => {
            ffmpeg?.kill('SIGKILL')
            rejectOnce(
                createStageError(
                    'image-to-webp',
                    createTimeoutError(
                        `image conversion timed out after ${IMAGE_CONVERSION_TIMEOUT_MS}ms`,
                    ),
                    {
                        ffmpegBin,
                        requestId,
                        timeoutMs: IMAGE_CONVERSION_TIMEOUT_MS,
                    },
                ),
            )
        }, IMAGE_CONVERSION_TIMEOUT_MS)

        ;(async () => {
            tempDir = await mkdtemp(join(tmpdir(), 'memex-image-webp-'))
            outputPath = join(tempDir, 'output.webp')
            const args = [
                '-hide_banner',
                '-loglevel',
                'error',
                '-protocol_whitelist',
                'pipe',
                '-i',
                'pipe:0',
                '-map',
                '0:v:0',
                ...(scaleFilter ? ['-vf', scaleFilter] : []),
                '-c:v',
                'libwebp',
                '-quality',
                String(quality),
                '-compression_level',
                '6',
                '-f',
                'webp',
                outputPath,
            ]
            ffmpeg = spawn(ffmpegBin, args, {
                stdio: ['pipe', 'ignore', 'pipe'],
            })

            logStage(requestId, 'image-to-webp ffmpeg started', {
                inputBytes: inputBuffer.length,
                maxHeight,
                maxWidth,
                quality,
                timeoutMs: IMAGE_CONVERSION_TIMEOUT_MS,
                ffmpegBin,
            })

            ffmpeg.stderr.on('data', (chunk) => {
                stderrChunks.push(Buffer.from(chunk))
            })
            // ffmpeg can exit before consuming stdin when the source format is
            // unsupported (for example an SVG on an image-only build). Without
            // a stream error handler Node treats the resulting EPIPE as
            // unhandled and terminates this service instead of returning the
            // ffmpeg diagnostic to the caller.
            ffmpeg.stdin.on('error', (error) => {
                if (error.code === 'EPIPE') {
                    return
                }

                rejectOnce(
                    createStageError('image-to-webp', error, {
                        ffmpegBin,
                        requestId,
                    }),
                )
            })
            ffmpeg.on('error', (error) => {
                rejectOnce(
                    createStageError('image-to-webp', error, {
                        ffmpegBin,
                        requestId,
                    }),
                )
            })
            ffmpeg.on('close', async (code, signal) => {
                if (code !== 0) {
                    rejectOnce(
                        createStageError(
                            'image-to-webp',
                            new Error(
                                `ffmpeg exited with code ${code}, signal ${signal}: ${Buffer.concat(stderrChunks).toString('utf8').slice(0, 500)}`,
                            ),
                            {
                                code,
                                ffmpegBin,
                                requestId,
                                signal,
                            },
                        ),
                    )
                    return
                }

                let outputBuffer
                try {
                    outputBuffer = await readFile(outputPath)
                } catch (error) {
                    rejectOnce(
                        createStageError('image-to-webp', error, {
                            ffmpegBin,
                            requestId,
                        }),
                    )
                    return
                }

                if (outputBuffer.length === 0) {
                    rejectOnce(
                        createStageError(
                            'image-to-webp',
                            new Error('ffmpeg produced an empty WebP output'),
                            {
                                ffmpegBin,
                                requestId,
                            },
                        ),
                    )
                    return
                }

                const durationMs = Date.now() - startedAt
                logStage(requestId, 'image-to-webp ffmpeg succeeded', {
                    durationMs,
                    inputBytes: inputBuffer.length,
                    outputBytes: outputBuffer.length,
                    quality,
                })
                resolveOnce({
                    buffer: outputBuffer,
                    durationMs,
                    inputBytes: inputBuffer.length,
                    outputBytes: outputBuffer.length,
                    quality,
                })
            })

            ffmpeg.stdin.end(inputBuffer)
        })().catch(rejectOnce)
    })
}

function normalizeRemoteImageConversionPayload(payload) {
    if (!isRecord(payload)) {
        throw Object.assign(new Error('Request body must be a JSON object'), {
            statusCode: 400,
        })
    }

    const sourceUrl = String(payload.sourceUrl ?? '').trim()
    let parsedSourceUrl
    try {
        parsedSourceUrl = new URL(sourceUrl)
    } catch {
        throw Object.assign(new Error('sourceUrl must be a valid URL'), {
            statusCode: 400,
        })
    }

    if (
        parsedSourceUrl.protocol !== 'http:' &&
        parsedSourceUrl.protocol !== 'https:'
    ) {
        throw Object.assign(new Error('sourceUrl must use http or https'), {
            statusCode: 400,
        })
    }

    const bucket = String(payload.bucket ?? '').trim()
    if (bucket !== 'images') {
        throw Object.assign(
            new Error(
                'Only the images bucket is supported for remote conversion',
            ),
            {
                statusCode: 400,
            },
        )
    }

    const path = String(payload.path ?? '')
        .trim()
        .replace(/^\/+/, '')
    const isSupportedImagePath =
        path.startsWith('images/og_meta/') || path.startsWith('images/global/')
    if (!isSupportedImagePath || path.includes('..')) {
        throw Object.assign(
            new Error(
                'Only images/og_meta/ and images/global/ storage paths are supported',
            ),
            {
                statusCode: 400,
            },
        )
    }

    const signedUploadUrl = String(payload.signedUploadUrl ?? '').trim()
    let parsedSignedUploadUrl
    try {
        parsedSignedUploadUrl = new URL(signedUploadUrl)
    } catch {
        throw Object.assign(new Error('signedUploadUrl must be a valid URL'), {
            statusCode: 400,
        })
    }

    if (
        parsedSignedUploadUrl.protocol !== 'http:' &&
        parsedSignedUploadUrl.protocol !== 'https:'
    ) {
        throw Object.assign(
            new Error('signedUploadUrl must use http or https'),
            {
                statusCode: 400,
            },
        )
    }

    const expectedSignedPath = `/object/upload/sign/images/${path}`
    if (!parsedSignedUploadUrl.pathname.endsWith(expectedSignedPath)) {
        throw Object.assign(
            new Error(
                'signedUploadUrl does not match the requested storage path',
            ),
            {
                statusCode: 400,
            },
        )
    }

    if (!parsedSignedUploadUrl.searchParams.has('token')) {
        throw Object.assign(
            new Error('signedUploadUrl must include an upload token'),
            {
                statusCode: 400,
            },
        )
    }

    const defaultMaxDimension = Number.isFinite(
        REMOTE_IMAGE_CONVERSION_DEFAULT_MAX_DIMENSION,
    )
        ? REMOTE_IMAGE_CONVERSION_DEFAULT_MAX_DIMENSION
        : 1200

    return {
        bucket,
        maxHeight:
            parseOptionalPositiveInteger(payload.maxHeight) ??
            defaultMaxDimension,
        maxWidth:
            parseOptionalPositiveInteger(payload.maxWidth) ??
            defaultMaxDimension,
        path,
        quality: parseIntegerInRange(
            payload.quality,
            IMAGE_CONVERSION_DEFAULT_QUALITY,
            1,
            100,
        ),
        signedUploadUrl: parsedSignedUploadUrl.toString(),
        sourceUrl: parsedSourceUrl.toString(),
        upsert: parseBooleanOption(payload.upsert, true),
    }
}

async function fetchRemoteImageBuffer({ maxBytes, requestId, sourceUrl }) {
    const fetchStartedAt = Date.now()
    const { response } = await fetchPublicRemoteUrl(sourceUrl, {
        headers: {
            Accept: 'image/webp,image/*,*/*;q=0.8',
            'User-Agent':
                'Mozilla/5.0 (compatible; MemexBot/1.0; +https://memex.garden)',
        },
    })

    if (!response.ok) {
        throw Object.assign(
            new Error(`Failed to fetch remote image: ${response.status}`),
            {
                statusCode: 422,
            },
        )
    }

    const contentLength = Number.parseInt(
        response.headers.get('content-length') ?? '',
        10,
    )
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
        throw Object.assign(
            new Error(
                `Remote image exceeds ${maxBytes} byte image conversion limit`,
            ),
            {
                statusCode: 413,
            },
        )
    }

    const reader = response.body?.getReader()
    if (!reader) {
        const buffer = Buffer.from(await response.arrayBuffer())
        if (buffer.length > maxBytes) {
            throw Object.assign(
                new Error(
                    `Remote image exceeds ${maxBytes} byte image conversion limit`,
                ),
                {
                    statusCode: 413,
                },
            )
        }
        return buffer
    }

    const chunks = []
    let totalBytes = 0
    while (true) {
        const { done, value } = await reader.read()
        if (done) {
            break
        }
        const chunk = Buffer.from(value)
        totalBytes += chunk.length
        if (totalBytes > maxBytes) {
            await reader.cancel()
            throw Object.assign(
                new Error(
                    `Remote image exceeds ${maxBytes} byte image conversion limit`,
                ),
                {
                    statusCode: 413,
                },
            )
        }
        chunks.push(chunk)
    }

    const buffer = Buffer.concat(chunks)
    logStage(requestId, 'remote image download succeeded', {
        durationMs: Date.now() - fetchStartedAt,
        inputBytes: buffer.length,
        sourceUrl,
    })
    return buffer
}

async function uploadWebpToSignedUploadUrl({
    buffer,
    path,
    requestId,
    signedUploadUrl,
    upsert,
}) {
    const uploadStartedAt = Date.now()
    const response = await fetch(signedUploadUrl, {
        method: 'PUT',
        headers: {
            'cache-control': 'max-age=3600',
            'content-type': 'image/webp',
            'x-upsert': upsert ? 'true' : 'false',
        },
        body: buffer,
    })

    if (!response.ok) {
        const responseText = await response.text().catch(() => '')
        throw Object.assign(
            new Error(
                `Signed storage upload failed with status ${response.status}: ${normalizeErrorBodySnippet(responseText)}`,
            ),
            {
                statusCode: 502,
            },
        )
    }

    logStage(requestId, 'remote image WebP upload succeeded', {
        durationMs: Date.now() - uploadStartedAt,
        outputBytes: buffer.length,
        path,
    })
}

async function convertRemoteImageToWebpAndUpload({
    bucket,
    maxHeight,
    maxWidth,
    path,
    quality,
    requestId,
    signedUploadUrl,
    sourceUrl,
    upsert,
}) {
    const inputBuffer = await fetchRemoteImageBuffer({
        maxBytes: IMAGE_CONVERSION_MAX_INPUT_BYTES,
        requestId,
        sourceUrl,
    })
    const converted = await convertImageBufferToWebp({
        inputBuffer,
        maxHeight,
        maxWidth,
        quality,
        requestId,
    })
    await uploadWebpToSignedUploadUrl({
        buffer: converted.buffer,
        path,
        requestId,
        signedUploadUrl,
        upsert,
    })

    return {
        bucket,
        contentType: 'image/webp',
        inputBytes: converted.inputBytes,
        maxHeight,
        maxWidth,
        outputBytes: converted.outputBytes,
        path,
        quality: converted.quality,
        sourceUrl,
    }
}

function collectNormalizedErrorTexts(value, visited = new Set()) {
    if (value == null) {
        return []
    }

    if (typeof value === 'string') {
        const normalized = value.trim().toLowerCase()
        return normalized.length > 0 ? [normalized] : []
    }

    if (typeof value !== 'object') {
        return [String(value).trim().toLowerCase()].filter(
            (text) => text.length > 0,
        )
    }

    if (visited.has(value)) {
        return []
    }
    visited.add(value)

    if (value instanceof Error) {
        return [
            ...collectNormalizedErrorTexts(value.message, visited),
            ...collectNormalizedErrorTexts(value.cause, visited),
        ]
    }

    return Object.values(value).flatMap((entry) =>
        collectNormalizedErrorTexts(entry, visited),
    )
}

function isMissingAudioStreamError(errorOrMessage) {
    const normalizedText =
        collectNormalizedErrorTexts(errorOrMessage).join('\n')
    if (!normalizedText) {
        return false
    }

    return NO_AUDIO_STREAM_ERROR_SIGNATURES.some((signature) =>
        signature.every((pattern) =>
            normalizedText.includes(pattern.toLowerCase()),
        ),
    )
}

function createMissingAudioStreamError(stage, details = {}) {
    return createStageError(stage, new Error('Missing audio stream'), details)
}

function normalizeMissingAudioStreamError(error, stage, details = {}) {
    if (!isMissingAudioStreamError(error)) {
        return error
    }

    return createMissingAudioStreamError(stage, details)
}

function classifyHlsSourceUrl(url) {
    if (!isLikelyHlsUrl(url)) {
        return 'non-hls'
    }

    if (
        /video\.twimg\.com\/(?:amplify_video|ext_tw_video)\/.*\/pl\/mp4a\//i.test(
            url,
        )
    ) {
        return 'twitter-audio-media-playlist'
    }

    if (
        /video\.twimg\.com\/(?:amplify_video|ext_tw_video)\/.*\/pl\/avc1\//i.test(
            url,
        )
    ) {
        return 'twitter-video-media-playlist'
    }

    return 'hls-playlist'
}

function normalizeInputStream(inputStream) {
    if (!inputStream) {
        return null
    }

    return typeof inputStream.getReader === 'function'
        ? Readable.fromWeb(inputStream)
        : inputStream
}

function parseProgressTimeMs(value) {
    if (typeof value !== 'string' || value.trim().length === 0) {
        return null
    }

    const match = value.match(/(\d+):(\d+):(\d+(?:\.\d+)?)/)
    if (!match) {
        return null
    }

    const [, hours, minutes, seconds] = match
    const totalSeconds =
        Number.parseInt(hours, 10) * 3600 +
        Number.parseInt(minutes, 10) * 60 +
        Number.parseFloat(seconds)

    return Math.round(totalSeconds * 1000)
}

function parseSilenceBoundaryMs(line) {
    const match = line.match(/silence_end:\s*(\d+(?:\.\d+)?)/)
    if (!match) {
        return null
    }

    return Math.round(Number.parseFloat(match[1]) * 1000)
}

function isLikelyHlsUrl(url) {
    return typeof url === 'string' && /\.m3u8(?:$|\?)/i.test(url)
}

function parseAudioBitrate(candidateUrl, groupId) {
    const combined = `${groupId ?? ''} ${candidateUrl ?? ''}`
    const match = combined.match(/(?:audio[-_/]|mp4a\/)(\d{4,6})/i)
    if (!match) {
        return Number.POSITIVE_INFINITY
    }

    const parsed = Number.parseInt(match[1], 10)
    return Number.isFinite(parsed) && parsed > 0
        ? parsed
        : Number.POSITIVE_INFINITY
}

function normalizeParsedBitrate(value) {
    return Number.isFinite(value) && value > 0 ? value : null
}

function estimateBytesForDurationMs(durationMs, bitrateBitsPerSecond) {
    if (
        !Number.isFinite(durationMs) ||
        durationMs <= 0 ||
        !Number.isFinite(bitrateBitsPerSecond) ||
        bitrateBitsPerSecond <= 0
    ) {
        return null
    }

    return Math.round((durationMs / 1000) * (bitrateBitsPerSecond / 8))
}

function estimateBytesForRange(range, bitrateBitsPerSecond) {
    return estimateBytesForDurationMs(
        range.endMs - range.startMs,
        bitrateBitsPerSecond,
    )
}

function normalizeChunkStrategy(rawStrategy) {
    const maxChunkDurationMs = Number.parseInt(
        String(rawStrategy?.maxChunkDurationMs ?? ''),
        10,
    )
    const minSilenceSplitChunkMs = Number.parseInt(
        String(rawStrategy?.minSilenceSplitChunkMs ?? ''),
        10,
    )
    const strategy =
        typeof rawStrategy?.strategy === 'string' &&
        rawStrategy.strategy.trim().length > 0
            ? rawStrategy.strategy.trim()
            : 'chunked-default'
    const targetChunkBytes = Number.parseInt(
        String(rawStrategy?.targetChunkBytes ?? ''),
        10,
    )
    const targetChunkDurationMs = Number.parseInt(
        String(rawStrategy?.targetChunkDurationMs ?? ''),
        10,
    )
    const silenceSearchWindowBeforeMs = Number.parseInt(
        String(rawStrategy?.silenceSearchWindowBeforeMs ?? ''),
        10,
    )
    const silenceSearchWindowAfterMs = Number.parseInt(
        String(rawStrategy?.silenceSearchWindowAfterMs ?? ''),
        10,
    )
    const effectiveUploadBudgetBytes = Number.parseInt(
        String(rawStrategy?.effectiveUploadBudgetBytes ?? ''),
        10,
    )
    const shortTargetChunkDurationMs = Number.parseInt(
        String(rawStrategy?.shortTargetChunkDurationMs ?? ''),
        10,
    )
    const longTargetChunkDurationMs = Number.parseInt(
        String(rawStrategy?.longTargetChunkDurationMs ?? ''),
        10,
    )
    const longFormDurationThresholdMs = Number.parseInt(
        String(rawStrategy?.longFormDurationThresholdMs ?? ''),
        10,
    )
    const tailMergeMinDurationMs = Number.parseInt(
        String(rawStrategy?.tailMergeMinDurationMs ?? ''),
        10,
    )
    const providerFetchTimeoutMs = Number.parseInt(
        String(rawStrategy?.providerFetchTimeoutMs ?? ''),
        10,
    )
    const maxTranscriptionAttempts = Number.parseInt(
        String(rawStrategy?.maxTranscriptionAttempts ?? ''),
        10,
    )
    const estimatedInputBitrateBitsPerSecond = Number.parseInt(
        String(rawStrategy?.estimatedInputBitrateBitsPerSecond ?? ''),
        10,
    )
    const forceChunking = rawStrategy?.forceChunking === true

    return {
        estimatedInputBitrateBitsPerSecond:
            Number.isFinite(estimatedInputBitrateBitsPerSecond) &&
            estimatedInputBitrateBitsPerSecond > 0
                ? estimatedInputBitrateBitsPerSecond
                : null,
        maxChunkDurationMs:
            Number.isFinite(maxChunkDurationMs) && maxChunkDurationMs > 0
                ? Math.max(MIN_MERGEABLE_CHUNK_DURATION_MS, maxChunkDurationMs)
                : DEFAULT_MAX_CHUNK_DURATION_MS,
        minSilenceSplitChunkMs:
            Number.isFinite(minSilenceSplitChunkMs) &&
            minSilenceSplitChunkMs > 0
                ? Math.max(
                      MIN_MERGEABLE_CHUNK_DURATION_MS,
                      minSilenceSplitChunkMs,
                  )
                : DEFAULT_MIN_SILENCE_SPLIT_CHUNK_MS,
        maxTranscriptionAttempts:
            Number.isFinite(maxTranscriptionAttempts) &&
            maxTranscriptionAttempts > 0
                ? maxTranscriptionAttempts
                : null,
        effectiveUploadBudgetBytes:
            Number.isFinite(effectiveUploadBudgetBytes) &&
            effectiveUploadBudgetBytes > 0
                ? effectiveUploadBudgetBytes
                : DEFAULT_HLS_EFFECTIVE_UPLOAD_BUDGET_BYTES,
        forceChunking,
        longFormDurationThresholdMs:
            Number.isFinite(longFormDurationThresholdMs) &&
            longFormDurationThresholdMs > 0
                ? longFormDurationThresholdMs
                : DEFAULT_HLS_LONG_FORM_DURATION_THRESHOLD_MS,
        longTargetChunkDurationMs:
            Number.isFinite(longTargetChunkDurationMs) &&
            longTargetChunkDurationMs > 0
                ? longTargetChunkDurationMs
                : HLS_LONG_TARGET_CHUNK_DURATION_MS,
        strategy,
        shortTargetChunkDurationMs:
            Number.isFinite(shortTargetChunkDurationMs) &&
            shortTargetChunkDurationMs > 0
                ? shortTargetChunkDurationMs
                : DEFAULT_HLS_SHORT_TARGET_CHUNK_DURATION_MS,
        silenceSearchWindowAfterMs:
            Number.isFinite(silenceSearchWindowAfterMs) &&
            silenceSearchWindowAfterMs >= 0
                ? silenceSearchWindowAfterMs
                : DEFAULT_SILENCE_WINDOW_AFTER_MS,
        silenceSearchWindowBeforeMs:
            Number.isFinite(silenceSearchWindowBeforeMs) &&
            silenceSearchWindowBeforeMs >= 0
                ? silenceSearchWindowBeforeMs
                : DEFAULT_SILENCE_WINDOW_BEFORE_MS,
        targetChunkBytes:
            Number.isFinite(targetChunkBytes) && targetChunkBytes > 0
                ? targetChunkBytes
                : null,
        targetChunkDurationMs:
            Number.isFinite(targetChunkDurationMs) && targetChunkDurationMs > 0
                ? Math.max(
                      MIN_MERGEABLE_CHUNK_DURATION_MS,
                      targetChunkDurationMs,
                  )
                : DEFAULT_TARGET_CHUNK_DURATION_MS,
        providerFetchTimeoutMs:
            Number.isFinite(providerFetchTimeoutMs) &&
            providerFetchTimeoutMs > 0
                ? providerFetchTimeoutMs
                : null,
        tailMergeMinDurationMs:
            Number.isFinite(tailMergeMinDurationMs) &&
            tailMergeMinDurationMs > 0
                ? tailMergeMinDurationMs
                : DEFAULT_HLS_TAIL_MERGE_MIN_DURATION_MS,
    }
}

function getRequestChunkStrategy(payload) {
    const rawStrategy = isRecord(payload?.chunkStrategy)
        ? payload.chunkStrategy
        : null
    const chunkDurationSeconds = Number(payload?.chunkDurationSeconds)
    if (!Number.isFinite(chunkDurationSeconds) || chunkDurationSeconds <= 0) {
        return rawStrategy
    }

    const chunkDurationMs = Math.max(
        MIN_MERGEABLE_CHUNK_DURATION_MS,
        Math.round(chunkDurationSeconds * 1000),
    )
    return {
        ...rawStrategy,
        longTargetChunkDurationMs: chunkDurationMs,
        maxChunkDurationMs: Math.max(
            chunkDurationMs + 60_000,
            rawStrategy?.maxChunkDurationMs ?? 0,
        ),
        minSilenceSplitChunkMs: Math.max(
            MIN_MERGEABLE_CHUNK_DURATION_MS,
            chunkDurationMs - 60_000,
        ),
        shortTargetChunkDurationMs: chunkDurationMs,
        targetChunkDurationMs: chunkDurationMs,
    }
}

function delay(milliseconds) {
    return new Promise((resolve) => {
        setTimeout(resolve, milliseconds)
    })
}

function resolveErrorStage(error) {
    if (!(error instanceof Error)) {
        return null
    }

    const cause = error.cause
    if (!cause || typeof cause !== 'object') {
        return null
    }

    return typeof cause.stage === 'string' ? cause.stage : null
}

function isLikelyRetryableMessage(message) {
    const normalized = String(message ?? '').toLowerCase()
    return (
        normalized.includes('fetch failed') ||
        normalized.includes('network') ||
        normalized.includes('timed out') ||
        normalized.includes('timeout') ||
        normalized.includes('socket') ||
        normalized.includes('econnreset') ||
        normalized.includes('connection reset') ||
        normalized.includes('connection lost') ||
        normalized.includes('tempor') ||
        normalized.includes('429') ||
        normalized.includes('503')
    )
}

function isGroqNetworkConnectionLostError(error) {
    return (
        error instanceof GroqUpstreamError &&
        error.body
            .toLowerCase()
            .includes(GROQ_NETWORK_CONNECTION_LOST_ERROR_PATTERN)
    )
}

function isTransientHttpStatus(status) {
    return TRANSIENT_HTTP_STATUSES.has(status) || status >= 500
}

function isRetryableGroqUpstreamError(error) {
    if (!(error instanceof GroqUpstreamError)) {
        return false
    }

    return (
        isTransientHttpStatus(error.status) ||
        isGroqNetworkConnectionLostError(error)
    )
}

function isRetryableOperationError(error) {
    if (error instanceof GroqUpstreamError) {
        return isRetryableGroqUpstreamError(error)
    }

    if (error instanceof DeepInfraUpstreamError) {
        return isTransientHttpStatus(error.status)
    }

    if (isMissingAudioStreamError(error)) {
        return false
    }

    const stage = resolveErrorStage(error)
    if (
        stage === 'groq-audio-transcription-fetch' ||
        stage === 'groq-audio-transcription-parse' ||
        stage === 'deepinfra-audio-transcription-fetch' ||
        stage === 'deepinfra-audio-transcription-parse' ||
        stage === 'xai-file-stt-upstream-status' ||
        stage === 'hls-playlist-fetch' ||
        stage === 'hls-silence-analysis' ||
        stage === 'hls-chunk-remux' ||
        stage === 'hls-single-pass-remux'
    ) {
        return true
    }

    return isLikelyRetryableMessage(
        error instanceof Error ? error.message : String(error),
    )
}

async function runWithRetry({
    details = {},
    isRetryable = isRetryableOperationError,
    maxAttempts,
    operation,
    requestId,
    stage,
}) {
    let attempt = 0
    let lastError = null

    while (attempt < maxAttempts) {
        attempt += 1
        const startedAt = Date.now()
        logStage(requestId, `${stage} attempt started`, {
            ...details,
            attempt,
            maxAttempts,
        })

        try {
            const result = await operation(attempt)
            logStage(requestId, `${stage} attempt succeeded`, {
                ...details,
                attempt,
                durationMs: Date.now() - startedAt,
                maxAttempts,
            })
            return result
        } catch (error) {
            lastError = error
            const retryable = attempt < maxAttempts && isRetryable(error)
            logStage(requestId, `${stage} attempt failed`, {
                ...details,
                attempt,
                durationMs: Date.now() - startedAt,
                errorDetails: serializeErrorDetails(error),
                maxAttempts,
                message: error instanceof Error ? error.message : String(error),
                retryable,
            })

            if (!retryable) {
                break
            }

            await delay(
                250 * 2 ** (attempt - 1) + Math.floor(Math.random() * 150),
            )
        }
    }

    throw createStageError(
        `${stage}-retry-exhausted`,
        lastError ?? new Error(`${stage} failed`),
        {
            ...details,
            attempts: attempt,
            retryBudget: maxAttempts,
        },
    )
}

function createTimeoutError(message) {
    const error = new Error(message)
    error.name = 'TimeoutError'
    return error
}

async function runFfmpegCommandWithTimeout({
    args,
    cwd,
    env,
    requestId,
    stage,
    stderrLineHandler = null,
    stdinText = null,
    timeoutMs,
}) {
    return new Promise((resolve, reject) => {
        const startedAt = Date.now()
        const ffmpegBin = resolveFfmpegBin()
        const ffmpeg = spawn(ffmpegBin, args, {
            cwd,
            env,
            stdio: [stdinText == null ? 'ignore' : 'pipe', 'ignore', 'pipe'],
        })
        if (stdinText != null) {
            ffmpeg.stdin.on('error', () => undefined)
            ffmpeg.stdin.end(stdinText)
        }
        const stderrChunks = []
        let settled = false

        logStage(requestId, `${stage} ffmpeg started`, {
            cwd,
            timeoutMs,
            ffmpegBin,
            args: args.join(' '),
        })

        const settle = (handler) => (value) => {
            if (settled) {
                return
            }
            settled = true
            clearTimeout(timeoutHandle)
            handler(value)
        }

        const rejectOnce = settle(reject)
        const resolveOnce = settle(resolve)

        const timeoutHandle = setTimeout(() => {
            ffmpeg.kill('SIGKILL')
            rejectOnce(
                createStageError(
                    stage,
                    createTimeoutError(`ffmpeg timed out after ${timeoutMs}ms`),
                    {
                        args: args.join(' '),
                        cwd,
                        ffmpegBin,
                        requestId,
                        timeoutMs,
                    },
                ),
            )
        }, timeoutMs)

        ffmpeg.stderr.on('data', (chunk) => {
            stderrChunks.push(Buffer.from(chunk))
        })

        if (stderrLineHandler) {
            attachLineHandler(ffmpeg.stderr, stderrLineHandler)
        }

        ffmpeg.on('error', (error) => {
            rejectOnce(
                createStageError(stage, error, {
                    args: args.join(' '),
                    cwd,
                    ffmpegBin,
                    requestId,
                }),
            )
        })
        ffmpeg.on('close', (code, signal) => {
            if (code !== 0) {
                const stderr = Buffer.concat(stderrChunks).toString('utf8')
                const stderrSnippet = stderr.slice(-2_000)
                rejectOnce(
                    createStageError(
                        stage,
                        new Error(
                            isMissingAudioStreamError(stderr)
                                ? 'Missing audio stream'
                                : `ffmpeg exited with code ${code}, signal ${signal}: ${stderrSnippet}`,
                        ),
                        {
                            args: args.join(' '),
                            cwd,
                            code,
                            ffmpegBin,
                            requestId,
                            signal,
                            stderrSnippet,
                        },
                    ),
                )
                return
            }

            logStage(requestId, `${stage} ffmpeg succeeded`, {
                cwd,
                durationMs: Date.now() - startedAt,
                ffmpegBin,
                timeoutMs,
            })
            resolveOnce({
                stderrText: Buffer.concat(stderrChunks).toString('utf8'),
            })
        })
    })
}

function getWavDataByteLength(buffer) {
    if (!Buffer.isBuffer(buffer) || buffer.length < 12) {
        return 0
    }

    let offset = 12
    while (offset + 8 <= buffer.length) {
        const chunkId = buffer.toString('ascii', offset, offset + 4)
        const chunkLength = buffer.readUInt32LE(offset + 4)
        const nextOffset = offset + 8 + chunkLength + (chunkLength % 2)

        if (nextOffset > buffer.length) {
            return 0
        }
        if (chunkId === 'data') {
            return chunkLength
        }

        offset = nextOffset
    }

    return 0
}

function getCanonicalWavDurationMs(buffer) {
    return Math.round(
        (getWavDataByteLength(buffer) / TRANSCRIPTION_AUDIO_BYTES_PER_SECOND) *
            1000,
    )
}

function createNoSpeechTranscriptionResponse(durationAfterVadMs) {
    return {
        text: '',
        segments: [],
        transcription_info: {
            duration_after_vad:
                durationAfterVadMs > 0 ? durationAfterVadMs / 1000 : undefined,
        },
    }
}

async function prepareAudioForSpeechTranscription({
    audioBuffer,
    outputFormat = 'wav',
    requestId,
}) {
    const tempDir = await mkdtemp(
        join(tmpdir(), 'memex-transcription-preprocess-'),
    )
    const inputPath = join(tempDir, 'input')
    const cleanedPath = join(tempDir, 'cleaned.wav')
    const cleanedFlacPath = join(tempDir, 'cleaned.flac')
    const speechOnlyPath = join(tempDir, 'speech-only.wav')

    try {
        await writeFile(inputPath, audioBuffer)
        await runFfmpegCommandWithTimeout({
            args: [
                '-hide_banner',
                '-nostdin',
                '-y',
                '-i',
                inputPath,
                '-map',
                '0:a:0',
                '-vn',
                '-ac',
                '1',
                '-ar',
                String(TRANSCRIPTION_AUDIO_SAMPLE_RATE),
                '-af',
                TRANSCRIPTION_AUDIO_DENOISE_FILTER,
                '-c:a',
                'pcm_s16le',
                cleanedPath,
            ],
            cwd: tempDir,
            requestId,
            stage: 'transcription-audio-denoise',
            timeoutMs: AUDIO_RECORDING_TRANSCRIPTION_FFMPEG_TIMEOUT_MS,
        })

        // The VAD pass keeps reading the canonical 16-bit WAV so its speech
        // duration stays measurable from the WAV data chunk; FLAC is only the
        // lossless upload encoding of the same denoised samples.
        await Promise.all([
            runFfmpegCommandWithTimeout({
                args: [
                    '-hide_banner',
                    '-nostdin',
                    '-y',
                    '-i',
                    cleanedPath,
                    '-af',
                    `silenceremove=start_periods=1:start_duration=${TRANSCRIPTION_VAD_MIN_SPEECH_DURATION_MS / 1000}:start_threshold=${TRANSCRIPTION_VAD_SILENCE_THRESHOLD_DB}dB:stop_periods=-1:stop_duration=${TRANSCRIPTION_VAD_MIN_SPEECH_DURATION_MS / 1000}:stop_threshold=${TRANSCRIPTION_VAD_SILENCE_THRESHOLD_DB}dB`,
                    '-c:a',
                    'pcm_s16le',
                    speechOnlyPath,
                ],
                cwd: tempDir,
                requestId,
                stage: 'transcription-vad-analysis',
                timeoutMs: AUDIO_RECORDING_TRANSCRIPTION_FFMPEG_TIMEOUT_MS,
            }),
            outputFormat === 'flac'
                ? runFfmpegCommandWithTimeout({
                      args: [
                          '-hide_banner',
                          '-nostdin',
                          '-y',
                          '-i',
                          cleanedPath,
                          '-c:a',
                          'flac',
                          cleanedFlacPath,
                      ],
                      cwd: tempDir,
                      requestId,
                      stage: 'transcription-audio-flac-encode',
                      timeoutMs:
                          AUDIO_RECORDING_TRANSCRIPTION_FFMPEG_TIMEOUT_MS,
                  })
                : null,
        ])

        const [cleanedAudio, speechOnlyAudio] = await Promise.all([
            readFile(outputFormat === 'flac' ? cleanedFlacPath : cleanedPath),
            readFile(speechOnlyPath),
        ])
        const speechDurationMs = getCanonicalWavDurationMs(speechOnlyAudio)

        logStage(requestId, 'Prepared audio for transcription', {
            cleanedAudioBytes: cleanedAudio.length,
            inputAudioBytes: audioBuffer.length,
            outputFormat,
            speechDetected:
                speechDurationMs >= TRANSCRIPTION_VAD_MIN_SPEECH_DURATION_MS,
            speechDurationMs,
        })

        return {
            audioBuffer: cleanedAudio,
            contentType: outputFormat === 'flac' ? 'audio/flac' : 'audio/wav',
            fileName: `transcription.${outputFormat}`,
            speechDurationMs,
        }
    } finally {
        await rm(tempDir, { force: true, recursive: true })
    }
}

function formatSeconds(milliseconds) {
    return (milliseconds / 1000).toFixed(3)
}

function selectAudioProfile({ forceTranscode = false }) {
    if (forceTranscode) {
        return {
            mode: 'transcode',
            contentType: 'audio/mp4',
            extension: 'm4a',
            outputArgs: ['-c:a', 'aac', '-b:a', '64k'],
        }
    }

    return {
        mode: 'copy',
        contentType: 'audio/mp4',
        extension: 'm4a',
        outputArgs: ['-c:a', 'copy'],
    }
}

function usesFragmentedMp4Segments(profile) {
    return profile?.contentType === 'audio/mp4'
}

function shouldForceTranscodeForMediaMimeType(mediaMimeType) {
    const normalized = String(mediaMimeType ?? '')
        .split(';')[0]
        ?.trim()
        .toLowerCase()
    if (!normalized) {
        return false
    }

    return ![
        'audio/aac',
        'audio/mp4',
        'audio/x-m4a',
        'video/mp4',
        'video/quicktime',
    ].includes(normalized)
}

export class GroqUpstreamError extends Error {
    constructor(
        status,
        body,
        requestId = null,
        region = null,
        cfRay = null,
        retryAfterMs = null,
    ) {
        super(body)
        this.name = 'GroqUpstreamError'
        this.status = status
        this.body = body
        this.requestId = requestId
        this.region = region
        this.cfRay = cfRay
        this.retryAfterMs = retryAfterMs
    }
}

export class DeepInfraUpstreamError extends Error {
    constructor(status, body, requestId = null) {
        super(body)
        this.name = 'DeepInfraUpstreamError'
        this.status = status
        this.body = body
        this.requestId = requestId
    }
}

export class ElevenLabsUpstreamError extends Error {
    constructor(status, body, requestId = null) {
        super(body)
        this.name = 'ElevenLabsUpstreamError'
        this.status = status
        this.body = body
        this.requestId = requestId
    }
}

function sendElevenLabsUpstreamErrorResponse(response, requestId, error) {
    sendJson(
        response,
        error.status,
        safeJsonParse(error.body) ?? { error: error.body },
        {
            'x-request-id': requestId,
            ...(error.requestId
                ? { 'x-upstream-request-id': error.requestId }
                : {}),
        },
    )
}

function parsePositiveIntegerHeader(value, fallback) {
    const parsed = Number.parseInt(String(value ?? ''), 10)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

function parsePositiveNumber(value, fallback) {
    const parsed = Number(value)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

function offsetSegments(segments, offsetSeconds) {
    if (!segments || segments.length === 0) {
        return []
    }

    return segments.map((segment) => ({
        ...segment,
        start:
            typeof segment.start === 'number'
                ? segment.start + offsetSeconds
                : segment.start,
        end:
            typeof segment.end === 'number'
                ? segment.end + offsetSeconds
                : segment.end,
    }))
}

function toFiniteTranscriptionNumber(value) {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
}

function normalizeHallucinationPhrase(text) {
    return String(text ?? '')
        .toLowerCase()
        .replace(/[^a-z]+/g, ' ')
        .trim()
}

function shouldDiscardWhisperSegment(segment) {
    const noSpeechProbability = toFiniteTranscriptionNumber(
        segment?.no_speech_prob,
    )
    const averageLogprob = toFiniteTranscriptionNumber(segment?.avg_logprob)
    const hasLowConfidence =
        averageLogprob != null && averageLogprob < WHISPER_LOW_LOGPROB_THRESHOLD
    const isLikelySilence =
        noSpeechProbability != null &&
        noSpeechProbability > WHISPER_NO_SPEECH_PROBABILITY_THRESHOLD

    if (isLikelySilence && hasLowConfidence) {
        return true
    }

    return Boolean(
        noSpeechProbability != null &&
        noSpeechProbability >
            WHISPER_HALLUCINATION_NO_SPEECH_PROBABILITY_THRESHOLD &&
        WHISPER_HALLUCINATION_PHRASES.has(
            normalizeHallucinationPhrase(segment?.text),
        ),
    )
}

function normalizeWhisperSegments(response) {
    const rawSegments = Array.isArray(response?.segments)
        ? response.segments
        : []
    const segments = rawSegments
        .filter((segment) => !shouldDiscardWhisperSegment(segment))
        .map((segment) => ({
            start: segment.start,
            end: segment.end,
            text: segment.text,
        }))

    return {
        segments,
        text:
            rawSegments.length > 0
                ? segments
                      .map((segment) => String(segment.text ?? '').trim())
                      .filter(Boolean)
                      .join(' ')
                : response?.text,
    }
}

function normalizeGroqResponse(response) {
    const normalizedSegments = normalizeWhisperSegments(response)
    return {
        ...normalizedSegments,
        transcription_info: {
            duration: response?.duration,
            language: response?.language,
        },
    }
}

function getTranscriptionSegmentCoverageSeconds(transcription) {
    const segments = Array.isArray(transcription?.segments)
        ? transcription.segments
        : []
    let maxEnd = 0

    for (const segment of segments) {
        const end = Number(segment?.end)
        if (Number.isFinite(end) && end > maxEnd) {
            maxEnd = end
        }
    }

    return maxEnd
}

function getTranscriptionMediaDurationSeconds(transcription) {
    const duration = Number(transcription?.transcription_info?.duration)
    return Number.isFinite(duration) && duration > 0 ? duration : null
}

function isSuspiciousLowCoverageTranscription(transcription) {
    const mediaDurationSeconds =
        getTranscriptionMediaDurationSeconds(transcription)
    if (mediaDurationSeconds == null || mediaDurationSeconds < 30) {
        return false
    }

    const text =
        typeof transcription?.text === 'string' ? transcription.text : ''
    const wordCount = text.trim().split(/\s+/).filter(Boolean).length
    const segmentCount = Array.isArray(transcription?.segments)
        ? transcription.segments.length
        : 0
    const coverageSeconds =
        getTranscriptionSegmentCoverageSeconds(transcription)
    const coverageRatio = coverageSeconds / mediaDurationSeconds

    return segmentCount <= 2 && wordCount <= 5 && coverageRatio < 0.2
}

function normalizeDeepInfraResponse(response) {
    const normalizedSegments = normalizeWhisperSegments(response)
    return {
        ...normalizedSegments,
        transcription_info: {
            duration: response?.duration,
            language: response?.language,
        },
    }
}

function toFinitePositiveTranscriptionNumber(value) {
    const parsed =
        typeof value === 'number' || typeof value === 'string'
            ? Number(value)
            : Number.NaN

    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null
}

function getElevenLabsWordText(word) {
    const type = typeof word?.type === 'string' ? word.type : 'word'
    if (type !== 'word') {
        return ''
    }

    return typeof word?.text === 'string'
        ? word.text.trim()
        : typeof word?.word === 'string'
          ? word.word.trim()
          : ''
}

function normalizeElevenLabsWords(response) {
    const words = Array.isArray(response?.words) ? response.words : []
    const speakerIds = new Map()

    return words
        .filter((word) => isRecord(word))
        .map((word) => {
            const text = getElevenLabsWordText(word)
            const start = toFinitePositiveTranscriptionNumber(
                word.start ?? word.start_time,
            )
            const end = toFinitePositiveTranscriptionNumber(
                word.end ?? word.end_time,
            )
            if (!text || start == null || end == null || end < start) {
                return null
            }

            const rawSpeakerId =
                word.speaker_id ?? word.speakerId ?? word.speaker
            let speakerId = null
            if (rawSpeakerId != null) {
                const speakerKey = String(rawSpeakerId)
                if (!speakerIds.has(speakerKey)) {
                    speakerIds.set(speakerKey, String(speakerIds.size + 1))
                }
                speakerId = speakerIds.get(speakerKey)
            }

            return {
                end,
                speakerId,
                start,
                text,
            }
        })
        .filter(Boolean)
}

function mapElevenLabsWordsToTranscriptionSegments(words) {
    const out = []
    let current = null

    for (const word of words) {
        const startsNewSegment =
            !current ||
            current.speakerId !== word.speakerId ||
            word.start - current.end > XAI_FILE_STT_MAX_WORD_GAP_SECONDS ||
            word.end - current.start > XAI_FILE_STT_MAX_SEGMENT_DURATION_SECONDS

        if (startsNewSegment) {
            if (current && current.parts.length > 0) {
                out.push({
                    start: current.start,
                    end: current.end,
                    text: current.parts.join('').trim(),
                    ...(current.speakerId
                        ? { speakerId: current.speakerId }
                        : {}),
                })
            }

            current = {
                end: word.end,
                parts: [],
                speakerId: word.speakerId,
                start: word.start,
            }
        }

        if (!current) {
            continue
        }

        if (current.parts.length === 0 || /^[.,!?;:%)]/.test(word.text)) {
            current.parts.push(word.text)
        } else {
            current.parts.push(` ${word.text}`)
        }
        current.end = Math.max(current.end, word.end)
    }

    if (current && current.parts.length > 0) {
        out.push({
            start: current.start,
            end: current.end,
            text: current.parts.join('').trim(),
            ...(current.speakerId ? { speakerId: current.speakerId } : {}),
        })
    }

    return out
}

function getLastWordEnd(words) {
    return words.length > 0
        ? words.reduce((end, word) => Math.max(end, word.end), -Infinity)
        : undefined
}

function normalizeElevenLabsResponse(response) {
    const words = normalizeElevenLabsWords(response)
    const segments = mapElevenLabsWordsToTranscriptionSegments(words)
    const duration =
        toFinitePositiveTranscriptionNumber(response?.audio_duration) ??
        toFinitePositiveTranscriptionNumber(response?.duration) ??
        getLastWordEnd(words)
    const text =
        typeof response?.text === 'string' && response.text.trim().length > 0
            ? response.text.trim()
            : segments
                  .map((segment) => segment.text)
                  .filter((value) => value.trim().length > 0)
                  .join(' ')
                  .trim()

    const normalized = {
        text,
        segments,
        transcription_info: {
            duration,
            language:
                typeof response?.language_code === 'string'
                    ? response.language_code
                    : typeof response?.language === 'string'
                      ? response.language
                      : undefined,
        },
    }
    Object.defineProperty(normalized, '_diarizationWords', {
        enumerable: false,
        value: words.map((word) => ({
            end: word.end,
            speaker: word.speakerId,
            start: word.start,
            text: word.text,
        })),
    })
    return normalized
}

function resolvePublicTranscriptionProvider(payload, includeSpeakerId) {
    const rawProvider =
        typeof payload?.transcriptionProvider === 'string'
            ? payload.transcriptionProvider.trim().toLowerCase()
            : typeof payload?.provider === 'string'
              ? payload.provider.trim().toLowerCase()
              : ''

    if (!rawProvider) {
        return {
            provider: includeSpeakerId ? 'xai' : 'groq',
            isExplicit: false,
        }
    }

    if (
        rawProvider === 'groq' ||
        rawProvider === 'xai' ||
        rawProvider === 'elevenlabs'
    ) {
        return {
            provider: rawProvider,
            isExplicit: true,
        }
    }

    return {
        error: `Unsupported transcriptionProvider "${rawProvider}"`,
    }
}

async function transcribeWithElevenLabs({
    diarize = false,
    elevenLabsApiKey,
    file = null,
    language = null,
    mediaUrl = null,
    preserveSourceEncoding = false,
    requestId,
}) {
    let preparedFile = file
    if (file && !preserveSourceEncoding) {
        const preparedAudio = await prepareAudioForSpeechTranscription({
            audioBuffer: Buffer.from(await file.arrayBuffer()),
            requestId,
        })
        if (
            preparedAudio.speechDurationMs <
            TRANSCRIPTION_VAD_MIN_SPEECH_DURATION_MS
        ) {
            logStage(
                requestId,
                'Skipped ElevenLabs transcription for non-speech audio',
                {
                    speechDurationMs: preparedAudio.speechDurationMs,
                },
            )
            return createNoSpeechTranscriptionResponse(
                preparedAudio.speechDurationMs,
            )
        }

        preparedFile = new File(
            [preparedAudio.audioBuffer],
            preparedAudio.fileName,
            { type: preparedAudio.contentType },
        )
    }

    return runLoggedStep({
        requestId,
        step: 'elevenlabs-speech-to-text',
        details: {
            diarize,
            hasFile: Boolean(preparedFile),
            hasMediaUrl: Boolean(mediaUrl),
            model: ELEVENLABS_TRANSCRIPTION_MODEL,
            timeoutMs: ELEVENLABS_STT_FETCH_TIMEOUT_MS,
        },
        successDetails: (result) => ({
            hasText: Boolean(result.text?.trim()),
            segmentCount: result.segments?.length ?? 0,
        }),
        operation: async () => {
            const formData = new FormData()
            formData.set('model_id', ELEVENLABS_TRANSCRIPTION_MODEL)
            formData.set('diarize', diarize ? 'true' : 'false')
            formData.set('no_verbatim', 'true')
            if (typeof language === 'string' && language.trim().length > 0) {
                formData.set('language_code', language.trim())
            }
            if (preparedFile) {
                formData.set('file', preparedFile)
            } else if (
                typeof mediaUrl === 'string' &&
                mediaUrl.trim().length > 0
            ) {
                formData.set('source_url', mediaUrl.trim())
            } else {
                throw new Error(
                    'ElevenLabs transcription requires file or source_url',
                )
            }

            const controller = new AbortController()
            const timeoutHandle = setTimeout(() => {
                controller.abort(
                    createTimeoutError(
                        `ElevenLabs speech-to-text fetch timed out after ${ELEVENLABS_STT_FETCH_TIMEOUT_MS}ms`,
                    ),
                )
            }, ELEVENLABS_STT_FETCH_TIMEOUT_MS)

            let response
            try {
                response = await fetch(ELEVENLABS_SPEECH_TO_TEXT_URL, {
                    method: 'POST',
                    headers: {
                        'xi-api-key': elevenLabsApiKey,
                    },
                    body: formData,
                    signal: controller.signal,
                })
            } catch (error) {
                throw createStageError('elevenlabs-speech-to-text-fetch', error)
            } finally {
                clearTimeout(timeoutHandle)
            }

            const bodyText = await response.text()
            if (!response.ok) {
                throw new ElevenLabsUpstreamError(
                    response.status,
                    bodyText,
                    response.headers.get('request-id') ??
                        response.headers.get('xi-request-id'),
                )
            }

            const parsedBody = safeJsonParse(bodyText)
            if (!parsedBody) {
                throw new Error(
                    'ElevenLabs speech-to-text returned invalid JSON',
                )
            }

            return normalizeElevenLabsResponse(parsedBody)
        },
    })
}

function buildWaveformFromPcmBuffer(buffer) {
    const sampleCount = Math.floor(buffer.length / 2)
    if (sampleCount <= 0) {
        return []
    }

    const bucketCount = Math.min(WAVEFORM_SAMPLE_COUNT, sampleCount)
    const buckets = Array.from({ length: bucketCount }, () => 0)

    for (let bucketIndex = 0; bucketIndex < bucketCount; bucketIndex += 1) {
        const startSample = Math.floor(
            (bucketIndex / bucketCount) * sampleCount,
        )
        const endSample = Math.max(
            startSample + 1,
            Math.floor(((bucketIndex + 1) / bucketCount) * sampleCount),
        )
        let peak = 0
        for (
            let sampleIndex = startSample;
            sampleIndex < endSample;
            sampleIndex += 1
        ) {
            const amplitude =
                Math.abs(buffer.readInt16LE(sampleIndex * 2)) / 32768
            if (amplitude > peak) {
                peak = amplitude
            }
        }
        buckets[bucketIndex] = Number(peak.toFixed(4))
    }

    return buckets
}

async function resolveWaveformFfmpegInput({ requestId, session }) {
    const localInput = await access(session.sourceCopyPath).then(
        () => session.sourceCopyPath,
        () => null,
    )
    if (localInput) {
        return { args: [...LOCAL_MEDIA_INPUT_ARGS, '-i', localInput] }
    }
    if (!session.mediaUrl) {
        return null
    }

    const tempDir = await mkdtemp(join(tmpdir(), 'memex-waveform-source-'))
    try {
        if (!isLikelyHlsUrl(session.mediaUrl)) {
            const sourcePath = join(tempDir, 'source-media')
            await downloadRemoteMediaToFile({
                mediaUrl: session.mediaUrl,
                outputPath: sourcePath,
            })
            return {
                args: [...LOCAL_MEDIA_INPUT_ARGS, '-i', sourcePath],
                tempDir,
            }
        }

        const { mediaPlaylistUrl, mediaPlaylistContents } =
            await resolveHlsMediaPlaylist({
                requestId,
                sourceUrl: session.mediaUrl,
            })
        const { initSegmentUrl, segmentEntries } = parseRemoteHlsMediaPlaylist({
            mediaPlaylistUrl,
            mediaPlaylistContents,
        })
        await assertHlsSegmentsAllowed({
            initSegmentUrl,
            mediaPlaylistUrl,
            segmentEntries,
        })
        return {
            ...(await buildHlsFfmpegInput({
                mediaPlaylistUrl,
                playlistContents: buildSubsetHlsPlaylistContents({
                    mediaSequence: 0,
                    segments: segmentEntries,
                }),
                playlistPath: join(tempDir, 'waveform.m3u8'),
            })),
            tempDir,
        }
    } catch (error) {
        await rm(tempDir, { recursive: true, force: true })
        throw error
    }
}

async function generateWaveformFromSource({ requestId, session }) {
    const ffmpegInput = await resolveWaveformFfmpegInput({
        requestId,
        session,
    })
    if (!ffmpegInput) {
        return null
    }

    const waveformStep = runLoggedStep({
        requestId,
        step: 'session-waveform-generation',
        details: {
            sessionId: session.sessionId,
            sampleCount: WAVEFORM_SAMPLE_COUNT,
            sampleRate: WAVEFORM_PCM_SAMPLE_RATE,
            source: session.mediaUrl ? 'url' : 'uploaded-source-copy',
        },
        successDetails: (waveform) => ({
            generated: waveform != null,
            sampleCount: waveform?.samples?.length ?? 0,
        }),
        operation: async () => {
            const ffmpeg = spawn(
                resolveFfmpegBin(),
                [
                    '-hide_banner',
                    '-nostdin',
                    '-loglevel',
                    'error',
                    ...ffmpegInput.args,
                    '-map',
                    '0:a:0',
                    '-ac',
                    '1',
                    '-ar',
                    String(WAVEFORM_PCM_SAMPLE_RATE),
                    '-f',
                    's16le',
                    'pipe:1',
                ],
                {
                    env: ffmpegInput.env,
                    stdio: [
                        ffmpegInput.stdinText == null ? 'ignore' : 'pipe',
                        'pipe',
                        'pipe',
                    ],
                },
            )
            if (ffmpegInput.stdinText != null) {
                ffmpeg.stdin.on('error', () => undefined)
                ffmpeg.stdin.end(ffmpegInput.stdinText)
            }
            const stdoutChunks = []
            let stderrText = ''
            ffmpeg.stdout.on('data', (chunk) => {
                stdoutChunks.push(chunk)
            })
            ffmpeg.stderr.on('data', (chunk) => {
                stderrText += chunk.toString()
            })

            const [code] = await once(ffmpeg, 'close')
            if (code !== 0) {
                throw new Error(
                    stderrText.trim().length > 0
                        ? `Waveform ffmpeg exited with code ${code}: ${normalizeErrorBodySnippet(stderrText)}`
                        : `Waveform ffmpeg exited with code ${code}`,
                )
            }

            const samples = buildWaveformFromPcmBuffer(
                Buffer.concat(stdoutChunks),
            )
            if (samples.length === 0) {
                return null
            }

            return {
                samples,
                sampleRate: WAVEFORM_PCM_SAMPLE_RATE,
                ...(session.mediaDurationMs
                    ? { duration: session.mediaDurationMs / 1000 }
                    : {}),
            }
        },
    })

    return waveformStep.finally(async () => {
        if (ffmpegInput.tempDir) {
            await rm(ffmpegInput.tempDir, { recursive: true, force: true })
        }
    })
}

function mergeWhisperResponses(chunks, mediaDurationMs) {
    const mergedSegments = chunks.flatMap((chunk) => chunk.segments ?? [])

    const mergedText = chunks
        .map((chunk) => chunk.text?.trim())
        .filter((text) => Boolean(text))
        .join(' ')
        .trim()

    const detectedLanguage = chunks.find(
        (chunk) => chunk.transcription_info?.language,
    )?.transcription_info?.language

    const totalDurationAfterVad = chunks.reduce((total, chunk) => {
        const value = chunk.transcription_info?.duration_after_vad
        return total + (typeof value === 'number' ? value : 0)
    }, 0)

    return {
        text: mergedText,
        segments: mergedSegments,
        transcription_info: {
            language: detectedLanguage,
            duration: mediaDurationMs / 1000,
            duration_after_vad:
                totalDurationAfterVad > 0 ? totalDurationAfterVad : undefined,
        },
    }
}

async function transcribeChunkBufferWithDeepInfra({
    audioBuffer,
    chunkIndex = null,
    contentType,
    deepinfraApiKey,
    fileName,
    requestId,
}) {
    const preparedAudio = await prepareAudioForSpeechTranscription({
        audioBuffer,
        requestId,
    })
    if (
        preparedAudio.speechDurationMs <
        TRANSCRIPTION_VAD_MIN_SPEECH_DURATION_MS
    ) {
        logStage(
            requestId,
            'Skipped DeepInfra transcription for non-speech audio',
            {
                chunkIndex,
                speechDurationMs: preparedAudio.speechDurationMs,
            },
        )
        return createNoSpeechTranscriptionResponse(
            preparedAudio.speechDurationMs,
        )
    }

    return runLoggedStep({
        requestId,
        step: 'deepinfra-chunk-transcription',
        details: {
            chunkIndex,
            contentType: preparedAudio.contentType,
            fileName: preparedAudio.fileName,
            audioBytes: preparedAudio.audioBuffer.length,
            model: DEEPINFRA_SPEECH_MODEL,
            timeoutMs: DEEPINFRA_TRANSCRIPTION_FETCH_TIMEOUT_MS,
        },
        successDetails: (result) => ({
            chunkIndex,
            hasText: Boolean(result.text?.trim()),
            segmentCount: result.segments?.length ?? 0,
        }),
        operation: async () => {
            const formData = new FormData()
            formData.set(
                'audio',
                new File([preparedAudio.audioBuffer], preparedAudio.fileName, {
                    type: preparedAudio.contentType,
                }),
            )

            let response
            const controller = new AbortController()
            const timeoutHandle = setTimeout(() => {
                controller.abort(
                    createTimeoutError(
                        `DeepInfra transcription fetch timed out after ${DEEPINFRA_TRANSCRIPTION_FETCH_TIMEOUT_MS}ms`,
                    ),
                )
            }, DEEPINFRA_TRANSCRIPTION_FETCH_TIMEOUT_MS)
            try {
                response = await fetch(DEEPINFRA_AUDIO_TRANSCRIPTION_URL, {
                    method: 'POST',
                    headers: {
                        Authorization: `Bearer ${deepinfraApiKey}`,
                    },
                    body: formData,
                    signal: controller.signal,
                })
            } catch (error) {
                throw createStageError(
                    'deepinfra-audio-transcription-fetch',
                    error,
                    {
                        contentType: preparedAudio.contentType,
                        fileName: preparedAudio.fileName,
                    },
                )
            } finally {
                clearTimeout(timeoutHandle)
            }

            if (!response.ok) {
                const body = await response.text()
                throw new DeepInfraUpstreamError(
                    response.status,
                    body,
                    response.headers.get('x-request-id'),
                )
            }

            try {
                return normalizeDeepInfraResponse(await response.json())
            } catch (error) {
                throw createStageError(
                    'deepinfra-audio-transcription-parse',
                    error,
                    {
                        contentType: preparedAudio.contentType,
                        fileName: preparedAudio.fileName,
                    },
                )
            }
        },
    })
}

async function transcribeChunkBufferWithDeepInfraRetry({
    audioBuffer,
    chunkIndex,
    contentType,
    deepinfraApiKey,
    fileName,
    maxAttempts,
    requestId,
}) {
    let attempt = 0
    let lastError = null

    while (attempt < maxAttempts) {
        try {
            return await transcribeChunkBufferWithDeepInfra({
                audioBuffer,
                chunkIndex,
                contentType,
                deepinfraApiKey,
                fileName,
                requestId,
            })
        } catch (error) {
            lastError = error
            const status =
                error instanceof DeepInfraUpstreamError ? error.status : null
            const retryable =
                attempt + 1 < maxAttempts && isRetryableOperationError(error)
            const stage = resolveErrorStage(error)

            logStage(requestId, 'DeepInfra chunk upload failed', {
                attempt: attempt + 1,
                chunkIndex,
                status,
                retryable,
                stage,
                message: error instanceof Error ? error.message : String(error),
                errorDetails: serializeErrorDetails(error),
            })

            attempt += 1
            if (!retryable || attempt >= maxAttempts) {
                break
            }

            await delay(
                200 * 2 ** (attempt - 1) + Math.floor(Math.random() * 120),
            )
        }
    }

    throw createStageError(
        'deepinfra-chunk-transcription-retry-exhausted',
        lastError ?? new Error('DeepInfra chunk upload failed'),
        {
            attempts: attempt,
            chunkIndex,
            contentType,
            fileName,
            retryBudget: maxAttempts,
        },
    )
}

function parseRetryAfterHeaderMs(rawValue) {
    if (!rawValue) return null
    const seconds = Number(rawValue)
    if (Number.isFinite(seconds) && seconds >= 0) {
        return Math.round(seconds * 1000)
    }
    const targetMs = Date.parse(rawValue)
    return Number.isFinite(targetMs) ? Math.max(0, targetMs - Date.now()) : null
}

async function transcribeChunkBufferWithGroq({
    audioBuffer,
    chunkIndex = null,
    contentType,
    fileName,
    groqApiKey,
    includeWordTimestamps = false,
    preserveSourceEncoding = false,
    requestId,
    timeoutMs = GROQ_TRANSCRIPTION_FETCH_TIMEOUT_MS,
}) {
    const preparedAudio = preserveSourceEncoding
        ? { audioBuffer, contentType, fileName }
        : await prepareAudioForSpeechTranscription({
              audioBuffer,
              outputFormat: 'flac',
              requestId,
          })
    if (
        !preserveSourceEncoding &&
        preparedAudio.speechDurationMs <
            TRANSCRIPTION_VAD_MIN_SPEECH_DURATION_MS
    ) {
        logStage(requestId, 'Skipped Groq transcription for non-speech audio', {
            chunkIndex,
            speechDurationMs: preparedAudio.speechDurationMs,
        })
        return createNoSpeechTranscriptionResponse(
            preparedAudio.speechDurationMs,
        )
    }

    return runLoggedStep({
        requestId,
        step: 'groq-chunk-transcription',
        details: {
            chunkIndex,
            contentType: preparedAudio.contentType,
            fileName: preparedAudio.fileName,
            audioBytes: preparedAudio.audioBuffer.length,
            timeoutMs,
        },
        successDetails: (result) => ({
            chunkIndex,
            hasText: Boolean(result.text?.trim()),
            segmentCount: result.segments?.length ?? 0,
        }),
        operation: async () => {
            const formData = new FormData()
            formData.set(
                'file',
                new File([preparedAudio.audioBuffer], preparedAudio.fileName, {
                    type: preparedAudio.contentType,
                }),
            )
            formData.set('model', GROQ_TRANSCRIPTION_MODEL)
            formData.set('response_format', 'verbose_json')
            formData.append('timestamp_granularities[]', 'segment')
            if (includeWordTimestamps) {
                formData.append('timestamp_granularities[]', 'word')
            }
            formData.set('temperature', '0')

            let response
            const controller = new AbortController()
            const timeoutHandle = setTimeout(() => {
                controller.abort(
                    createTimeoutError(
                        `Groq transcription fetch timed out after ${timeoutMs}ms`,
                    ),
                )
            }, timeoutMs)
            try {
                response = await fetch(GROQ_AUDIO_TRANSCRIPTION_URL, {
                    method: 'POST',
                    headers: {
                        Authorization: `Bearer ${groqApiKey}`,
                    },
                    body: formData,
                    signal: controller.signal,
                })
            } catch (error) {
                throw createStageError(
                    'groq-audio-transcription-fetch',
                    error,
                    {
                        contentType: preparedAudio.contentType,
                        fileName: preparedAudio.fileName,
                    },
                )
            } finally {
                clearTimeout(timeoutHandle)
            }

            if (!response.ok) {
                const body = await response.text()
                throw new GroqUpstreamError(
                    response.status,
                    body,
                    response.headers.get('x-request-id'),
                    response.headers.get('x-groq-region'),
                    response.headers.get('cf-ray'),
                    parseRetryAfterHeaderMs(
                        response.headers.get('retry-after'),
                    ),
                )
            }

            try {
                const parsed = await response.json()
                return includeWordTimestamps
                    ? normalizeGroqResponseWithWords(
                          parsed,
                          shouldDiscardWhisperSegment,
                      )
                    : normalizeGroqResponse(parsed)
            } catch (error) {
                throw createStageError(
                    'groq-audio-transcription-parse',
                    error,
                    {
                        contentType: preparedAudio.contentType,
                        fileName: preparedAudio.fileName,
                    },
                )
            }
        },
    })
}

function transcribeChunkBufferWithGroqRetry({
    timeoutMs = GROQ_TRANSCRIPTION_FETCH_TIMEOUT_MS,
    ...params
}) {
    return transcribeChunkBufferWithGroqRetryWithEffect({
        ...params,
        backpressureStatuses: GROQ_BACKPRESSURE_STATUSES,
        createStageError,
        isGroqNetworkConnectionLostError,
        isGroqUpstreamError: (error) => error instanceof GroqUpstreamError,
        isRetryableOperationError,
        isTransientHttpStatus,
        logStage,
        resolveErrorStage,
        serializeErrorDetails,
        timeoutMs,
        transcribeChunkBufferWithGroq,
    })
}

function summarizeXaiSpeechToTextResponse(value) {
    const words = Array.isArray(value?.words) ? value.words : []
    const speakers = new Set()
    let wordsWithSpeaker = 0

    for (const word of words) {
        if (!isRecord(word)) {
            continue
        }

        if (word.speaker != null) {
            wordsWithSpeaker += 1
            speakers.add(String(word.speaker))
        }
    }

    return {
        duration:
            typeof value?.duration === 'number' &&
            Number.isFinite(value.duration)
                ? value.duration
                : null,
        firstWord: words.find((word) => isRecord(word)) ?? null,
        hasText:
            typeof value?.text === 'string' && value.text.trim().length > 0,
        speakers: Array.from(speakers).sort((left, right) =>
            left.localeCompare(right, undefined, { numeric: true }),
        ),
        topLevelKeys: isRecord(value) ? Object.keys(value).sort() : [],
        wordCount: words.length,
        wordsWithSpeaker,
    }
}

async function extractAudioTrackFromMp4({
    audioBitrate = '64k',
    inputPath,
    outputPath,
    requestId,
    stage,
}) {
    await runFfmpegCommandWithTimeout({
        args: [
            '-hide_banner',
            '-y',
            ...LOCAL_MEDIA_INPUT_ARGS,
            '-i',
            inputPath,
            '-map',
            '0:a:0',
            '-vn',
            '-c:a',
            'aac',
            '-b:a',
            audioBitrate,
            '-movflags',
            '+faststart',
            outputPath,
        ],
        cwd: dirname(outputPath),
        requestId,
        stage,
        timeoutMs: XAI_FILE_STT_AUDIO_EXTRACTION_TIMEOUT_MS,
    })
}

async function extractAudioFileFromMp4UrlForXai({
    audioBitrate = '64k',
    mediaUrl,
    requestId,
    tempDir,
}) {
    const audioPath = join(tempDir, 'audio.m4a')
    const sourcePath = join(tempDir, 'source-media')
    const startedAt = Date.now()

    await downloadRemoteMediaToFile({ mediaUrl, outputPath: sourcePath })
    await extractAudioTrackFromMp4({
        audioBitrate,
        inputPath: sourcePath,
        outputPath: audioPath,
        requestId,
        stage: 'xai-file-stt-audio-extraction',
    })

    const audioBuffer = await readFile(audioPath)

    return {
        audioBuffer,
        audioPath,
        contentType: 'audio/mp4',
        durationMs: Date.now() - startedAt,
        fileName: 'audio.m4a',
    }
}

async function transcribeAudioFileWithXai({
    audioBuffer,
    contentType,
    diarize = true,
    fileName,
    language = null,
    preserveSourceEncoding = false,
    requestId,
    xaiApiKey,
}) {
    const preparedAudio = preserveSourceEncoding
        ? { audioBuffer, contentType, fileName }
        : await prepareAudioForSpeechTranscription({ audioBuffer, requestId })
    if (
        !preserveSourceEncoding &&
        preparedAudio.speechDurationMs <
            TRANSCRIPTION_VAD_MIN_SPEECH_DURATION_MS
    ) {
        logStage(requestId, 'Skipped xAI transcription for non-speech audio', {
            speechDurationMs: preparedAudio.speechDurationMs,
        })
        return {
            elapsedMs: 0,
            ok: true,
            response: {
                text: '',
                words: [],
            },
            responseContentType: 'application/json',
            responseTextLength: 0,
            status: 200,
            summary: {
                duration: preparedAudio.speechDurationMs / 1000,
                firstWord: null,
                hasText: false,
                speakers: [],
                topLevelKeys: ['text', 'words'],
                wordCount: 0,
                wordsWithSpeaker: 0,
            },
            upstreamRequestId: null,
        }
    }

    const startedAt = Date.now()
    const formData = new FormData()
    formData.set(
        'file',
        new File([preparedAudio.audioBuffer], preparedAudio.fileName, {
            type: preparedAudio.contentType,
        }),
    )
    formData.set('diarize', diarize ? 'true' : 'false')

    if (typeof language === 'string' && language.trim().length > 0) {
        formData.set('language', language.trim())
    }

    const controller = new AbortController()
    const timeoutHandle = setTimeout(() => {
        controller.abort(
            createTimeoutError(
                `xAI speech-to-text fetch timed out after ${XAI_FILE_STT_FETCH_TIMEOUT_MS}ms`,
            ),
        )
    }, XAI_FILE_STT_FETCH_TIMEOUT_MS)

    try {
        const response = await fetch(XAI_SPEECH_TO_TEXT_URL, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${xaiApiKey}`,
            },
            body: formData,
            signal: controller.signal,
        })
        const bodyText = await response.text()
        const parsedBody = safeJsonParse(bodyText)

        return {
            elapsedMs: Date.now() - startedAt,
            ok: response.ok,
            response: parsedBody ?? bodyText,
            responseContentType: response.headers.get('content-type'),
            responseTextLength: bodyText.length,
            status: response.status,
            summary:
                parsedBody != null
                    ? summarizeXaiSpeechToTextResponse(parsedBody)
                    : null,
            upstreamRequestId:
                response.headers.get('x-request-id') ??
                response.headers.get('xai-request-id'),
        }
    } catch (error) {
        throw createStageError('xai-file-stt-fetch', error, {
            contentType: preparedAudio.contentType,
            fileName: preparedAudio.fileName,
            requestId,
        })
    } finally {
        clearTimeout(timeoutHandle)
    }
}

async function transcribeAudioFileWithXaiRetry({
    maxAttempts = XAI_FILE_STT_MAX_ATTEMPTS,
    retryDetails = {},
    ...args
}) {
    return runWithRetry({
        details: {
            contentType: args.contentType,
            fileName: args.fileName,
            ...retryDetails,
        },
        maxAttempts,
        operation: async (attempt) => {
            const result = await transcribeAudioFileWithXai(args)

            if (!result.ok && isTransientHttpStatus(result.status)) {
                throw createStageError(
                    'xai-file-stt-upstream-status',
                    new Error(
                        `xAI speech-to-text returned retryable HTTP ${result.status}`,
                    ),
                    {
                        attempt,
                        contentType: args.contentType,
                        fileName: args.fileName,
                        responseTextLength: result.responseTextLength,
                        status: result.status,
                        upstreamRequestId: result.upstreamRequestId,
                        ...retryDetails,
                    },
                )
            }

            return {
                ...result,
                attempts: attempt,
            }
        },
        requestId: args.requestId,
        stage: 'xai-file-stt',
    })
}

function buildFailedXaiFileSttResult({ attempts, error, elapsedMs = null }) {
    const errorDetails = serializeErrorDetails(error)

    return {
        attempts,
        elapsedMs,
        errorDetails,
        ok: false,
        response: {
            error: error instanceof Error ? error.message : String(error),
            details: errorDetails,
        },
        responseContentType: null,
        responseTextLength: 0,
        status: null,
        summary: null,
        upstreamRequestId: null,
    }
}

async function transcribeMp4UrlAudioFileWithXai({
    audioBitrate = '64k',
    diarize = true,
    language = null,
    mediaUrl,
    requestId,
    xaiApiKey,
}) {
    const tempDir = await mkdtemp(join(tmpdir(), 'xai-file-stt-'))
    const startedAt = Date.now()

    try {
        const extractedAudio = await extractAudioFileFromMp4UrlForXai({
            audioBitrate,
            mediaUrl,
            requestId,
            tempDir,
        })
        const xai = await transcribeAudioFileWithXai({
            audioBuffer: extractedAudio.audioBuffer,
            contentType: extractedAudio.contentType,
            diarize,
            fileName: extractedAudio.fileName,
            language,
            requestId,
            xaiApiKey,
        })

        return {
            audio: {
                bitrate: audioBitrate,
                bytes: extractedAudio.audioBuffer.length,
                contentType: extractedAudio.contentType,
                extractionElapsedMs: extractedAudio.durationMs,
                fileName: extractedAudio.fileName,
            },
            elapsedMs: Date.now() - startedAt,
            request: {
                diarize,
                language:
                    typeof language === 'string' && language.trim().length > 0
                        ? language.trim()
                        : null,
                sourceUrl: mediaUrl,
            },
            xai,
        }
    } finally {
        await rm(tempDir, {
            force: true,
            recursive: true,
        })
    }
}

function normalizeXaiSpeechToTextWords(response) {
    const words = Array.isArray(response?.words)
        ? response.words
        : Array.isArray(response?._diarizationWords)
          ? response._diarizationWords
          : Array.isArray(response?.segments)
            ? response.segments
            : []

    return words
        .filter((word) => isRecord(word))
        .map((word) => {
            const start = Number(word.start)
            const end = Number(word.end)
            const text = typeof word.text === 'string' ? word.text : ''
            if (
                !Number.isFinite(start) ||
                !Number.isFinite(end) ||
                end < start
            ) {
                return null
            }

            return {
                end,
                speaker:
                    word.speaker == null && word.speakerId == null
                        ? null
                        : String(word.speaker ?? word.speakerId),
                start,
                text,
            }
        })
        .filter(Boolean)
}

function collectSpeakerRuns(words, speaker, maxGapSeconds = 1.5) {
    const sortedWords = words
        .filter((word) => word.speaker != null)
        .sort((left, right) => left.start - right.start)
    const runs = []
    let currentRun = null

    for (const word of sortedWords) {
        if (word.speaker !== speaker) {
            if (currentRun) {
                runs.push(currentRun)
                currentRun = null
            }
            continue
        }

        if (currentRun == null || word.start - currentRun.end > maxGapSeconds) {
            if (currentRun) {
                runs.push(currentRun)
            }
            currentRun = {
                end: word.end,
                start: word.start,
                text: word.text,
                wordCount: 1,
            }
            continue
        }

        currentRun.end = Math.max(currentRun.end, word.end)
        currentRun.wordCount += 1
        currentRun.text = `${currentRun.text} ${word.text}`.trim()
    }

    if (currentRun) {
        runs.push(currentRun)
    }

    return runs
}

function rankChunkSpeakers({
    chunkResults,
    minSpeakerRatio = XAI_FILE_STT_DEFAULT_MIN_SPEAKER_RATIO,
    minSpeakerSeconds = XAI_FILE_STT_DEFAULT_MIN_SPEAKER_SECONDS,
}) {
    return chunkResults.map((chunk) => {
        const words = normalizeXaiSpeechToTextWords(
            chunk.transcription ?? chunk.xai?.response,
        )
        const statsBySpeaker = new Map()

        for (const word of words) {
            if (word.speaker == null) {
                continue
            }

            const durationSeconds = Math.max(0, word.end - word.start)
            const existing = statsBySpeaker.get(word.speaker) ?? {
                chunkIndex: chunk.chunkIndex,
                chunkStartSeconds: chunk.startSeconds,
                eligible: false,
                rank: null,
                sampleWindow: null,
                speaker: word.speaker,
                speakingSeconds: 0,
                speakingRatio: 0,
                wordCount: 0,
            }
            existing.speakingSeconds += durationSeconds
            existing.wordCount += 1
            statsBySpeaker.set(word.speaker, existing)
        }

        const totalSpeakingSeconds = Array.from(statsBySpeaker.values()).reduce(
            (total, stats) => total + stats.speakingSeconds,
            0,
        )
        const minimumSpeakingSeconds = Math.max(
            minSpeakerSeconds,
            totalSpeakingSeconds * minSpeakerRatio,
        )
        const speakers = Array.from(statsBySpeaker.values())
            .map((stats) => {
                const runs = collectSpeakerRuns(words, stats.speaker)
                const bestRun =
                    runs.sort(
                        (left, right) =>
                            right.end - right.start - (left.end - left.start),
                    )[0] ?? null

                return {
                    ...stats,
                    eligible: stats.speakingSeconds >= minimumSpeakingSeconds,
                    sampleWindow: bestRun
                        ? {
                              durationSeconds: bestRun.end - bestRun.start,
                              endSeconds: bestRun.end,
                              startSeconds: bestRun.start,
                              wordCount: bestRun.wordCount,
                          }
                        : null,
                    speakingRatio:
                        totalSpeakingSeconds > 0
                            ? stats.speakingSeconds / totalSpeakingSeconds
                            : 0,
                }
            })
            .sort((left, right) => {
                if (right.speakingSeconds !== left.speakingSeconds) {
                    return right.speakingSeconds - left.speakingSeconds
                }

                return left.speaker.localeCompare(right.speaker, undefined, {
                    numeric: true,
                })
            })
            .map((stats, index) => ({
                ...stats,
                rank: index + 1,
            }))

        return {
            chunkIndex: chunk.chunkIndex,
            chunkStartSeconds: chunk.startSeconds,
            minimumSpeakingSeconds,
            speakers,
            totalSpeakingSeconds,
        }
    })
}

function buildRankReconciliationTests(rankedChunks) {
    const meaningfulSpeakerCount = rankedChunks.reduce((maxCount, chunk) => {
        const count = chunk.speakers.filter(
            (speaker) => speaker.eligible,
        ).length
        return Math.max(maxCount, count)
    }, 0)

    if (meaningfulSpeakerCount <= 1 || rankedChunks.length <= 1) {
        return {
            meaningfulSpeakerCount,
            tests: [],
        }
    }

    const testCount = Math.max(0, meaningfulSpeakerCount - 1)
    const tests = []

    for (let rank = 1; rank <= testCount; rank += 1) {
        const refs = rankedChunks
            .map((chunk) => {
                const speaker = chunk.speakers.find(
                    (entry) => entry.eligible && entry.rank === rank,
                )
                return speaker
                    ? {
                          chunkIndex: chunk.chunkIndex,
                          chunkStartSeconds: chunk.chunkStartSeconds,
                          rank,
                          sampleWindow: speaker.sampleWindow,
                          speaker: speaker.speaker,
                          speakingSeconds: speaker.speakingSeconds,
                      }
                    : null
            })
            .filter(Boolean)

        if (refs.length >= 2) {
            tests.push({
                rank,
                refs,
            })
        }
    }

    return {
        meaningfulSpeakerCount,
        tests,
    }
}

function summarizeSyntheticDiarization({
    response,
    threshold = XAI_FILE_STT_DEFAULT_RECONCILIATION_THRESHOLD,
}) {
    const words = normalizeXaiSpeechToTextWords(response)
    const countsBySpeaker = new Map()
    let wordsWithSpeaker = 0

    for (const word of words) {
        if (word.speaker == null) {
            continue
        }

        wordsWithSpeaker += 1
        countsBySpeaker.set(
            word.speaker,
            (countsBySpeaker.get(word.speaker) ?? 0) + 1,
        )
    }

    const counts = Array.from(countsBySpeaker.entries())
        .map(([speaker, wordCount]) => ({
            speaker,
            wordCount,
            wordRatio: wordsWithSpeaker > 0 ? wordCount / wordsWithSpeaker : 0,
        }))
        .sort((left, right) => right.wordCount - left.wordCount)
    const dominant = counts[0] ?? null

    return {
        counts,
        dominantSpeaker: dominant?.speaker ?? null,
        dominantWordRatio: dominant?.wordRatio ?? 0,
        sameSpeaker:
            wordsWithSpeaker > 0 && (dominant?.wordRatio ?? 0) >= threshold,
        threshold,
        wordCount: words.length,
        wordsWithSpeaker,
    }
}

function buildGlobalSpeakerMapping({
    meaningfulSpeakerCount,
    rankedChunks,
    reconciliationTests,
}) {
    const assignments = []
    const localToGlobalSpeakerId = {}
    let nextGlobalSpeakerId = 1
    const successfulRanks = new Set(
        reconciliationTests
            .filter((test) => test.result?.sameSpeaker === true)
            .map((test) => test.rank),
    )
    const allTestedRanksSucceeded =
        reconciliationTests.length > 0 &&
        reconciliationTests.every((test) => test.result?.sameSpeaker === true)

    for (let rank = 1; rank <= meaningfulSpeakerCount; rank += 1) {
        const refs = rankedChunks
            .map((chunk) => {
                const hasEligibleSpeakers = chunk.speakers.some(
                    (entry) => entry.eligible,
                )
                const speaker = chunk.speakers.find(
                    (entry) =>
                        entry.rank === rank &&
                        (entry.eligible || !hasEligibleSpeakers),
                )
                return speaker
                    ? {
                          chunkIndex: chunk.chunkIndex,
                          rank,
                          speaker: speaker.speaker,
                      }
                    : null
            })
            .filter(Boolean)

        if (refs.length === 0) {
            continue
        }

        const isDirectlyVerified = successfulRanks.has(rank)
        const isInferred =
            rank === meaningfulSpeakerCount && allTestedRanksSucceeded
        const shouldMerge =
            meaningfulSpeakerCount <= 1 ||
            refs.length === 1 ||
            isDirectlyVerified ||
            isInferred

        if (shouldMerge) {
            const globalSpeakerId = String(nextGlobalSpeakerId)
            nextGlobalSpeakerId += 1
            for (const ref of refs) {
                localToGlobalSpeakerId[`${ref.chunkIndex}:${ref.speaker}`] =
                    globalSpeakerId
            }
            assignments.push({
                globalSpeakerId,
                inferred: isInferred && !isDirectlyVerified,
                localSpeakerRefs: refs,
                rank,
                verified: isDirectlyVerified,
            })
            continue
        }

        for (const ref of refs) {
            const globalSpeakerId = String(nextGlobalSpeakerId)
            nextGlobalSpeakerId += 1
            localToGlobalSpeakerId[`${ref.chunkIndex}:${ref.speaker}`] =
                globalSpeakerId
            assignments.push({
                globalSpeakerId,
                inferred: false,
                localSpeakerRefs: [ref],
                rank,
                verified: false,
            })
        }
    }

    for (const chunk of rankedChunks) {
        for (const speaker of chunk.speakers) {
            const key = `${chunk.chunkIndex}:${speaker.speaker}`
            if (localToGlobalSpeakerId[key]) {
                continue
            }

            const globalSpeakerId = String(nextGlobalSpeakerId)
            nextGlobalSpeakerId += 1
            localToGlobalSpeakerId[key] = globalSpeakerId
            assignments.push({
                globalSpeakerId,
                inferred: false,
                localSpeakerRefs: [
                    {
                        chunkIndex: chunk.chunkIndex,
                        rank: speaker.rank,
                        speaker: speaker.speaker,
                    },
                ],
                rank: speaker.rank,
                verified: false,
            })
        }
    }

    return {
        assignments,
        localToGlobalSpeakerId,
        status:
            meaningfulSpeakerCount <= 1
                ? 'single_or_no_speaker'
                : allTestedRanksSucceeded
                  ? 'rank_mapping_verified'
                  : 'needs_more_tests',
    }
}

async function splitAudioFileForXaiChunks({
    audioPath,
    contentType,
    chunkDurationSeconds = XAI_FILE_STT_DEFAULT_CHUNK_DURATION_SECONDS,
    extension,
    requestId,
    tempDir,
}) {
    const chunksDir = join(tempDir, 'chunks')
    await mkdir(chunksDir, { recursive: true })

    await runFfmpegCommandWithTimeout({
        args: [
            '-hide_banner',
            '-y',
            '-i',
            audioPath,
            '-f',
            'segment',
            '-segment_time',
            String(chunkDurationSeconds),
            '-reset_timestamps',
            '1',
            '-c',
            'copy',
            join(chunksDir, `chunk-%03d.${extension}`),
        ],
        cwd: tempDir,
        requestId,
        stage: 'xai-file-stt-audio-chunking',
        timeoutMs: XAI_FILE_STT_AUDIO_EXTRACTION_TIMEOUT_MS,
    })

    const chunkFiles = (await readdir(chunksDir))
        .filter((fileName) =>
            new RegExp(`^chunk-\\d+\\.${extension}$`).test(fileName),
        )
        .sort()

    return chunkFiles.map((fileName, index) => ({
        chunkIndex: index,
        contentType,
        fileName,
        path: join(chunksDir, fileName),
        startSeconds: index * chunkDurationSeconds,
    }))
}

function escapeFfmpegConcatPath(filePath) {
    return filePath.replaceAll("'", "'\\''")
}

async function assembleRemoteAudioFiles({
    audioBitrate = '64k',
    mediaUrls,
    requestId,
    tempDir,
}) {
    const sourcesDir = join(tempDir, 'recording-sources')
    await mkdir(sourcesDir, { recursive: true })
    const sourcePaths = await mapWithConcurrency(
        mediaUrls,
        Math.min(8, mediaUrls.length),
        async (mediaUrl, index) => {
            const { response } = await fetchPublicRemoteUrl(mediaUrl)
            if (!response.ok || !response.body) {
                throw new Error(
                    `Failed to download audio recording chunk ${index} (${response.status})`,
                )
            }

            const contentType = getAudioRecordingChunkContentType(
                response.headers.get('content-type'),
            )
            const sourcePath = join(
                sourcesDir,
                `source-${String(index).padStart(6, '0')}.${getAudioRecordingChunkExtension(contentType)}`,
            )
            await pipeline(
                Readable.fromWeb(response.body),
                createWriteStream(sourcePath),
            )

            if (contentType === 'video/mp4') {
                const extractedAudioPath = join(
                    sourcesDir,
                    `source-${String(index).padStart(6, '0')}.m4a`,
                )
                await extractAudioTrackFromMp4({
                    audioBitrate,
                    inputPath: sourcePath,
                    outputPath: extractedAudioPath,
                    requestId,
                    stage: 'speaker-id-mp4-audio-extraction',
                })
                return {
                    contentType: 'audio/mp4',
                    sourcePath: extractedAudioPath,
                }
            }

            return { contentType, sourcePath }
        },
    )

    const contentType = sourcePaths[0]?.contentType
    if (!contentType) {
        throw new Error('Audio recording has no source chunks')
    }
    if (sourcePaths.some((source) => source.contentType !== contentType)) {
        throw new Error(
            'Audio recording speaker identification requires all chunks to use one audio format',
        )
    }
    const extension = getAudioRecordingChunkExtension(contentType)
    if (extension === 'bin') {
        throw new Error(
            `Unsupported audio recording source format ${contentType}`,
        )
    }

    const concatListPath = join(sourcesDir, 'sources.txt')
    await writeFile(
        concatListPath,
        `${sourcePaths
            .map(
                ({ sourcePath }) =>
                    `file '${escapeFfmpegConcatPath(sourcePath)}'`,
            )
            .join('\n')}\n`,
        'utf8',
    )
    const assembledAudioPath = join(tempDir, `assembled-recording.${extension}`)
    await runFfmpegCommandWithTimeout({
        args: [
            '-hide_banner',
            '-y',
            '-f',
            'concat',
            '-safe',
            '0',
            '-i',
            concatListPath,
            '-vn',
            '-c:a',
            'copy',
            assembledAudioPath,
        ],
        cwd: tempDir,
        requestId,
        stage: 'speaker-id-recording-assembly',
        timeoutMs: XAI_FILE_STT_AUDIO_EXTRACTION_TIMEOUT_MS,
    })

    return { assembledAudioPath, contentType, extension }
}

async function splitMp4UrlForXaiChunks({
    chunkDurationSeconds,
    mediaUrl,
    requestId,
    tempDir,
}) {
    if (isLikelyHlsUrl(mediaUrl)) {
        return splitHlsUrlForXaiChunks({
            chunkStrategy: normalizeChunkStrategy(
                getRequestChunkStrategy({ chunkDurationSeconds }),
            ),
            mediaUrl,
            requestId,
            tempDir,
        })
    }

    const chunksDir = join(tempDir, 'video-chunks')
    const segmentListPath = join(chunksDir, 'chunks.csv')
    const sourcePath = join(tempDir, 'source-media')
    await mkdir(chunksDir, { recursive: true })
    await downloadRemoteMediaToFile({ mediaUrl, outputPath: sourcePath })

    await runFfmpegCommandWithTimeout({
        args: [
            '-hide_banner',
            '-y',
            ...LOCAL_MEDIA_INPUT_ARGS,
            '-i',
            sourcePath,
            '-map',
            '0:v:0?',
            '-map',
            '0:a:0',
            '-f',
            'segment',
            '-segment_time',
            String(
                chunkDurationSeconds ??
                    XAI_FILE_STT_DEFAULT_CHUNK_DURATION_SECONDS,
            ),
            '-reset_timestamps',
            '1',
            '-segment_list',
            segmentListPath,
            '-segment_list_type',
            'csv',
            '-c',
            'copy',
            join(chunksDir, 'chunk-%03d.mp4'),
        ],
        cwd: tempDir,
        requestId,
        stage: 'xai-file-stt-video-chunking',
        timeoutMs: XAI_FILE_STT_AUDIO_EXTRACTION_TIMEOUT_MS,
    })

    const segmentList = await readFile(segmentListPath, 'utf8')
    const chunkEntries = segmentList
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
        .map(parseSegmentListEntry)
        .filter(Boolean)

    return chunkEntries.map((entry, index) => ({
        chunkIndex: index,
        contentType: 'video/mp4',
        endSeconds: entry.endMs / 1000,
        fileName: entry.fileName,
        path: join(chunksDir, entry.fileName),
        startSeconds: entry.startMs / 1000,
    }))
}

async function splitHlsUrlForXaiChunks({
    chunkStrategy = normalizeChunkStrategy(null),
    detectRemoteHlsSilenceBoundaries:
        detectRemoteHlsSilenceBoundariesFn = detectRemoteHlsSilenceBoundaries,
    mediaUrl,
    remuxHlsChunkBuffer: remuxHlsChunkBufferFn = remuxHlsChunkBuffer,
    requestId,
    resolveHlsMediaPlaylist:
        resolveHlsMediaPlaylistFn = resolveHlsMediaPlaylist,
    tempDir,
}) {
    const startedAt = Date.now()
    const chunksDir = join(tempDir, 'hls-audio-chunks')
    await mkdir(chunksDir, { recursive: true })

    const {
        mediaPlaylistUrl,
        mediaPlaylistContents,
        selectedAudioBitrateBitsPerSecond,
        selectedAudioSelectionReason,
        sourceUrlClassification,
    } = await resolveHlsMediaPlaylistFn({
        requestId,
        sourceUrl: mediaUrl,
    })
    const { initSegmentUrl, mediaDurationMs, segmentEntries } =
        parseRemoteHlsMediaPlaylist({
            mediaPlaylistUrl,
            mediaPlaylistContents,
        })

    if (segmentEntries.length === 0) {
        throw new Error('HLS playlist contained no audio segments')
    }

    await assertHlsSegmentsAllowed({
        initSegmentUrl,
        mediaPlaylistUrl,
        segmentEntries,
    })

    const {
        bitrateBitsPerSecond: planningBitrateBitsPerSecond,
        source: bitrateSource,
    } = findHlsPlanningBitrateBitsPerSecond({
        initSegmentUrl,
        mediaPlaylistUrl,
        segmentEntries,
        selectedAudioBitrateBitsPerSecond,
    })
    const shouldRunSilenceAnalysis =
        shouldRunHlsSilenceAnalysis(mediaDurationMs)
    const silenceAnalysis = shouldRunSilenceAnalysis
        ? await detectRemoteHlsSilenceBoundariesFn({
              bitrateBitsPerSecond: planningBitrateBitsPerSecond,
              chunkStrategy,
              initSegmentUrl,
              mediaDurationMs,
              mediaPlaylistUrl,
              requestId,
              segmentEntries,
          })
        : {
              analysisDurationMs: 0,
              silenceBoundariesMs: [],
              skipped: true,
              skipReason: 'disabled-for-long-form-hls',
          }
    const hlsChunkPlan = buildHlsChunkPlans({
        bitrateBitsPerSecond: planningBitrateBitsPerSecond,
        chunkStrategy,
        mediaDurationMs,
        segmentEntries,
        silenceBoundariesMs: silenceAnalysis.silenceBoundariesMs,
    })
    const hlsChunks = hlsChunkPlan.chunks
    if (hlsChunks.length === 0) {
        throw new Error('HLS processing produced no chunk plans')
    }

    const remuxConcurrency = HLS_CHUNK_REMUX_MAX_CONCURRENCY

    logStage(requestId, 'Prepared HLS xAI chunk plans', {
        bitrateSource,
        chunkCount: hlsChunks.length,
        maxChunkDurationMs: hlsChunkPlan.maxChunkDurationMs,
        mediaDurationMs,
        mediaPlaylistUrl,
        mergedTail: hlsChunkPlan.mergedTail,
        mergedTailDetails: hlsChunkPlan.mergedTailDetails ?? null,
        minChunkDurationMs: hlsChunkPlan.minChunkDurationMs,
        remuxConcurrency,
        segmentCount: segmentEntries.length,
        selectedAudioBitrateBitsPerSecond,
        selectedAudioSelectionReason,
        silenceAnalysisDurationMs: silenceAnalysis.analysisDurationMs,
        silenceAnalysisSkipped: silenceAnalysis.skipped === true,
        silenceAnalysisSkipReason:
            silenceAnalysis.skipped === true
                ? silenceAnalysis.skipReason
                : null,
        silenceBoundaryCount: silenceAnalysis.silenceBoundariesMs.length,
        sourceUrlClassification,
        targetChunkDurationMs: hlsChunkPlan.targetChunkDurationMs,
    })

    const mediaChunks = await mapWithConcurrency(
        hlsChunks,
        remuxConcurrency,
        async (chunk) => {
            const { buffer: chunkBuffer, remuxDurationMs } =
                await remuxHlsChunkBufferFn({
                    chunk,
                    initSegmentUrl,
                    mediaPlaylistUrl,
                    requestId,
                    segmentEntries,
                })
            if (chunkBuffer.length > chunkStrategy.effectiveUploadBudgetBytes) {
                throw new Error(
                    `HLS xAI chunk ${chunk.chunkIndex} exceeded upload budget after remux (${chunkBuffer.length} > ${chunkStrategy.effectiveUploadBudgetBytes})`,
                )
            }

            const fileName = `chunk-${String(chunk.chunkIndex).padStart(
                3,
                '0',
            )}.m4a`
            const chunkPath = join(chunksDir, fileName)
            await writeFile(chunkPath, chunkBuffer)

            logStage(requestId, 'Prepared HLS xAI audio chunk', {
                actualOutputBytes: chunkBuffer.length,
                chunkIndex: chunk.chunkIndex,
                cutReason: chunk.cutReason,
                endMs: chunk.endMs,
                remuxDurationMs,
                startMs: chunk.startMs,
                targetBoundaryMs: chunk.targetBoundaryMs,
            })

            return {
                bytes: chunkBuffer.length,
                chunkIndex: chunk.chunkIndex,
                contentType: 'audio/mp4',
                cutReason: chunk.cutReason,
                endSeconds: chunk.endMs / 1000,
                fileName,
                path: chunkPath,
                startSeconds: chunk.startMs / 1000,
            }
        },
    )

    mediaChunks.sort((left, right) => left.chunkIndex - right.chunkIndex)

    logStage(requestId, 'Completed HLS xAI chunk preparation', {
        chunkCount: mediaChunks.length,
        elapsedMs: Date.now() - startedAt,
        mediaDurationMs,
        totalBytes: mediaChunks.reduce(
            (totalBytes, chunk) => totalBytes + (chunk.bytes ?? 0),
            0,
        ),
    })

    return mediaChunks
}

async function createSyntheticSpeakerSampleAudio({
    audioBitrate,
    audioPath,
    refs,
    requestId,
    sampleSeconds = XAI_FILE_STT_DEFAULT_SAMPLE_SECONDS,
    silenceSeconds = XAI_FILE_STT_DEFAULT_SAMPLE_SILENCE_SECONDS,
    tempDir,
}) {
    const sampleDir = join(
        tempDir,
        `samples-rank-${refs[0]?.rank ?? 'unknown'}`,
    )
    await mkdir(sampleDir, { recursive: true })
    const sampleFiles = []
    const selectedWindows = []

    for (let index = 0; index < refs.length; index += 1) {
        const ref = refs[index]
        if (!ref.sampleWindow) {
            continue
        }

        const durationSeconds = Math.min(
            sampleSeconds,
            Math.max(0, ref.sampleWindow.durationSeconds),
        )
        if (durationSeconds <= 0) {
            continue
        }

        const absoluteStartSeconds =
            ref.chunkStartSeconds + ref.sampleWindow.startSeconds
        const samplePath = join(sampleDir, `sample-${index}.m4a`)

        await runFfmpegCommandWithTimeout({
            args: [
                '-hide_banner',
                '-y',
                '-ss',
                String(absoluteStartSeconds),
                '-i',
                audioPath,
                '-t',
                String(durationSeconds),
                '-vn',
                '-c:a',
                'aac',
                '-b:a',
                audioBitrate,
                samplePath,
            ],
            cwd: tempDir,
            requestId,
            stage: 'xai-file-stt-speaker-sample-cut',
            timeoutMs: XAI_FILE_STT_AUDIO_EXTRACTION_TIMEOUT_MS,
        })

        sampleFiles.push(samplePath)
        selectedWindows.push({
            ...ref,
            absoluteStartSeconds,
            durationSeconds,
        })
    }

    if (sampleFiles.length < 2) {
        return null
    }

    const silencePath = join(sampleDir, 'silence.m4a')
    await runFfmpegCommandWithTimeout({
        args: [
            '-hide_banner',
            '-y',
            '-f',
            'lavfi',
            '-i',
            'anullsrc=r=44100:cl=mono',
            '-t',
            String(silenceSeconds),
            '-c:a',
            'aac',
            '-b:a',
            audioBitrate,
            silencePath,
        ],
        cwd: tempDir,
        requestId,
        stage: 'xai-file-stt-silence-sample',
        timeoutMs: XAI_FILE_STT_AUDIO_EXTRACTION_TIMEOUT_MS,
    })

    const inputFiles = []
    for (let index = 0; index < sampleFiles.length; index += 1) {
        inputFiles.push(sampleFiles[index])
        if (index < sampleFiles.length - 1) {
            inputFiles.push(silencePath)
        }
    }

    const outputPath = join(sampleDir, 'synthetic-speaker-test.m4a')
    await runFfmpegCommandWithTimeout({
        args: [
            '-hide_banner',
            '-y',
            ...inputFiles.flatMap((filePath) => ['-i', filePath]),
            '-filter_complex',
            `${inputFiles.map((_, index) => `[${index}:a]`).join('')}concat=n=${inputFiles.length}:v=0:a=1[a]`,
            '-map',
            '[a]',
            '-c:a',
            'aac',
            '-b:a',
            audioBitrate,
            outputPath,
        ],
        cwd: tempDir,
        requestId,
        stage: 'xai-file-stt-speaker-sample-concat',
        timeoutMs: XAI_FILE_STT_AUDIO_EXTRACTION_TIMEOUT_MS,
    })

    return {
        contentType: 'audio/mp4',
        fileName: 'synthetic-speaker-test.m4a',
        path: outputPath,
        selectedWindows,
    }
}

async function createSyntheticSpeakerSampleAudioFromVideoChunks({
    audioBitrate,
    mediaChunks,
    refs,
    requestId,
    sampleSeconds = XAI_FILE_STT_DEFAULT_SAMPLE_SECONDS,
    silenceSeconds = XAI_FILE_STT_DEFAULT_SAMPLE_SILENCE_SECONDS,
    tempDir,
}) {
    const sampleDir = join(
        tempDir,
        `samples-rank-${refs[0]?.rank ?? 'unknown'}`,
    )
    await mkdir(sampleDir, { recursive: true })
    const chunksByIndex = new Map(
        mediaChunks.map((chunk) => [chunk.chunkIndex, chunk]),
    )
    const sampleFiles = []
    const selectedWindows = []

    for (let index = 0; index < refs.length; index += 1) {
        const ref = refs[index]
        const mediaChunk = chunksByIndex.get(ref.chunkIndex)
        if (!ref.sampleWindow || !mediaChunk) {
            continue
        }

        const durationSeconds = Math.min(
            sampleSeconds,
            Math.max(0, ref.sampleWindow.durationSeconds),
        )
        if (durationSeconds <= 0) {
            continue
        }

        const absoluteStartSeconds =
            ref.chunkStartSeconds + ref.sampleWindow.startSeconds
        const samplePath = join(sampleDir, `sample-${index}.m4a`)

        await runFfmpegCommandWithTimeout({
            args: [
                '-hide_banner',
                '-y',
                '-ss',
                String(ref.sampleWindow.startSeconds),
                '-i',
                mediaChunk.path,
                '-t',
                String(durationSeconds),
                '-vn',
                '-c:a',
                'aac',
                '-b:a',
                audioBitrate,
                samplePath,
            ],
            cwd: tempDir,
            requestId,
            stage: 'xai-file-stt-video-speaker-sample-cut',
            timeoutMs: XAI_FILE_STT_AUDIO_EXTRACTION_TIMEOUT_MS,
        })

        sampleFiles.push(samplePath)
        selectedWindows.push({
            ...ref,
            absoluteStartSeconds,
            durationSeconds,
        })
    }

    if (sampleFiles.length < 2) {
        return null
    }

    const silencePath = join(sampleDir, 'silence.m4a')
    await runFfmpegCommandWithTimeout({
        args: [
            '-hide_banner',
            '-y',
            '-f',
            'lavfi',
            '-i',
            'anullsrc=r=44100:cl=mono',
            '-t',
            String(silenceSeconds),
            '-c:a',
            'aac',
            '-b:a',
            audioBitrate,
            silencePath,
        ],
        cwd: tempDir,
        requestId,
        stage: 'xai-file-stt-silence-sample',
        timeoutMs: XAI_FILE_STT_AUDIO_EXTRACTION_TIMEOUT_MS,
    })

    const inputFiles = []
    for (let index = 0; index < sampleFiles.length; index += 1) {
        inputFiles.push(sampleFiles[index])
        if (index < sampleFiles.length - 1) {
            inputFiles.push(silencePath)
        }
    }

    const outputPath = join(sampleDir, 'synthetic-speaker-test.m4a')
    await runFfmpegCommandWithTimeout({
        args: [
            '-hide_banner',
            '-y',
            ...inputFiles.flatMap((filePath) => ['-i', filePath]),
            '-filter_complex',
            `${inputFiles.map((_, index) => `[${index}:a]`).join('')}concat=n=${inputFiles.length}:v=0:a=1[a]`,
            '-map',
            '[a]',
            '-c:a',
            'aac',
            '-b:a',
            audioBitrate,
            outputPath,
        ],
        cwd: tempDir,
        requestId,
        stage: 'xai-file-stt-speaker-sample-concat',
        timeoutMs: XAI_FILE_STT_AUDIO_EXTRACTION_TIMEOUT_MS,
    })

    return {
        contentType: 'audio/mp4',
        fileName: 'synthetic-speaker-test.m4a',
        path: outputPath,
        selectedWindows,
    }
}

async function transcribeDiarizedAudioFileWithProvider({
    audioPath,
    contentType,
    elevenLabsApiKey,
    fileName,
    language,
    provider,
    requestId,
    retryDetails,
}) {
    const audioBuffer = await readFile(audioPath)
    if (provider === 'xai') {
        const xaiApiKey = process.env.XAI_API_KEY?.trim() ?? ''
        if (!xaiApiKey) {
            throw new Error('Missing XAI_API_KEY configuration')
        }
        const xai = await transcribeAudioFileWithXaiRetry({
            audioBuffer,
            preserveSourceEncoding: true,
            contentType,
            diarize: true,
            fileName,
            language,
            requestId,
            retryDetails,
            xaiApiKey,
        })
        if (!xai.ok) {
            throw new Error(`xAI speech-to-text returned HTTP ${xai.status}`)
        }
        return xai.response
    }

    if (provider === 'elevenlabs') {
        if (!elevenLabsApiKey) {
            throw new Error('Missing ELEVENLABS_API_KEY configuration')
        }
        return transcribeWithElevenLabs({
            diarize: true,
            preserveSourceEncoding: true,
            elevenLabsApiKey,
            file: new File([audioBuffer], fileName, { type: contentType }),
            language,
            requestId,
        })
    }

    throw new Error(
        `Unsupported speaker identification transcription provider ${provider}`,
    )
}

async function reconcileChunkSpeakersWithProvider({
    audioBitrate,
    elevenLabsApiKey,
    initialRegistry = [],
    mediaChunks,
    provider,
    rankedChunks,
    reconciliationThreshold,
    requestId,
    sampleSeconds,
    tempDir,
}) {
    const localToGlobalSpeakerId = {}
    const registry = initialRegistry.map((entry) => ({ ...entry }))
    const tests = []
    let nextGlobalSpeakerId = 1
    const usedGlobalSpeakerIds = new Set(
        registry.map((entry) => entry.globalSpeakerId),
    )

    const allocateGlobalSpeakerId = () => {
        while (usedGlobalSpeakerIds.has(String(nextGlobalSpeakerId))) {
            nextGlobalSpeakerId += 1
        }
        const globalSpeakerId = String(nextGlobalSpeakerId)
        usedGlobalSpeakerIds.add(globalSpeakerId)
        nextGlobalSpeakerId += 1
        return globalSpeakerId
    }

    for (const chunk of rankedChunks) {
        const usedGlobalSpeakerIdsInChunk = new Set()

        for (const localSpeaker of chunk.speakers) {
            const localKey = `${chunk.chunkIndex}:${localSpeaker.speaker}`
            const localRef = {
                chunkIndex: chunk.chunkIndex,
                chunkStartSeconds: chunk.chunkStartSeconds,
                rank: localSpeaker.rank,
                sampleWindow: localSpeaker.sampleWindow,
                speaker: localSpeaker.speaker,
                speakingSeconds: localSpeaker.speakingSeconds,
            }
            const candidates = registry
                .filter(
                    (entry) =>
                        !usedGlobalSpeakerIdsInChunk.has(entry.globalSpeakerId),
                )
                .sort(
                    (left, right) =>
                        Math.abs(left.rank - localSpeaker.rank) -
                            Math.abs(right.rank - localSpeaker.rank) ||
                        right.speakingSeconds - left.speakingSeconds,
                )

            let matchedEntry = null
            for (const candidate of candidates) {
                const sampleAudio =
                    await createSyntheticSpeakerSampleAudioFromVideoChunks({
                        audioBitrate,
                        mediaChunks,
                        refs: [candidate.ref, localRef],
                        requestId,
                        sampleSeconds,
                        tempDir,
                    })
                if (!sampleAudio) {
                    tests.push({
                        chunkIndex: chunk.chunkIndex,
                        globalSpeakerId: candidate.globalSpeakerId,
                        localSpeaker: localSpeaker.speaker,
                        result: { sameSpeaker: false, skipped: true },
                    })
                    continue
                }

                const response = await transcribeDiarizedAudioFileWithProvider({
                    audioPath: sampleAudio.path,
                    contentType: sampleAudio.contentType,
                    elevenLabsApiKey,
                    fileName: sampleAudio.fileName,
                    language: null,
                    provider,
                    requestId,
                    retryDetails: {
                        chunkIndex: chunk.chunkIndex,
                        globalSpeakerId: candidate.globalSpeakerId,
                        localSpeaker: localSpeaker.speaker,
                    },
                })
                const result = summarizeSyntheticDiarization({
                    response,
                    threshold: reconciliationThreshold,
                })
                tests.push({
                    chunkIndex: chunk.chunkIndex,
                    globalSpeakerId: candidate.globalSpeakerId,
                    localSpeaker: localSpeaker.speaker,
                    result,
                    selectedWindows: sampleAudio.selectedWindows,
                })
                if (result.sameSpeaker) {
                    matchedEntry = candidate
                    break
                }
            }

            if (!matchedEntry) {
                matchedEntry = {
                    globalSpeakerId: allocateGlobalSpeakerId(),
                    rank: localSpeaker.rank,
                    ref: localRef,
                    speakingSeconds: localSpeaker.speakingSeconds,
                }
                registry.push(matchedEntry)
            } else if (
                localSpeaker.speakingSeconds > matchedEntry.speakingSeconds
            ) {
                matchedEntry.rank = localSpeaker.rank
                matchedEntry.ref = localRef
                matchedEntry.speakingSeconds = localSpeaker.speakingSeconds
            }

            usedGlobalSpeakerIdsInChunk.add(matchedEntry.globalSpeakerId)
            localToGlobalSpeakerId[localKey] = matchedEntry.globalSpeakerId
        }
    }

    return {
        assignments: registry.map((entry) => ({
            globalSpeakerId: entry.globalSpeakerId,
            exemplar: entry.ref,
            rank: entry.rank,
            speakingSeconds: entry.speakingSeconds,
        })),
        localToGlobalSpeakerId,
        status:
            tests.length > 0 ? 'candidate_matching_completed' : 'single_chunk',
        tests,
    }
}

function mergeChunkedDiarizedResponses({
    chunkResults,
    localToGlobalSpeakerId,
}) {
    const words = chunkResults.flatMap((chunk) =>
        normalizeXaiSpeechToTextWords(chunk.transcription).map((word) => ({
            chunkIndex: chunk.chunkIndex,
            end: word.end + chunk.startSeconds,
            globalSpeakerId:
                word.speaker == null
                    ? null
                    : (localToGlobalSpeakerId[
                          `${chunk.chunkIndex}:${word.speaker}`
                      ] ?? null),
            localSpeaker: word.speaker,
            start: word.start + chunk.startSeconds,
            text: word.text,
        })),
    )

    return {
        duration: getLastWordEnd(words),
        text: chunkResults
            .map((chunk) =>
                typeof chunk.transcription?.text === 'string'
                    ? chunk.transcription.text.trim()
                    : '',
            )
            .filter(Boolean)
            .join(' ')
            .trim(),
        words,
    }
}

async function transcribeMediaUrlsWithSpeakerReconciliation({
    audioBitrate = '64k',
    chunkConcurrency = XAI_FILE_STT_DEFAULT_CHUNK_CONCURRENCY,
    chunkDurationSeconds = XAI_FILE_STT_DEFAULT_CHUNK_DURATION_SECONDS,
    language = null,
    elevenLabsApiKey,
    mediaUrls,
    onChunkPlan = null,
    onChunkTranscription = null,
    onSpeakerReconciliationStart = null,
    provider,
    reconciliationThreshold = XAI_FILE_STT_DEFAULT_RECONCILIATION_THRESHOLD,
    requestId,
    sampleSeconds = XAI_FILE_STT_DEFAULT_SAMPLE_SECONDS,
}) {
    const tempDir = await mkdtemp(join(tmpdir(), 'speaker-id-recording-'))

    try {
        const assembledAudio = await assembleRemoteAudioFiles({
            audioBitrate,
            mediaUrls,
            requestId,
            tempDir,
        })
        const mediaChunks = await splitAudioFileForXaiChunks({
            audioPath: assembledAudio.assembledAudioPath,
            contentType: assembledAudio.contentType,
            chunkDurationSeconds,
            extension: assembledAudio.extension,
            requestId,
            tempDir,
        })
        if (typeof onChunkPlan === 'function') {
            onChunkPlan({ chunkCount: mediaChunks.length })
        }
        const chunkResults = await mapWithConcurrency(
            mediaChunks,
            chunkConcurrency,
            async (chunk) => {
                const chunkResult = {
                    chunkIndex: chunk.chunkIndex,
                    startSeconds: chunk.startSeconds,
                    transcription:
                        await transcribeDiarizedAudioFileWithProvider({
                            audioPath: chunk.path,
                            contentType: chunk.contentType,
                            elevenLabsApiKey,
                            fileName: chunk.fileName,
                            language,
                            provider,
                            requestId,
                            retryDetails: {
                                chunkIndex: chunk.chunkIndex,
                                startSeconds: chunk.startSeconds,
                            },
                        }),
                }
                if (typeof onChunkTranscription === 'function') {
                    // Speakers are only reconciled across chunks at the end.
                    const nextChunk = mediaChunks[chunk.chunkIndex + 1]
                    await onChunkTranscription({
                        chunkIndex: chunk.chunkIndex,
                        endMs: nextChunk ? nextChunk.startSeconds * 1000 : null,
                        response: chunkResult.transcription,
                        segments: mapMergedXaiWordsToTranscriptionSegments(
                            mergeChunkedDiarizedResponses({
                                chunkResults: [chunkResult],
                                localToGlobalSpeakerId: {},
                            }).words,
                        ),
                        startMs: chunk.startSeconds * 1000,
                    })
                }
                return chunkResult
            },
        )
        if (typeof onSpeakerReconciliationStart === 'function') {
            onSpeakerReconciliationStart()
        }
        const rankedChunks = rankChunkSpeakers({
            chunkResults,
            minSpeakerRatio: 0,
            minSpeakerSeconds: 0,
        })
        const reconciliation = await reconcileChunkSpeakersWithProvider({
            audioBitrate,
            elevenLabsApiKey,
            mediaChunks,
            provider,
            rankedChunks,
            reconciliationThreshold,
            requestId,
            sampleSeconds,
            tempDir,
        })
        const merged = mergeChunkedDiarizedResponses({
            chunkResults,
            localToGlobalSpeakerId: reconciliation.localToGlobalSpeakerId,
        })
        const languageCode = chunkResults
            .map(
                (chunk) =>
                    chunk.transcription?.transcription_info?.language ??
                    chunk.transcription?.language,
            )
            .find(
                (value) => typeof value === 'string' && value.trim().length > 0,
            )

        return {
            text: merged.text,
            segments: mapMergedXaiWordsToTranscriptionSegments(merged.words),
            transcription_info: {
                duration: merged.duration,
                ...(languageCode ? { language: languageCode } : {}),
            },
            reconciliation,
        }
    } finally {
        await rm(tempDir, { force: true, recursive: true })
    }
}

function mergeChunkedXaiResponses({ chunkResults, localToGlobalSpeakerId }) {
    const words = chunkResults.flatMap((chunk) =>
        normalizeXaiSpeechToTextWords(chunk.xai?.response).map((word) => {
            const localSpeaker = word.speaker
            const globalSpeakerId =
                localSpeaker == null
                    ? null
                    : (localToGlobalSpeakerId[
                          `${chunk.chunkIndex}:${localSpeaker}`
                      ] ?? null)

            return {
                chunkIndex: chunk.chunkIndex,
                end: word.end + chunk.startSeconds,
                globalSpeakerId,
                localSpeaker,
                start: word.start + chunk.startSeconds,
                text: word.text,
            }
        }),
    )

    return {
        duration: getLastWordEnd(words),
        text: chunkResults
            .map((chunk) =>
                typeof chunk.xai?.response?.text === 'string'
                    ? chunk.xai.response.text.trim()
                    : '',
            )
            .filter((text) => text.length > 0)
            .join(' ')
            .trim(),
        words,
    }
}

function mapMergedXaiWordsToTranscriptionSegments(words) {
    const out = []
    let current = null

    for (const word of words) {
        const text = typeof word.text === 'string' ? word.text.trim() : ''
        if (!text) {
            continue
        }

        const speakerId =
            typeof word.globalSpeakerId === 'string' &&
            word.globalSpeakerId.trim().length > 0
                ? word.globalSpeakerId.trim()
                : undefined
        const startsNewSegment =
            !current ||
            current.speakerId !== speakerId ||
            word.start - current.end > XAI_FILE_STT_MAX_WORD_GAP_SECONDS ||
            word.end - current.start > XAI_FILE_STT_MAX_SEGMENT_DURATION_SECONDS

        if (startsNewSegment) {
            if (current && current.parts.length > 0) {
                out.push({
                    start: current.start,
                    end: current.end,
                    text: current.parts.join('').trim(),
                    ...(current.speakerId
                        ? { speakerId: current.speakerId }
                        : {}),
                })
            }

            current = {
                end: word.end,
                parts: [],
                speakerId,
                start: word.start,
            }
        }

        if (!current) {
            continue
        }

        if (current.parts.length === 0 || /^[.,!?;:%)]/.test(text)) {
            current.parts.push(text)
        } else {
            current.parts.push(` ${text}`)
        }
        current.end = Math.max(current.end, word.end)
    }

    if (current && current.parts.length > 0) {
        out.push({
            start: current.start,
            end: current.end,
            text: current.parts.join('').trim(),
            ...(current.speakerId ? { speakerId: current.speakerId } : {}),
        })
    }

    return out
}

function normalizeChunkedXaiResultToTranscriptionResponse(result) {
    const segments = mapMergedXaiWordsToTranscriptionSegments(
        result.merged?.words ?? [],
    )
    const language =
        result.chunks
            ?.map((chunk) => chunk.xai?.response?.language)
            .find(
                (value) => typeof value === 'string' && value.trim().length > 0,
            ) ?? undefined

    return {
        text:
            typeof result.merged?.text === 'string'
                ? result.merged.text
                : segments.map((segment) => segment.text).join(' '),
        segments,
        transcription_info: {
            duration: result.merged?.duration,
            ...(typeof language === 'string' && language.trim().length > 0
                ? { language: language.trim() }
                : {}),
        },
    }
}

async function transcribeMp4UrlChunkedAudioFileWithXai({
    audioBitrate = '64k',
    chunkConcurrency = XAI_FILE_STT_DEFAULT_CHUNK_CONCURRENCY,
    chunkDurationSeconds,
    diarize = true,
    language = null,
    mediaUrl,
    minSpeakerRatio = XAI_FILE_STT_DEFAULT_MIN_SPEAKER_RATIO,
    minSpeakerSeconds = XAI_FILE_STT_DEFAULT_MIN_SPEAKER_SECONDS,
    onChunkPlan = null,
    onChunkTranscription = null,
    onSpeakerReconciliationStart = null,
    reconciliationThreshold = XAI_FILE_STT_DEFAULT_RECONCILIATION_THRESHOLD,
    requestId,
    sampleSeconds = XAI_FILE_STT_DEFAULT_SAMPLE_SECONDS,
    xaiApiKey,
}) {
    const tempDir = await mkdtemp(join(tmpdir(), 'xai-chunked-file-stt-'))
    const startedAt = Date.now()

    try {
        const mediaChunks = await splitMp4UrlForXaiChunks({
            chunkDurationSeconds,
            mediaUrl,
            requestId,
            tempDir,
        })
        if (typeof onChunkPlan === 'function') {
            onChunkPlan({
                chunkCount: mediaChunks.length,
                mediaDurationMs:
                    mediaChunks.length > 0
                        ? mediaChunks.at(-1).endSeconds * 1000
                        : null,
            })
        }
        const chunkResults = await mapWithConcurrency(
            mediaChunks,
            chunkConcurrency,
            async (chunk) => {
                const chunkBuffer = await readFile(chunk.path)
                const chunkStartedAt = Date.now()
                let xai

                try {
                    xai = await transcribeAudioFileWithXaiRetry({
                        audioBuffer: chunkBuffer,
                        contentType: chunk.contentType,
                        diarize,
                        fileName: chunk.fileName,
                        language,
                        requestId,
                        retryDetails: {
                            chunkIndex: chunk.chunkIndex,
                            endSeconds: chunk.endSeconds,
                            startSeconds: chunk.startSeconds,
                        },
                        xaiApiKey,
                    })
                } catch (error) {
                    logStage(
                        requestId,
                        'xAI chunk transcription failed after retries',
                        {
                            chunkIndex: chunk.chunkIndex,
                            endSeconds: chunk.endSeconds,
                            errorDetails: serializeErrorDetails(error),
                            fileName: chunk.fileName,
                            startSeconds: chunk.startSeconds,
                        },
                    )
                    xai = buildFailedXaiFileSttResult({
                        attempts: XAI_FILE_STT_MAX_ATTEMPTS,
                        elapsedMs: Date.now() - chunkStartedAt,
                        error,
                    })
                }

                const chunkResult = {
                    media: {
                        bytes: chunkBuffer.length,
                        contentType: chunk.contentType,
                        fileName: chunk.fileName,
                    },
                    chunkIndex: chunk.chunkIndex,
                    startSeconds: chunk.startSeconds,
                    xai,
                }
                if (typeof onChunkTranscription === 'function') {
                    // Speakers are only reconciled across chunks at the end.
                    await onChunkTranscription({
                        chunkIndex: chunk.chunkIndex,
                        endMs: chunk.endSeconds * 1000,
                        response: xai.response,
                        segments: mapMergedXaiWordsToTranscriptionSegments(
                            mergeChunkedXaiResponses({
                                chunkResults: [chunkResult],
                                localToGlobalSpeakerId: {},
                            }).words,
                        ),
                        startMs: chunk.startSeconds * 1000,
                    })
                }
                return chunkResult
            },
        )
        if (diarize && typeof onSpeakerReconciliationStart === 'function') {
            onSpeakerReconciliationStart()
        }
        const rankedChunks = rankChunkSpeakers({
            chunkResults,
            minSpeakerRatio,
            minSpeakerSeconds,
        })
        const reconciliationPlan = buildRankReconciliationTests(rankedChunks)
        const reconciliationTests = []

        for (const test of reconciliationPlan.tests) {
            const sampleAudio =
                await createSyntheticSpeakerSampleAudioFromVideoChunks({
                    audioBitrate,
                    mediaChunks,
                    refs: test.refs,
                    requestId,
                    sampleSeconds,
                    tempDir,
                })

            if (!sampleAudio) {
                reconciliationTests.push({
                    ...test,
                    result: {
                        sameSpeaker: false,
                        skipped: true,
                    },
                })
                continue
            }

            const sampleBuffer = await readFile(sampleAudio.path)
            let xai
            try {
                xai = await transcribeAudioFileWithXaiRetry({
                    audioBuffer: sampleBuffer,
                    contentType: sampleAudio.contentType,
                    diarize,
                    fileName: sampleAudio.fileName,
                    language,
                    requestId,
                    retryDetails: {
                        reconciliationRank: test.rank,
                        sampleBytes: sampleBuffer.length,
                    },
                    xaiApiKey,
                })
            } catch (error) {
                reconciliationTests.push({
                    ...test,
                    result: {
                        sameSpeaker: false,
                        skipped: true,
                    },
                    sampleAudio: {
                        bytes: sampleBuffer.length,
                        selectedWindows: sampleAudio.selectedWindows,
                    },
                    xai: buildFailedXaiFileSttResult({
                        attempts: XAI_FILE_STT_MAX_ATTEMPTS,
                        error,
                    }),
                })
                continue
            }

            reconciliationTests.push({
                ...test,
                result: summarizeSyntheticDiarization({
                    response: xai.response,
                    threshold: reconciliationThreshold,
                }),
                sampleAudio: {
                    bytes: sampleBuffer.length,
                    selectedWindows: sampleAudio.selectedWindows,
                },
                xai: {
                    elapsedMs: xai.elapsedMs,
                    ok: xai.ok,
                    responseContentType: xai.responseContentType,
                    responseTextLength: xai.responseTextLength,
                    status: xai.status,
                    summary: xai.summary,
                },
            })
        }

        const speakerMapping = buildGlobalSpeakerMapping({
            meaningfulSpeakerCount: reconciliationPlan.meaningfulSpeakerCount,
            rankedChunks,
            reconciliationTests,
        })
        const merged = mergeChunkedXaiResponses({
            chunkResults,
            localToGlobalSpeakerId: speakerMapping.localToGlobalSpeakerId,
        })

        return {
            sourceMedia: {
                chunkCount: mediaChunks.length,
                contentType: 'video/mp4',
                failedChunkCount: chunkResults.filter(
                    (chunk) => chunk.xai?.ok !== true,
                ).length,
                successfulChunkCount: chunkResults.filter(
                    (chunk) => chunk.xai?.ok === true,
                ).length,
                uploadBytes: chunkResults.reduce(
                    (total, chunk) => total + (chunk.media?.bytes ?? 0),
                    0,
                ),
            },
            chunks: chunkResults,
            elapsedMs: Date.now() - startedAt,
            merged,
            reconciliation: {
                ...speakerMapping,
                rankedChunks,
                tests: reconciliationTests,
            },
            request: {
                chunkConcurrency,
                chunkDurationSeconds:
                    chunkDurationSeconds ??
                    XAI_FILE_STT_DEFAULT_CHUNK_DURATION_SECONDS,
                language:
                    typeof language === 'string' && language.trim().length > 0
                        ? language.trim()
                        : null,
                minSpeakerRatio,
                minSpeakerSeconds,
                reconciliationThreshold,
                sampleSeconds,
                sourceUrl: mediaUrl,
            },
        }
    } finally {
        await rm(tempDir, {
            force: true,
            recursive: true,
        })
    }
}

async function transcribeQueuedChunksWithGroq({
    chunkFetchTimeoutMs,
    chunkMaxAttempts,
    getNextChunk,
    groqApiKey,
    loadChunkAudio,
    maxConcurrency,
    minConcurrency,
    onChunkTranscription = null,
    requestId,
}) {
    const chunkTranscriptions = new Map()
    const inFlight = new Set()
    let currentConcurrency = maxConcurrency
    let successStreak = 0
    let maxChunkEndMs = 0
    let hasAnyChunk = false

    const waitForAvailableSlot = async () => {
        while (inFlight.size >= currentConcurrency) {
            await Promise.race(inFlight)
        }
    }

    const queueChunkTranscription = (
        chunk,
        { audioBuffer, contentType, fileName },
    ) => {
        const uploadPromise = (async () => {
            const transcription = await transcribeChunkBufferWithGroqRetry({
                audioBuffer,
                chunkIndex: chunk.chunkIndex,
                contentType,
                fileName,
                groqApiKey,
                maxAttempts: chunkMaxAttempts,
                onBackpressure: () => {
                    currentConcurrency = Math.max(
                        minConcurrency,
                        currentConcurrency - GROQ_CONCURRENCY_REDUCE_STEP,
                    )
                    successStreak = 0
                },
                requestId,
                timeoutMs: chunkFetchTimeoutMs,
            })

            const segments = offsetSegments(
                transcription.segments,
                chunk.startMs / 1000,
            )
            chunkTranscriptions.set(chunk.chunkIndex, {
                ...transcription,
                segments,
            })
            if (typeof onChunkTranscription === 'function') {
                await onChunkTranscription({
                    chunkIndex: chunk.chunkIndex,
                    endMs: chunk.endMs,
                    response: transcription,
                    segments,
                    startMs: chunk.startMs,
                })
            }

            successStreak += 1
            if (
                successStreak >= GROQ_SUCCESS_STREAK_FOR_RECOVERY &&
                currentConcurrency < maxConcurrency
            ) {
                currentConcurrency = Math.min(
                    maxConcurrency,
                    currentConcurrency + GROQ_CONCURRENCY_RECOVERY_STEP,
                )
                successStreak = 0
            }
        })()

        inFlight.add(uploadPromise)
        void uploadPromise.then(
            () => {
                inFlight.delete(uploadPromise)
            },
            () => {
                // Keep failures in the queue so its next wait can propagate them.
            },
        )
    }

    while (true) {
        await waitForAvailableSlot()
        const chunk = await getNextChunk()
        if (!chunk) {
            break
        }

        hasAnyChunk = true
        maxChunkEndMs = Math.max(maxChunkEndMs, chunk.endMs)
        queueChunkTranscription(chunk, await loadChunkAudio(chunk))
    }

    await Promise.all(inFlight)

    return { chunkTranscriptions, hasAnyChunk, maxChunkEndMs }
}

function orderChunkTranscriptions(chunkTranscriptions) {
    return [...chunkTranscriptions.entries()]
        .sort(([leftIndex], [rightIndex]) => leftIndex - rightIndex)
        .map(([, transcription]) => transcription)
}

async function transcribeSessionWithGroq({
    groqApiKey,
    maxConcurrency,
    minConcurrency,
    maxAttempts,
    onChunkPlan = null,
    onChunkTranscription = null,
    requestId,
    session,
}) {
    let queuedChunkCount = 0

    return runLoggedStep({
        requestId,
        step: 'session-groq-transcription',
        details: {
            sessionId: session.sessionId,
            maxConcurrency,
            minConcurrency,
            maxAttempts,
            deliveryMode: session.profile.mode,
        },
        successDetails: (transcription) => ({
            sessionId: session.sessionId,
            hasText: Boolean(transcription.text?.trim()),
            segmentCount: transcription.segments?.length ?? 0,
        }),
        operation: async () => {
            const { chunkTranscriptions, hasAnyChunk, maxChunkEndMs } =
                await transcribeQueuedChunksWithGroq({
                    chunkFetchTimeoutMs:
                        session.chunkStrategy.providerFetchTimeoutMs ??
                        GROQ_TRANSCRIPTION_FETCH_TIMEOUT_MS,
                    chunkMaxAttempts:
                        session.chunkStrategy.maxTranscriptionAttempts ??
                        maxAttempts,
                    getNextChunk: async () => {
                        const chunk = await getNextSessionChunk(session)
                        // Streamed sources only know their chunk count once
                        // the source has been read to the end.
                        if (typeof onChunkPlan === 'function') {
                            if (chunk && queuedChunkCount === 0) {
                                onChunkPlan({})
                            } else if (!chunk && queuedChunkCount > 0) {
                                onChunkPlan({
                                    chunkCount: queuedChunkCount,
                                    mediaDurationMs:
                                        getSessionMediaDurationMs(session),
                                })
                            }
                        }
                        if (chunk) {
                            queuedChunkCount += 1
                        }
                        return chunk
                    },
                    groqApiKey,
                    loadChunkAudio: async (chunk) => {
                        const contentType = session.profile.contentType
                        return {
                            audioBuffer: await buildChunkBuffer(session, chunk),
                            contentType,
                            fileName: `chunk-${chunk.chunkIndex}.${
                                contentType.includes('mp4') ? 'm4a' : 'mp3'
                            }`,
                        }
                    },
                    maxConcurrency,
                    minConcurrency,
                    onChunkTranscription,
                    requestId,
                })

            if (!hasAnyChunk || chunkTranscriptions.size === 0) {
                const diagnostics = buildZeroOutputSessionDiagnostics({
                    chunkTranscriptions,
                    hasAnyChunk,
                    maxChunkEndMs,
                    session,
                })

                logStage(
                    requestId,
                    'Session transcription completed with zero outputs',
                    diagnostics,
                )

                throw createStageError(
                    'session-zero-transcribable-chunks',
                    new Error(
                        'Container session produced no transcribable chunks',
                    ),
                    diagnostics,
                )
            }

            return mergeWhisperResponses(
                orderChunkTranscriptions(chunkTranscriptions),
                Math.max(
                    session.mediaDurationMs ?? 0,
                    getSessionMediaDurationMs(session),
                    maxChunkEndMs,
                ),
            )
        },
    })
}

async function transcribeSessionWithDeepInfra({
    deepinfraApiKey,
    maxAttempts,
    maxConcurrency,
    requestId,
    session,
}) {
    return runLoggedStep({
        requestId,
        step: 'session-deepinfra-transcription',
        details: {
            sessionId: session.sessionId,
            maxConcurrency,
            maxAttempts,
            deliveryMode: session.profile.mode,
            model: DEEPINFRA_SPEECH_MODEL,
        },
        successDetails: (transcription) => ({
            sessionId: session.sessionId,
            hasText: Boolean(transcription.text?.trim()),
            segmentCount: transcription.segments?.length ?? 0,
        }),
        operation: async () => {
            const chunkTranscriptions = new Map()
            const inFlight = new Set()
            let maxChunkEndMs = 0
            let hasAnyChunk = false

            const waitForAvailableSlot = async () => {
                while (inFlight.size >= maxConcurrency) {
                    await Promise.race(inFlight)
                }
            }

            const queueChunkTranscription = (
                chunk,
                audioBuffer,
                contentType,
            ) => {
                const uploadPromise = (async () => {
                    const transcription =
                        await transcribeChunkBufferWithDeepInfraRetry({
                            audioBuffer,
                            chunkIndex: chunk.chunkIndex,
                            contentType,
                            deepinfraApiKey,
                            fileName: `chunk-${chunk.chunkIndex}.${
                                contentType.includes('mp4') ? 'm4a' : 'mp3'
                            }`,
                            maxAttempts,
                            requestId,
                        })

                    chunkTranscriptions.set(chunk.chunkIndex, {
                        ...transcription,
                        segments: offsetSegments(
                            transcription.segments,
                            chunk.startMs / 1000,
                        ),
                    })
                })()

                inFlight.add(uploadPromise)
                void uploadPromise.then(
                    () => {
                        inFlight.delete(uploadPromise)
                    },
                    () => {
                        // Keep failures in the queue so its next wait can propagate them.
                    },
                )
            }

            while (true) {
                await waitForAvailableSlot()
                const chunk = await getNextSessionChunk(session)
                if (!chunk) {
                    break
                }

                hasAnyChunk = true
                maxChunkEndMs = Math.max(maxChunkEndMs, chunk.endMs)

                const audioBuffer = await buildChunkBuffer(session, chunk)
                queueChunkTranscription(
                    chunk,
                    audioBuffer,
                    session.profile.contentType,
                )
            }

            await Promise.all(inFlight)

            if (!hasAnyChunk || chunkTranscriptions.size === 0) {
                const diagnostics = buildZeroOutputSessionDiagnostics({
                    chunkTranscriptions,
                    hasAnyChunk,
                    maxChunkEndMs,
                    session,
                })

                logStage(
                    requestId,
                    'DeepInfra session transcription completed with zero outputs',
                    diagnostics,
                )

                throw createStageError(
                    'session-zero-transcribable-chunks',
                    new Error(
                        'Container session produced no transcribable chunks',
                    ),
                    diagnostics,
                )
            }

            const orderedTranscriptions = [...chunkTranscriptions.entries()]
                .sort(([leftIndex], [rightIndex]) => leftIndex - rightIndex)
                .map(([, transcription]) => transcription)

            return mergeWhisperResponses(
                orderedTranscriptions,
                Math.max(
                    session.mediaDurationMs ?? 0,
                    getSessionMediaDurationMs(session),
                    maxChunkEndMs,
                ),
            )
        },
    })
}

async function replayFixtureHlsChunks({
    fixtureChunkResponsesByIndex,
    mediaDurationMs,
    onChunkPlan,
    onChunkTranscription,
    requestId,
}) {
    const entries = [...fixtureChunkResponsesByIndex.entries()].sort(
        ([leftIndex], [rightIndex]) => leftIndex - rightIndex,
    )
    if (entries.length === 0) {
        throw new Error('Fixture HLS replay produced no chunk outputs')
    }
    onChunkPlan?.({ chunkCount: entries.length, mediaDurationMs })
    const orderedTranscriptions = []
    for (const [chunkIndex, fixtureChunk] of entries) {
        logStage(
            requestId,
            'Using recorded fixture chunk transcription response',
            {
                chunkIndex,
                fixtureChunkEndMs: fixtureChunk.endMs,
                fixtureChunkStartMs: fixtureChunk.startMs,
            },
        )
        const segments = offsetSegments(
            fixtureChunk.response.segments,
            (fixtureChunk.startMs ?? 0) / 1000,
        )
        orderedTranscriptions.push({
            ...fixtureChunk.response,
            segments,
        })
        if (typeof onChunkTranscription === 'function') {
            await onChunkTranscription({
                chunkIndex,
                contentType: 'audio/mp4',
                cutReason: 'fixture-replay',
                endMs: fixtureChunk.endMs ?? null,
                fileName: `chunk-${chunkIndex}.m4a`,
                response: fixtureChunk.response,
                segments,
                source: 'fixture',
                startMs: fixtureChunk.startMs ?? null,
            })
        }
    }
    return mergeWhisperResponses(orderedTranscriptions, mediaDurationMs)
}

async function transcribeHlsSessionWithGroq({
    fixtureChunkResponsesByIndex = null,
    groqApiKey,
    logger = null,
    minConcurrency,
    maxAttempts,
    onChunkPlan = null,
    onChunkTranscription = null,
    requestId,
    session,
}) {
    const startedAt = Date.now()
    if (!session.mediaUrl) {
        throw new Error('HLS session is missing mediaUrl')
    }
    const segmentDownloads = createHlsSegmentDownloads()

    logStage(requestId, 'Starting HLS playlist resolution', {
        mediaUrl: session.mediaUrl,
    })

    const { mediaPlaylistUrl, mediaPlaylistContents } =
        await resolveHlsMediaPlaylist({
            requestId,
            sourceUrl: session.mediaUrl,
        })
    const { initSegmentUrl, segmentEntries, mediaDurationMs } =
        parseRemoteHlsMediaPlaylist({
            mediaPlaylistUrl,
            mediaPlaylistContents,
        })

    logStage(requestId, 'Parsed HLS media playlist', {
        initSegmentPresent: Boolean(initSegmentUrl),
        mediaDurationMs,
        mediaPlaylistUrl,
        segmentCount: segmentEntries.length,
    })

    if (segmentEntries.length === 0) {
        throw new Error('HLS playlist contained no audio segments')
    }

    await assertHlsSegmentsAllowed({
        initSegmentUrl,
        mediaPlaylistUrl,
        segmentEntries,
    })

    if (fixtureChunkResponsesByIndex) {
        return replayFixtureHlsChunks({
            fixtureChunkResponsesByIndex,
            mediaDurationMs,
            onChunkPlan,
            onChunkTranscription,
            requestId,
        })
    }

    const chunkMaxAttempts =
        session.chunkStrategy.maxTranscriptionAttempts ?? maxAttempts
    const chunkFetchTimeoutMs =
        session.chunkStrategy.providerFetchTimeoutMs ??
        GROQ_TRANSCRIPTION_FETCH_TIMEOUT_MS
    const groqSections = createHedgedGroqSections(
        ({
            audioBuffer,
            chunkIndex,
            contentType,
            fileName,
            includeWordTimestamps,
            onBackpressure,
            onRetry,
        }) =>
            transcribeChunkBufferWithGroqRetry({
                audioBuffer,
                chunkIndex,
                contentType,
                fileName,
                groqApiKey,
                includeWordTimestamps,
                maxAttempts: chunkMaxAttempts,
                onBackpressure,
                onRetry,
                preserveSourceEncoding: true,
                requestId,
                timeoutMs: chunkFetchTimeoutMs,
            }),
    )

    return transcribeHlsStreamWithGroq({
        downloadConcurrency: HLS_SEGMENT_DOWNLOAD_CONCURRENCY,
        effectiveUploadBudgetBytes:
            session.chunkStrategy.effectiveUploadBudgetBytes,
        forceChunking: session.chunkStrategy.forceChunking === true,
        isFixtureFileUrl,
        logStage,
        logSummary: (summary) =>
            emitTranscriptionSummary(logger, {
                ...summary,
                ...groqSections.getStats(),
            }),
        mediaDurationMs,
        mediaPlaylistUrl,
        normalizeMissingAudioStreamError,
        offsetSegments,
        onChunkPlan,
        onChunkTranscription,
        remuxMaxConcurrency: HLS_CHUNK_REMUX_MAX_CONCURRENCY,
        requestId,
        resolveFfmpegBin,
        runFfmpegCommandWithTimeout,
        segmentDownloads,
        segmentEntries,
        segmentTimeoutMs: HLS_SEGMENT_FETCH_TIMEOUT_MS,
        silenceMinDurationSeconds: SILENCE_MIN_DURATION_SECONDS,
        silenceThresholdDb: SILENCE_THRESHOLD_DB,
        startedAt,
        transcribeSectionAudio: groqSections.transcribe,
        // Every ready section goes to Groq at once; the pool narrows only
        // after Groq answers 429 or 503.
        uploadMaxConcurrency: Number.POSITIVE_INFINITY,
        uploadMinConcurrency: minConcurrency,
    })
}

function getSegmentTemplate(session) {
    return join(
        session.segmentsDir,
        `segment-%06d.${session.profile.extension}`,
    )
}

function parseSegmentListEntry(line) {
    const [rawFileName, startSeconds, endSeconds] = line.split(',')
    const fileName = rawFileName?.replace(/^"|"$/g, '')
    if (!fileName || !startSeconds || !endSeconds) {
        return null
    }

    const startMs = Math.round(Number.parseFloat(startSeconds) * 1000)
    const endMs = Math.round(Number.parseFloat(endSeconds) * 1000)
    if (
        !Number.isFinite(startMs) ||
        !Number.isFinite(endMs) ||
        endMs <= startMs
    ) {
        return null
    }

    return {
        fileName,
        startMs,
        endMs,
    }
}

function parseHlsSegmentList(contents) {
    const lines = contents
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
    const entries = []
    let currentStartMs = 0

    for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index]
        if (!line.startsWith('#EXTINF:')) {
            continue
        }

        const durationSeconds = Number.parseFloat(
            line.slice('#EXTINF:'.length).split(',', 1)[0],
        )
        if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
            continue
        }

        const fileName = lines[index + 1]
        if (!fileName || fileName.startsWith('#')) {
            continue
        }

        const durationMs = Math.round(durationSeconds * 1000)
        entries.push({
            fileName,
            startMs: currentStartMs,
            endMs: currentStartMs + durationMs,
        })
        currentStartMs += durationMs
    }

    return entries
}

async function fetchHlsPlaylist({ requestId, url }) {
    return runWithRetry({
        details: {
            timeoutMs: HLS_PLAYLIST_FETCH_TIMEOUT_MS,
            url,
        },
        maxAttempts: HLS_PLAYLIST_FETCH_MAX_ATTEMPTS,
        requestId,
        stage: 'hls-playlist-fetch',
        isRetryable: (error) => {
            if (error instanceof GroqUpstreamError) {
                return (
                    GROQ_BACKPRESSURE_STATUSES.has(error.status) ||
                    error.status >= 500
                )
            }

            return isRetryableOperationError(error)
        },
        operation: async () => {
            try {
                if (isFixtureFileUrl(url)) {
                    return {
                        contents: await readFile(
                            fileURLToPath(new URL(url)),
                            'utf8',
                        ),
                        finalUrl: url,
                    }
                }
            } catch {
                // A fixture URL parse or file read failure falls through to
                // the remote URL fetch below.
            }

            const controller = new AbortController()
            const timeoutHandle = setTimeout(() => {
                controller.abort(
                    createTimeoutError(
                        `playlist fetch timed out after ${HLS_PLAYLIST_FETCH_TIMEOUT_MS}ms`,
                    ),
                )
            }, HLS_PLAYLIST_FETCH_TIMEOUT_MS)

            try {
                const { response, finalUrl } = await fetchPublicRemoteUrl(url, {
                    signal: controller.signal,
                })
                if (!response.ok) {
                    const body = await response.text()
                    const error = new Error(
                        `Failed to fetch playlist URL ${url} (status ${response.status}): ${body.slice(0, 300)}`,
                    )
                    error.status = response.status
                    throw createStageError('hls-playlist-fetch', error, {
                        responseStatus: response.status,
                        url,
                    })
                }
                return { contents: await response.text(), finalUrl }
            } catch (error) {
                throw createStageError('hls-playlist-fetch', error, { url })
            } finally {
                clearTimeout(timeoutHandle)
            }
        },
    })
}

function selectPreferredHlsAudioCandidate(
    mediaCandidates,
    preferredBitrateBitsPerSecond,
) {
    const targetBitrate =
        Number.isFinite(preferredBitrateBitsPerSecond) &&
        preferredBitrateBitsPerSecond > 0
            ? preferredBitrateBitsPerSecond
            : DEFAULT_HLS_TARGET_AUDIO_BITRATE_BITS_PER_SECOND

    return mediaCandidates.reduce((best, candidate) => {
        if (best == null) {
            return candidate
        }

        const candidateDistance = Math.abs(candidate.bitrate - targetBitrate)
        const bestDistance = Math.abs(best.bitrate - targetBitrate)

        if (candidateDistance !== bestDistance) {
            return candidateDistance < bestDistance ? candidate : best
        }

        return candidate.bitrate < best.bitrate ? candidate : best
    }, null)
}

function estimatePlaylistDurationMsFromContents(contents) {
    const lines = String(contents ?? '')
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
    let totalDurationMs = 0

    for (const line of lines) {
        if (!line.startsWith('#EXTINF:')) {
            continue
        }

        const durationSeconds = Number.parseFloat(
            line.slice('#EXTINF:'.length).split(',', 1)[0],
        )
        if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
            continue
        }

        totalDurationMs += Math.round(durationSeconds * 1000)
    }

    return totalDurationMs > 0 ? totalDurationMs : null
}

function resolveHlsAudioPlaylistUrl(
    masterUrl,
    masterContents,
    preferredBitrateBitsPerSecond = DEFAULT_HLS_TARGET_AUDIO_BITRATE_BITS_PER_SECOND,
) {
    const resolvedPreferredBitrateBitsPerSecond =
        Number.isFinite(preferredBitrateBitsPerSecond) &&
        preferredBitrateBitsPerSecond > 0
            ? preferredBitrateBitsPerSecond
            : DEFAULT_HLS_TARGET_AUDIO_BITRATE_BITS_PER_SECOND
    const lines = masterContents
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0)

    const mediaCandidates = []
    for (const line of lines) {
        if (!line.startsWith('#EXT-X-MEDIA:')) {
            continue
        }
        const attributes = parseM3u8AttributeList(
            line.slice('#EXT-X-MEDIA:'.length),
        )
        if (
            String(attributes.TYPE ?? '').toUpperCase() !== 'AUDIO' ||
            typeof attributes.URI !== 'string' ||
            attributes.URI.trim().length === 0
        ) {
            continue
        }

        const absoluteUrl = new URL(attributes.URI, masterUrl).toString()
        mediaCandidates.push({
            bitrate: parseAudioBitrate(absoluteUrl, attributes['GROUP-ID']),
            url: absoluteUrl,
        })
    }

    if (mediaCandidates.length > 0) {
        const fallbackCandidate =
            selectPreferredHlsAudioCandidate(
                mediaCandidates,
                preferredBitrateBitsPerSecond,
            ) ?? mediaCandidates[0]
        return {
            audioCandidateCount: mediaCandidates.length,
            mediaPlaylistUrl: fallbackCandidate.url,
            preferredBitrateBitsPerSecond:
                resolvedPreferredBitrateBitsPerSecond,
            selectedAudioBitrateBitsPerSecond: normalizeParsedBitrate(
                fallbackCandidate.bitrate,
            ),
            selectionReason: 'audio-media-rendition',
        }
    }

    const inlineVariant = lines.find((line) => !line.startsWith('#'))
    if (inlineVariant && /\.m3u8(?:$|\?)/i.test(inlineVariant)) {
        const mediaPlaylistUrl = new URL(inlineVariant, masterUrl).toString()
        return {
            audioCandidateCount: 0,
            mediaPlaylistUrl,
            preferredBitrateBitsPerSecond:
                resolvedPreferredBitrateBitsPerSecond,
            selectedAudioBitrateBitsPerSecond: normalizeParsedBitrate(
                parseAudioBitrate(mediaPlaylistUrl, null),
            ),
            selectionReason: 'inline-media-playlist',
        }
    }

    return {
        audioCandidateCount: 0,
        mediaPlaylistUrl: masterUrl,
        preferredBitrateBitsPerSecond: resolvedPreferredBitrateBitsPerSecond,
        selectedAudioBitrateBitsPerSecond: normalizeParsedBitrate(
            parseAudioBitrate(masterUrl, null),
        ),
        selectionReason: 'source-url-fallback',
    }
}

async function resolveHlsMediaPlaylist(params) {
    const startedAt = Date.now()
    const { contents: masterContents, finalUrl: masterUrl } =
        await fetchHlsPlaylist({
            requestId: params.requestId,
            url: params.sourceUrl,
        })
    const sourceUrlClassification = classifyHlsSourceUrl(params.sourceUrl)
    if (masterContents.includes('#EXTINF:')) {
        logStage(
            params.requestId,
            'Resolved HLS source playlist without master expansion',
            {
                mediaPlaylistUrl: masterUrl,
                sourceUrl: params.sourceUrl,
                sourceUrlClassification,
            },
        )
        return {
            audioCandidateCount: 0,
            mediaPlaylistUrl: masterUrl,
            mediaPlaylistContents: masterContents,
            preferredAudioBitrateBitsPerSecond:
                DEFAULT_HLS_TARGET_AUDIO_BITRATE_BITS_PER_SECOND,
            selectedAudioSelectionReason: 'source-is-media-playlist',
            selectedAudioBitrateBitsPerSecond: normalizeParsedBitrate(
                parseAudioBitrate(params.sourceUrl, null),
            ),
            sourceUrlClassification,
            resolutionDurationMs: Date.now() - startedAt,
        }
    }

    const resolved = resolveHlsAudioPlaylistUrl(masterUrl, masterContents)
    let mediaPlaylist = await fetchHlsPlaylist({
        requestId: params.requestId,
        url: resolved.mediaPlaylistUrl,
    })
    let selectedResolution = resolved
    let selectedAudioSelectionReason = resolved.selectionReason
    const defaultCandidateDurationMs = estimatePlaylistDurationMsFromContents(
        mediaPlaylist.contents,
    )

    if (
        resolved.audioCandidateCount > 1 &&
        defaultCandidateDurationMs != null &&
        defaultCandidateDurationMs > DEFAULT_HLS_LONG_FORM_DURATION_THRESHOLD_MS
    ) {
        const longFormPreferredResolution = resolveHlsAudioPlaylistUrl(
            masterUrl,
            masterContents,
            DEFAULT_HLS_LONG_FORM_TARGET_AUDIO_BITRATE_BITS_PER_SECOND,
        )

        if (
            longFormPreferredResolution.mediaPlaylistUrl !==
            selectedResolution.mediaPlaylistUrl
        ) {
            mediaPlaylist = await fetchHlsPlaylist({
                requestId: params.requestId,
                url: longFormPreferredResolution.mediaPlaylistUrl,
            })
            selectedResolution = longFormPreferredResolution
            selectedAudioSelectionReason =
                'long-form-lower-bitrate-audio-rendition'
        } else {
            selectedAudioSelectionReason = 'long-form-default-audio-rendition'
        }
    }

    return {
        audioCandidateCount: selectedResolution.audioCandidateCount,
        mediaPlaylistUrl: mediaPlaylist.finalUrl,
        mediaPlaylistContents: mediaPlaylist.contents,
        preferredAudioBitrateBitsPerSecond:
            selectedResolution.preferredBitrateBitsPerSecond,
        selectedAudioBitrateBitsPerSecond:
            selectedResolution.selectedAudioBitrateBitsPerSecond,
        selectedAudioSelectionReason,
        sourceUrlClassification,
        resolutionDurationMs: Date.now() - startedAt,
    }
}

function findHlsPlanningBitrateBitsPerSecond(params) {
    const candidates = [
        {
            bitrateBitsPerSecond: params.selectedAudioBitrateBitsPerSecond,
            source: 'master-playlist-selection',
        },
        {
            bitrateBitsPerSecond: normalizeParsedBitrate(
                parseAudioBitrate(params.mediaPlaylistUrl, null),
            ),
            source: 'media-playlist-url',
        },
        {
            bitrateBitsPerSecond: normalizeParsedBitrate(
                parseAudioBitrate(params.initSegmentUrl, null),
            ),
            source: 'init-segment-url',
        },
        {
            bitrateBitsPerSecond: normalizeParsedBitrate(
                parseAudioBitrate(params.segmentEntries[0]?.url, null),
            ),
            source: 'first-segment-url',
        },
    ]

    const selectedCandidate = candidates.find(
        (candidate) =>
            Number.isFinite(candidate.bitrateBitsPerSecond) &&
            candidate.bitrateBitsPerSecond > 0,
    )

    if (selectedCandidate) {
        return selectedCandidate
    }

    return {
        bitrateBitsPerSecond:
            DEFAULT_HLS_FALLBACK_ESTIMATED_BITRATE_BITS_PER_SECOND,
        source: 'fallback-default',
    }
}

function getBudgetLimitedChunkDurationMs(params) {
    if (
        !Number.isFinite(params.effectiveUploadBudgetBytes) ||
        params.effectiveUploadBudgetBytes <= 0 ||
        !Number.isFinite(params.bitrateBitsPerSecond) ||
        params.bitrateBitsPerSecond <= 0
    ) {
        return params.targetChunkDurationMs
    }

    const budgetLimitedDurationMs = Math.floor(
        (params.effectiveUploadBudgetBytes * 8 * 1000) /
            params.bitrateBitsPerSecond,
    )
    return Math.max(MIN_MERGEABLE_CHUNK_DURATION_MS, budgetLimitedDurationMs)
}

function chooseTargetChunkDurationMs(params) {
    const baseTargetChunkDurationMs =
        params.mediaDurationMs <= params.longFormDurationThresholdMs
            ? params.shortTargetChunkDurationMs
            : params.longTargetChunkDurationMs
    const budgetLimitedChunkDurationMs = getBudgetLimitedChunkDurationMs({
        bitrateBitsPerSecond: params.bitrateBitsPerSecond,
        effectiveUploadBudgetBytes: params.effectiveUploadBudgetBytes,
        targetChunkDurationMs: baseTargetChunkDurationMs,
    })

    return Math.max(
        MIN_MERGEABLE_CHUNK_DURATION_MS,
        Math.min(baseTargetChunkDurationMs, budgetLimitedChunkDurationMs),
    )
}

function shouldAttemptSinglePassHlsTranscription(params) {
    return (
        params.forceChunking !== true &&
        params.mediaDurationMs <= params.longFormDurationThresholdMs &&
        params.estimatedFullAudioBytes != null &&
        params.estimatedFullAudioBytes <= params.effectiveUploadBudgetBytes
    )
}

function shouldRunHlsSilenceAnalysis(mediaDurationMs) {
    return mediaDurationMs <= HLS_ENABLE_SILENCE_ANALYSIS_MAX_DURATION_MS
}

function findClosestSilenceBoundaryMs(params) {
    const candidateBoundaries = params.silenceBoundariesMs.filter(
        (boundaryMs) =>
            boundaryMs > params.startMs &&
            boundaryMs >= params.minBoundaryMs &&
            boundaryMs <= params.maxBoundaryMs &&
            (params.effectiveUploadBudgetBytes == null ||
                params.bitrateBitsPerSecond == null ||
                estimateBytesForRange(
                    { startMs: params.startMs, endMs: boundaryMs },
                    params.bitrateBitsPerSecond,
                ) <= params.effectiveUploadBudgetBytes),
    )

    if (candidateBoundaries.length === 0) {
        return null
    }

    return candidateBoundaries.reduce((closestBoundaryMs, boundaryMs) => {
        if (closestBoundaryMs == null) {
            return boundaryMs
        }

        return Math.abs(boundaryMs - params.targetBoundaryMs) <
            Math.abs(closestBoundaryMs - params.targetBoundaryMs)
            ? boundaryMs
            : closestBoundaryMs
    }, null)
}

function findHardBoundaryMs(params) {
    const candidateBoundaryMs = params.segmentBoundaryMs.filter(
        (boundaryMs) =>
            boundaryMs > params.startMs &&
            boundaryMs >= params.minBoundaryMs &&
            boundaryMs <= params.maxBoundaryMs,
    )

    if (candidateBoundaryMs.length === 0) {
        return null
    }

    return (
        candidateBoundaryMs.find(
            (boundaryMs) => boundaryMs >= params.targetBoundaryMs,
        ) ?? candidateBoundaryMs[candidateBoundaryMs.length - 1]
    )
}

function mergeSmallTailHlsChunk(params) {
    if (params.chunks.length < 2) {
        return {
            chunks: params.chunks,
            mergedTail: false,
        }
    }

    const lastChunk = params.chunks[params.chunks.length - 1]
    const tailDurationMs = lastChunk.endMs - lastChunk.startMs
    if (tailDurationMs >= params.tailMergeMinDurationMs) {
        return {
            chunks: params.chunks,
            mergedTail: false,
        }
    }

    const previousChunk = params.chunks[params.chunks.length - 2]
    const mergedRange = {
        startMs: previousChunk.startMs,
        endMs: lastChunk.endMs,
    }
    const mergedEstimatedBytes = estimateBytesForRange(
        mergedRange,
        params.bitrateBitsPerSecond,
    )
    if (
        mergedEstimatedBytes != null &&
        mergedEstimatedBytes > params.effectiveUploadBudgetBytes
    ) {
        return {
            chunks: params.chunks,
            mergedTail: false,
        }
    }

    const mergedChunks = [
        ...params.chunks.slice(0, -2),
        {
            ...previousChunk,
            endMs: lastChunk.endMs,
            cutReason: 'tail-merge',
            estimatedBytes: mergedEstimatedBytes,
            targetBoundaryMs: lastChunk.targetBoundaryMs,
        },
    ].map((chunk, chunkIndex) => ({
        ...chunk,
        chunkIndex,
    }))

    return {
        chunks: mergedChunks,
        mergedTail: true,
        mergedTailDetails: {
            mergedEstimatedBytes,
            originalTailDurationMs: tailDurationMs,
        },
    }
}

function buildHlsChunkPlans(params) {
    const segmentBoundaryMs = params.segmentEntries.map(
        (segment) => segment.endMs,
    )
    const targetChunkDurationMs = chooseTargetChunkDurationMs({
        mediaDurationMs: params.mediaDurationMs,
        shortTargetChunkDurationMs:
            params.chunkStrategy.shortTargetChunkDurationMs,
        longTargetChunkDurationMs:
            params.chunkStrategy.longTargetChunkDurationMs,
        longFormDurationThresholdMs:
            params.chunkStrategy.longFormDurationThresholdMs,
        effectiveUploadBudgetBytes:
            params.chunkStrategy.effectiveUploadBudgetBytes,
        bitrateBitsPerSecond: params.bitrateBitsPerSecond,
    })
    const maxChunkDurationMs = Math.max(
        targetChunkDurationMs,
        Math.min(
            getBudgetLimitedChunkDurationMs({
                bitrateBitsPerSecond: params.bitrateBitsPerSecond,
                effectiveUploadBudgetBytes:
                    params.chunkStrategy.effectiveUploadBudgetBytes,
                targetChunkDurationMs: params.chunkStrategy.maxChunkDurationMs,
            }),
            targetChunkDurationMs +
                params.chunkStrategy.silenceSearchWindowAfterMs,
        ),
    )
    const minChunkDurationMs = Math.max(
        MIN_MERGEABLE_CHUNK_DURATION_MS,
        Math.min(
            targetChunkDurationMs,
            targetChunkDurationMs -
                params.chunkStrategy.silenceSearchWindowBeforeMs,
        ),
    )

    const chunks = []
    let chunkStartMs = 0

    while (chunkStartMs < params.mediaDurationMs) {
        const targetBoundaryMs = Math.min(
            params.mediaDurationMs,
            chunkStartMs + targetChunkDurationMs,
        )
        const maxBoundaryMs = Math.min(
            params.mediaDurationMs,
            chunkStartMs + maxChunkDurationMs,
        )
        const minBoundaryMs = Math.min(
            targetBoundaryMs,
            chunkStartMs + minChunkDurationMs,
        )
        const silenceBoundaryMs =
            targetBoundaryMs >= params.mediaDurationMs
                ? null
                : findClosestSilenceBoundaryMs({
                      bitrateBitsPerSecond: params.bitrateBitsPerSecond,
                      effectiveUploadBudgetBytes:
                          params.chunkStrategy.effectiveUploadBudgetBytes,
                      maxBoundaryMs,
                      minBoundaryMs,
                      silenceBoundariesMs: params.silenceBoundariesMs,
                      startMs: chunkStartMs,
                      targetBoundaryMs,
                  })

        const selectedBoundaryMs =
            targetBoundaryMs >= params.mediaDurationMs
                ? params.mediaDurationMs
                : (silenceBoundaryMs ??
                  findHardBoundaryMs({
                      maxBoundaryMs,
                      minBoundaryMs,
                      segmentBoundaryMs,
                      startMs: chunkStartMs,
                      targetBoundaryMs,
                  }) ??
                  params.mediaDurationMs)

        if (selectedBoundaryMs <= chunkStartMs) {
            throw new Error(
                'HLS chunk planning failed to advance the chunk cursor',
            )
        }

        chunks.push({
            chunkIndex: chunks.length,
            startMs: chunkStartMs,
            endMs: selectedBoundaryMs,
            cutReason:
                targetBoundaryMs >= params.mediaDurationMs
                    ? 'final-tail'
                    : silenceBoundaryMs != null
                      ? 'silence'
                      : 'hard-target',
            estimatedBytes: estimateBytesForRange(
                { startMs: chunkStartMs, endMs: selectedBoundaryMs },
                params.bitrateBitsPerSecond,
            ),
            targetBoundaryMs,
        })
        chunkStartMs = selectedBoundaryMs
    }

    const mergedTailResult = mergeSmallTailHlsChunk({
        bitrateBitsPerSecond: params.bitrateBitsPerSecond,
        chunks,
        effectiveUploadBudgetBytes:
            params.chunkStrategy.effectiveUploadBudgetBytes,
        tailMergeMinDurationMs: params.chunkStrategy.tailMergeMinDurationMs,
    })

    return {
        chunks: mergedTailResult.chunks,
        mergedTail: mergedTailResult.mergedTail,
        mergedTailDetails: mergedTailResult.mergedTailDetails,
        targetChunkDurationMs,
        maxChunkDurationMs,
        minChunkDurationMs,
    }
}

async function detectRemoteHlsSilenceBoundaries(params) {
    return runWithRetry({
        details: {
            mediaPlaylistUrl: params.mediaPlaylistUrl,
            timeoutMs: HLS_SILENCE_ANALYSIS_TIMEOUT_MS,
        },
        maxAttempts: HLS_SILENCE_ANALYSIS_MAX_ATTEMPTS,
        requestId: params.requestId,
        stage: 'hls-silence-analysis',
        operation: async () => {
            const startedAt = Date.now()
            const silenceBoundariesMs = []
            const targetChunkDurationMs = chooseTargetChunkDurationMs({
                mediaDurationMs: params.mediaDurationMs,
                shortTargetChunkDurationMs:
                    params.chunkStrategy.shortTargetChunkDurationMs,
                longTargetChunkDurationMs:
                    params.chunkStrategy.longTargetChunkDurationMs,
                longFormDurationThresholdMs:
                    params.chunkStrategy.longFormDurationThresholdMs,
                effectiveUploadBudgetBytes:
                    params.chunkStrategy.effectiveUploadBudgetBytes,
                bitrateBitsPerSecond: params.bitrateBitsPerSecond,
            })
            const scanWindows = []
            for (
                let targetBoundaryMs = targetChunkDurationMs;
                targetBoundaryMs < params.mediaDurationMs;
                targetBoundaryMs += targetChunkDurationMs
            ) {
                const startMs = Math.max(
                    0,
                    targetBoundaryMs -
                        params.chunkStrategy.silenceSearchWindowBeforeMs,
                )
                const endMs = Math.min(
                    params.mediaDurationMs,
                    targetBoundaryMs +
                        params.chunkStrategy.silenceSearchWindowAfterMs,
                )
                if (endMs <= startMs) {
                    continue
                }
                scanWindows.push({
                    targetBoundaryMs,
                    startMs,
                    endMs,
                })
            }

            logStage(
                params.requestId,
                'Starting focused HLS silence analysis',
                {
                    mediaPlaylistUrl: params.mediaPlaylistUrl,
                    scanConcurrency: Math.min(
                        DEFAULT_HLS_SILENCE_ANALYSIS_SCAN_CONCURRENCY,
                        scanWindows.length,
                    ),
                    scanWindowCount: scanWindows.length,
                    targetChunkDurationMs,
                },
            )

            const consumeWindow = async (window, windowIndex) => {
                const segmentWindow = findSegmentWindowForRange(
                    params.segmentEntries,
                    window.startMs,
                    window.endMs,
                )
                const tempDir = await mkdtemp(
                    join(tmpdir(), 'memex-hls-silence-scan-'),
                )

                try {
                    const ffmpegInput = await buildSegmentHlsFfmpegInput({
                        directory: tempDir,
                        mediaPlaylistUrl: params.mediaPlaylistUrl,
                        mediaSequence: segmentWindow.startIndex,
                        playlistName: 'window.m3u8',
                        segmentDownloads: params.segmentDownloads,
                        segments: segmentWindow.segments,
                    })

                    await runFfmpegCommandWithTimeout({
                        args: [
                            '-hide_banner',
                            '-nostdin',
                            '-loglevel',
                            'info',
                            ...ffmpegInput.args,
                            '-map',
                            '0:a:0',
                            '-af',
                            `silencedetect=n=${SILENCE_THRESHOLD_DB}dB:d=${SILENCE_MIN_DURATION_SECONDS}`,
                            '-f',
                            'null',
                            '-',
                        ],
                        cwd: tempDir,
                        requestId: params.requestId,
                        stage: 'hls-silence-analysis',
                        env: ffmpegInput.env,
                        stdinText: ffmpegInput.stdinText,
                        stderrLineHandler: (line) => {
                            const boundaryMs = parseSilenceBoundaryMs(line)
                            if (boundaryMs == null) {
                                return
                            }

                            const absoluteBoundaryMs =
                                segmentWindow.playlistStartMs + boundaryMs
                            if (
                                absoluteBoundaryMs <= window.startMs ||
                                absoluteBoundaryMs >= window.endMs ||
                                absoluteBoundaryMs >= params.mediaDurationMs
                            ) {
                                return
                            }

                            if (
                                !silenceBoundariesMs.includes(
                                    absoluteBoundaryMs,
                                )
                            ) {
                                silenceBoundariesMs.push(absoluteBoundaryMs)
                            }
                        },
                        timeoutMs: HLS_SILENCE_ANALYSIS_TIMEOUT_MS,
                    })
                } finally {
                    await rm(tempDir, { recursive: true, force: true })
                }

                logStage(
                    params.requestId,
                    'Completed focused HLS silence scan window',
                    {
                        endMs: window.endMs,
                        segmentWindowCount: segmentWindow.segments.length,
                        segmentWindowEndIndex: segmentWindow.endIndex,
                        segmentWindowStartIndex: segmentWindow.startIndex,
                        startMs: window.startMs,
                        targetBoundaryMs: window.targetBoundaryMs,
                        windowIndex,
                    },
                )
            }

            let nextWindowIndex = 0
            const workerCount = Math.min(
                DEFAULT_HLS_SILENCE_ANALYSIS_SCAN_CONCURRENCY,
                scanWindows.length,
            )
            const workers = Array.from({ length: workerCount }, async () => {
                while (nextWindowIndex < scanWindows.length) {
                    const windowIndex = nextWindowIndex
                    nextWindowIndex += 1
                    await consumeWindow(scanWindows[windowIndex], windowIndex)
                }
            })
            await Promise.all(workers)

            silenceBoundariesMs.sort((left, right) => left - right)

            logStage(
                params.requestId,
                'Completed focused HLS silence analysis',
                {
                    analysisDurationMs: Date.now() - startedAt,
                    firstSilenceBoundaryMs: silenceBoundariesMs[0] ?? null,
                    lastSilenceBoundaryMs:
                        silenceBoundariesMs[silenceBoundariesMs.length - 1] ??
                        null,
                    mediaPlaylistUrl: params.mediaPlaylistUrl,
                    scanWindowCount: scanWindows.length,
                    silenceBoundaryCount: silenceBoundariesMs.length,
                    targetChunkDurationMs,
                },
            )

            return {
                silenceBoundariesMs,
                analysisDurationMs: Date.now() - startedAt,
            }
        },
    })
}

async function remuxHlsChunkBuffer(params) {
    return runWithRetry({
        details: {
            chunkIndex: params.chunk.chunkIndex,
            cutReason: params.chunk.cutReason,
            durationMs: params.chunk.endMs - params.chunk.startMs,
            endMs: params.chunk.endMs,
            mediaPlaylistUrl: params.mediaPlaylistUrl,
            startMs: params.chunk.startMs,
            timeoutMs: HLS_CHUNK_REMUX_TIMEOUT_MS,
        },
        maxAttempts: HLS_CHUNK_REMUX_MAX_ATTEMPTS,
        requestId: params.requestId,
        stage: 'hls-chunk-remux',
        operation: async () => {
            const tempDir = await mkdtemp(join(tmpdir(), 'memex-hls-remux-'))
            const remuxStartedAt = Date.now()

            try {
                const segmentWindow = findSegmentWindowForRange(
                    params.segmentEntries,
                    params.chunk.startMs,
                    params.chunk.endMs,
                )
                const relativeStartMs = Math.max(
                    0,
                    params.chunk.startMs - segmentWindow.playlistStartMs,
                )
                const playlistWindowDurationMs =
                    segmentWindow.playlistEndMs - segmentWindow.playlistStartMs
                logStage(params.requestId, 'Starting HLS chunk remux', {
                    chunkIndex: params.chunk.chunkIndex,
                    cutReason: params.chunk.cutReason,
                    durationMs: params.chunk.endMs - params.chunk.startMs,
                    endMs: params.chunk.endMs,
                    estimatedBytes: params.chunk.estimatedBytes ?? null,
                    playlistWindowDurationMs,
                    relativeStartMs,
                    segmentWindowEndIndex: segmentWindow.endIndex,
                    segmentWindowStartIndex: segmentWindow.startIndex,
                    segmentWindowCount: segmentWindow.segments.length,
                    startMs: params.chunk.startMs,
                    targetBoundaryMs: params.chunk.targetBoundaryMs,
                })

                const ffmpegInput = await buildSegmentHlsFfmpegInput({
                    directory: tempDir,
                    mediaPlaylistUrl: params.mediaPlaylistUrl,
                    mediaSequence: segmentWindow.startIndex,
                    playlistName: 'chunk.m3u8',
                    segmentDownloads: params.segmentDownloads,
                    segments: segmentWindow.segments,
                })
                const downloadDurationMs = Date.now() - remuxStartedAt

                const outputPath = join(tempDir, 'chunk.m4a')
                try {
                    await runFfmpegCommandWithTimeout({
                        args: [
                            '-hide_banner',
                            '-nostdin',
                            '-loglevel',
                            'error',
                            '-fflags',
                            '+genpts',
                            ...ffmpegInput.args,
                            '-map',
                            '0:a:0',
                            '-ss',
                            formatSeconds(relativeStartMs),
                            '-t',
                            formatSeconds(
                                params.chunk.endMs - params.chunk.startMs,
                            ),
                            '-c:a',
                            'copy',
                            '-f',
                            'ipod',
                            outputPath,
                        ],
                        cwd: tempDir,
                        requestId: params.requestId,
                        stage: 'hls-chunk-remux',
                        env: ffmpegInput.env,
                        stdinText: ffmpegInput.stdinText,
                        timeoutMs: HLS_CHUNK_REMUX_TIMEOUT_MS,
                    })
                } catch (error) {
                    const normalizedError = normalizeMissingAudioStreamError(
                        error,
                        'hls-chunk-remux',
                        {
                            chunkIndex: params.chunk.chunkIndex,
                            mediaPlaylistUrl: params.mediaPlaylistUrl,
                        },
                    )
                    if (normalizedError !== error) {
                        logStage(
                            params.requestId,
                            'HLS chunk remux detected no audio stream',
                            {
                                chunkIndex: params.chunk.chunkIndex,
                                mediaPlaylistUrl: params.mediaPlaylistUrl,
                            },
                        )
                    }
                    throw normalizedError
                }

                const output = await readFile(outputPath)
                if (output.length === 0) {
                    throw createStageError(
                        'hls-chunk-remux',
                        new Error('ffmpeg HLS remux produced an empty output'),
                        {
                            chunkIndex: params.chunk.chunkIndex,
                            mediaPlaylistUrl: params.mediaPlaylistUrl,
                        },
                    )
                }

                logStage(params.requestId, 'Completed HLS chunk remux', {
                    actualOutputBytes: output.length,
                    chunkIndex: params.chunk.chunkIndex,
                    downloadDurationMs,
                    playlistWindowDurationMs,
                    remuxDurationMs: Date.now() - remuxStartedAt,
                })

                return {
                    buffer: output,
                    remuxDurationMs: Date.now() - remuxStartedAt,
                }
            } finally {
                await rm(tempDir, { recursive: true, force: true })
            }
        },
    })
}

function getSegmentOutputArgs(session) {
    if (usesFragmentedMp4Segments(session.profile)) {
        // MP4 output emits short fMP4/HLS fragments so chunk uploads can stay
        // in Groq-compatible audio/mp4 form for both copy and AAC transcode.
        return [
            ...session.profile.outputArgs,
            '-f',
            'hls',
            '-hls_time',
            formatSeconds(SEGMENT_DURATION_MS),
            '-hls_list_size',
            '0',
            '-hls_playlist_type',
            'event',
            '-hls_segment_type',
            'fmp4',
            '-hls_fmp4_init_filename',
            FMP4_INIT_SEGMENT_FILE_NAME,
            '-hls_segment_filename',
            join(session.segmentsDir, 'segment-%06d.m4s'),
            session.segmentListPath,
        ]
    }

    return [
        ...session.profile.outputArgs,
        '-f',
        'segment',
        '-segment_time',
        formatSeconds(SEGMENT_DURATION_MS),
        '-segment_start_number',
        '0',
        '-reset_timestamps',
        '1',
        '-segment_list',
        session.segmentListPath,
        '-segment_list_type',
        'csv',
        '-segment_list_flags',
        '+live',
        '-segment_list_size',
        '0',
        '-segment_format',
        'mp3',
        getSegmentTemplate(session),
    ]
}

function getReadySegmentCount(session) {
    return session.segmentEntries.length
}

function getSessionMediaUrlHost(session) {
    if (typeof session.mediaUrl !== 'string' || session.mediaUrl.length === 0) {
        return null
    }

    try {
        return new URL(session.mediaUrl).host
    } catch {
        return null
    }
}

function buildZeroOutputSessionDiagnostics({
    chunkTranscriptions,
    hasAnyChunk,
    maxChunkEndMs,
    session,
}) {
    return {
        availableUntilMs: session.availableUntilMs,
        chunkQueueDepth: session.chunkQueue.length,
        chunkTranscriptionsCount: chunkTranscriptions.size,
        currentChunkStartMs: session.currentChunkStartMs,
        hasAnyChunk,
        maxChunkEndMs,
        mediaDurationMs: session.mediaDurationMs,
        mediaUrlHost: getSessionMediaUrlHost(session),
        nextChunkIndex: session.nextChunkIndex,
        nextSegmentCursor: session.nextSegmentCursor,
        producerFinished: session.producerFinished,
        profileContentType: session.profile.contentType,
        profileMode: session.profile.mode,
        readySegmentCount: getReadySegmentCount(session),
        sessionId: session.sessionId,
        silenceBoundaryCount: session.silenceBoundariesMs.length,
        sourceType: session.sourceType,
        stderrSnippet:
            session.producerStderrSnippet?.trim().length > 0
                ? normalizeErrorBodySnippet(session.producerStderrSnippet)
                : null,
    }
}

function isZeroTranscribableChunksError(error) {
    if (!(error instanceof Error)) {
        return false
    }

    if (error.message.includes('session-zero-transcribable-chunks')) {
        return true
    }

    const cause = error.cause
    return (
        isRecord(cause) && cause.stage === 'session-zero-transcribable-chunks'
    )
}

function buildEmptyTranscriptionResponse({
    mediaDurationMs = null,
    waveform = null,
}) {
    return {
        text: '',
        segments: [],
        transcription_info: {
            duration:
                typeof mediaDurationMs === 'number' &&
                Number.isFinite(mediaDurationMs)
                    ? mediaDurationMs / 1000
                    : 0,
        },
        ...(waveform ? { waveform } : {}),
    }
}

function flushSessionWaiters(session) {
    while (session.waiters.length > 0) {
        const waiter = session.waiters[0]

        if (session.error) {
            session.waiters.shift()
            waiter.reject(session.error)
            continue
        }

        if (session.chunkQueue.length > 0) {
            const nextChunk = session.chunkQueue.shift()
            session.waiters.shift()
            maybeMarkSessionFinished(session)
            waiter.resolve(nextChunk)
            continue
        }

        if (session.isFinished || session.isClosed) {
            session.waiters.shift()
            waiter.resolve(null)
            continue
        }

        break
    }
}

function getSessionMediaDurationMs(session) {
    return Math.max(
        session.mediaDurationMs ?? 0,
        session.availableUntilMs,
        session.currentChunkStartMs,
    )
}

function maybeMarkSessionFinished(session) {
    if (
        session.producerFinished &&
        session.currentChunkStartMs >= getSessionMediaDurationMs(session) &&
        session.chunkQueue.length === 0
    ) {
        session.isFinished = true
        flushSessionWaiters(session)
    }
}

function handleSessionError(session, error) {
    if (session.error || session.isClosed) {
        return
    }

    session.error =
        error instanceof Error ? error : new Error(String(error ?? 'Unknown'))
    logStage(session.requestId, 'Session producer failed', {
        message: session.error.message,
        errorDetails: serializeErrorDetails(session.error),
        stderrSnippet:
            session.producerStderrSnippet?.trim().length > 0
                ? normalizeErrorBodySnippet(session.producerStderrSnippet)
                : null,
    })
    flushSessionWaiters(session)
}

function addUniqueSilenceBoundary(session, boundaryMs) {
    if (!Number.isFinite(boundaryMs) || boundaryMs <= 0) {
        return
    }

    if (session.silenceBoundariesMs.includes(boundaryMs)) {
        return
    }

    session.silenceBoundariesMs.push(boundaryMs)
    session.silenceBoundariesMs.sort((left, right) => left - right)
}

function maybeLogFirstAudioBytes(session) {
    if (session.didLogFirstAudioBytes || session.availableUntilMs <= 0) {
        return
    }

    session.didLogFirstAudioBytes = true
    logStage(session.requestId, 'First audio bytes available', {
        availableUntilMs: session.availableUntilMs,
        readySegmentCount: getReadySegmentCount(session),
    })
}

function attachLineHandler(stream, onLine) {
    let buffer = ''
    stream.on('data', (chunk) => {
        buffer += chunk.toString()
        let newlineIndex = buffer.indexOf('\n')
        while (newlineIndex !== -1) {
            const line = buffer.slice(0, newlineIndex).trim()
            buffer = buffer.slice(newlineIndex + 1)
            if (line.length > 0) {
                onLine(line)
            }
            newlineIndex = buffer.indexOf('\n')
        }
    })
}

async function consumeProducerInputStream(session, inputStream) {
    let sourceCopyStream = null
    try {
        const normalizedInputStream = normalizeInputStream(inputStream)
        if (!normalizedInputStream) {
            session.producer.stdin.end()
            return
        }

        logStage(session.requestId, 'Session source stream upload started', {
            sessionId: session.sessionId,
        })
        sourceCopyStream = createWriteStream(session.sourceCopyPath)
        for await (const chunk of normalizedInputStream) {
            if (!session.producer.stdin.write(chunk)) {
                await once(session.producer.stdin, 'drain')
            }
            if (!sourceCopyStream.write(chunk)) {
                await once(sourceCopyStream, 'drain')
            }
        }
        session.producer.stdin.end()
        sourceCopyStream.end()
        await Promise.all([
            finished(session.producer.stdin, {
                cleanup: true,
                readable: false,
            }),
            once(sourceCopyStream, 'finish'),
        ])
        logStage(session.requestId, 'Session source stream upload completed', {
            sessionId: session.sessionId,
        })
    } catch (error) {
        sourceCopyStream?.destroy()
        if (!session.isClosed) {
            handleSessionError(session, error)
            session.producer?.kill('SIGKILL')
        }
        throw error
    }
}

async function copyUploadedSourceToSession(session, inputStream) {
    let sourceCopyStream = null
    try {
        const normalizedInputStream = normalizeInputStream(inputStream)
        if (!normalizedInputStream) {
            return
        }

        logStage(session.requestId, 'Session source file copy started', {
            sessionId: session.sessionId,
        })
        sourceCopyStream = createWriteStream(session.sourceCopyPath)
        for await (const chunk of normalizedInputStream) {
            if (!sourceCopyStream.write(chunk)) {
                await once(sourceCopyStream, 'drain')
            }
        }
        sourceCopyStream.end()
        await once(sourceCopyStream, 'finish')
        logStage(session.requestId, 'Session source file copy completed', {
            sessionId: session.sessionId,
        })
    } catch (error) {
        sourceCopyStream?.destroy()
        if (!session.isClosed) {
            handleSessionError(session, error)
        }
        throw error
    }
}

function shouldProduceFromUploadedSourceFile(inputFormatHint) {
    const normalized = String(inputFormatHint ?? '')
        .trim()
        .toLowerCase()
    return ['m4a', 'mp4', 'mov', 'm4v', 'audio/mp4', 'video/mp4'].includes(
        normalized,
    )
}

function getMediaBytesPayload(payload) {
    if (!payload || typeof payload !== 'object') {
        return null
    }
    if (
        typeof payload.mediaBase64 !== 'string' ||
        payload.mediaBase64.trim().length === 0 ||
        typeof payload.mimeType !== 'string' ||
        payload.mimeType.trim().length === 0
    ) {
        return null
    }

    return {
        bytes: Buffer.from(payload.mediaBase64, 'base64'),
        mimeType: payload.mimeType.trim(),
        fileName:
            typeof payload.fileName === 'string' &&
            payload.fileName.trim().length > 0
                ? payload.fileName.trim()
                : null,
    }
}

function inferUploadedMediaInputFormatHint(media) {
    const mimeType = media.mimeType.toLowerCase()
    if (mimeType.includes('audio/mp4') || mimeType.includes('video/mp4')) {
        return 'm4a'
    }

    const fileName = media.fileName?.toLowerCase() ?? ''
    if (
        fileName.endsWith('.m4a') ||
        fileName.endsWith('.mp4') ||
        fileName.endsWith('.m4v') ||
        fileName.endsWith('.mov')
    ) {
        return 'm4a'
    }
    if (fileName.endsWith('.wav') || mimeType.includes('wav')) {
        return 'wav'
    }

    return null
}

function isCopySafeDirectMediaMimeType(mediaMimeType) {
    const normalized = String(mediaMimeType ?? '')
        .trim()
        .toLowerCase()
    if (!normalized) {
        return false
    }

    return (
        normalized.includes('audio/mp4') ||
        normalized.includes('video/mp4') ||
        normalized.includes('audio/x-m4a') ||
        normalized.includes('audio/aac') ||
        normalized.includes('audio/mp4a')
    )
}

function shouldForceTranscodeDirectMedia({ mediaMimeType = null, mediaUrl }) {
    if (isLikelyHlsUrl(mediaUrl)) {
        return false
    }

    if (typeof mediaMimeType !== 'string' || !mediaMimeType.trim()) {
        return false
    }

    return !isCopySafeDirectMediaMimeType(mediaMimeType)
}

function resolveInputDemuxer(inputFormatHint) {
    const normalized = String(inputFormatHint ?? '')
        .trim()
        .toLowerCase()
    return INPUT_FORMAT_HINT_DEMUXERS.get(normalized) ?? null
}

function buildProducerInputArgs(inputStream, inputFormatHint, mediaUrl) {
    if (inputStream == null) {
        return [...LOCAL_MEDIA_INPUT_ARGS, '-i', mediaUrl]
    }

    const demuxer = resolveInputDemuxer(inputFormatHint)
    return [
        ...LOCAL_MEDIA_INPUT_ARGS,
        ...(demuxer ? ['-f', demuxer] : []),
        '-i',
        'pipe:0',
    ]
}

function estimateChunkBytes(session, startMs, endMs) {
    if (
        !session.chunkStrategy.estimatedInputBitrateBitsPerSecond ||
        endMs <= startMs
    ) {
        return null
    }

    return Math.round(
        ((endMs - startMs) / 1000) *
            (session.chunkStrategy.estimatedInputBitrateBitsPerSecond / 8),
    )
}

function queueReadyChunk(
    session,
    endMs,
    reason = 'unknown',
    targetBoundaryMs = null,
) {
    if (endMs <= session.currentChunkStartMs) {
        return
    }

    const estimatedBytes = estimateChunkBytes(
        session,
        session.currentChunkStartMs,
        endMs,
    )
    const chunk = {
        chunkIndex: session.nextChunkIndex,
        startMs: session.currentChunkStartMs,
        endMs,
        isFinalChunk:
            session.producerFinished &&
            endMs >= getSessionMediaDurationMs(session),
        createdAt: Date.now(),
        estimatedBytes,
    }

    session.nextChunkIndex += 1
    session.currentChunkStartMs = endMs
    session.silenceBoundariesMs = session.silenceBoundariesMs.filter(
        (boundaryMs) => boundaryMs > endMs,
    )
    session.chunkQueue.push(chunk)

    logStage(session.requestId, 'Queued session chunk', {
        chunkIndex: chunk.chunkIndex,
        startMs: chunk.startMs,
        endMs: chunk.endMs,
        durationMs: chunk.endMs - chunk.startMs,
        cutReason: reason,
        estimatedBytes,
        isFinalChunk: chunk.isFinalChunk,
        maxChunkDurationMs: session.chunkStrategy.maxChunkDurationMs,
        providerFetchTimeoutMs: session.chunkStrategy.providerFetchTimeoutMs,
        queueDepth: session.chunkQueue.length,
        targetBoundaryMs,
        targetChunkDurationMs: session.chunkStrategy.targetChunkDurationMs,
        availableUntilMs: session.availableUntilMs,
    })

    flushSessionWaiters(session)
    maybeMarkSessionFinished(session)
}

function maybeQueueChunks(session) {
    if (session.isClosed || session.error) {
        return
    }

    while (true) {
        const maxChunkEndMs =
            session.currentChunkStartMs +
            session.chunkStrategy.maxChunkDurationMs
        const minSilenceBoundaryMs =
            session.currentChunkStartMs +
            session.chunkStrategy.minSilenceSplitChunkMs
        const targetChunkDurationMs =
            session.chunkStrategy.targetChunkDurationMs
        const targetBoundaryMs =
            targetChunkDurationMs == null
                ? null
                : session.currentChunkStartMs + targetChunkDurationMs
        // Choose a detected pause near the target chunk duration, within the
        // minimum and maximum chunk boundaries.

        const searchWindowStartMs =
            targetBoundaryMs == null
                ? minSilenceBoundaryMs
                : Math.max(
                      minSilenceBoundaryMs,
                      targetBoundaryMs -
                          (session.chunkStrategy.silenceSearchWindowBeforeMs ??
                              0),
                  )
        const searchWindowEndMs =
            targetBoundaryMs == null
                ? maxChunkEndMs
                : Math.min(
                      maxChunkEndMs,
                      targetBoundaryMs +
                          (session.chunkStrategy.silenceSearchWindowAfterMs ??
                              0),
                  )
        const candidateSilenceBoundaries = session.silenceBoundariesMs.filter(
            (boundaryMs) =>
                boundaryMs >= searchWindowStartMs &&
                boundaryMs > session.currentChunkStartMs &&
                boundaryMs <= searchWindowEndMs &&
                boundaryMs <= session.availableUntilMs,
        )
        const silenceBoundaryMs =
            candidateSilenceBoundaries.length === 0
                ? null
                : targetBoundaryMs == null
                  ? candidateSilenceBoundaries[0]
                  : candidateSilenceBoundaries.reduce(
                        (bestBoundary, boundaryMs) =>
                            bestBoundary == null ||
                            Math.abs(boundaryMs - targetBoundaryMs) <
                                Math.abs(bestBoundary - targetBoundaryMs)
                                ? boundaryMs
                                : bestBoundary,
                        null,
                    )

        let selectedBoundaryMs = null
        let cutReason = 'unknown'
        if (silenceBoundaryMs != null) {
            selectedBoundaryMs = silenceBoundaryMs
            cutReason = 'silence'
        } else if (
            targetBoundaryMs != null &&
            session.availableUntilMs >= searchWindowEndMs &&
            session.availableUntilMs >= targetBoundaryMs
        ) {
            selectedBoundaryMs = targetBoundaryMs
            cutReason = 'hard-target'
        } else if (session.availableUntilMs >= maxChunkEndMs) {
            selectedBoundaryMs = maxChunkEndMs
            cutReason = 'max-duration'
        } else if (session.producerFinished) {
            const finalBoundaryMs = getSessionMediaDurationMs(session)
            if (finalBoundaryMs > session.currentChunkStartMs) {
                selectedBoundaryMs = finalBoundaryMs
                cutReason = 'final-tail'
            }
        }

        if (selectedBoundaryMs == null) {
            break
        }

        const isFinalBoundary =
            session.producerFinished &&
            selectedBoundaryMs >= getSessionMediaDurationMs(session)
        if (
            silenceBoundaryMs != null &&
            session.producerFinished &&
            getSessionMediaDurationMs(session) - silenceBoundaryMs <
                MIN_MERGEABLE_CHUNK_DURATION_MS
        ) {
            selectedBoundaryMs = getSessionMediaDurationMs(session)
        }

        if (
            !isFinalBoundary &&
            selectedBoundaryMs - session.currentChunkStartMs <
                MIN_MERGEABLE_CHUNK_DURATION_MS
        ) {
            break
        }

        queueReadyChunk(
            session,
            selectedBoundaryMs,
            cutReason,
            targetBoundaryMs ?? maxChunkEndMs,
        )
    }

    maybeMarkSessionFinished(session)
}

async function refreshSegmentEntries(session) {
    if (session.segmentListReadPromise) {
        return session.segmentListReadPromise
    }

    session.segmentListReadPromise = (async () => {
        try {
            await access(session.segmentListPath)
            const contents = await readFile(session.segmentListPath, 'utf8')
            const entries = usesFragmentedMp4Segments(session.profile)
                ? parseHlsSegmentList(contents)
                : contents
                      .split('\n')
                      .map((line) => line.trim())
                      .filter((line) => line.length > 0)
                      .map(parseSegmentListEntry)
                      .filter(Boolean)

            session.segmentEntries = entries
        } catch {
            // Keep the previous entries if reading the segment list fails.
        } finally {
            session.segmentListReadPromise = null
        }
    })()

    await session.segmentListReadPromise
}

function findChunkEndEntryIndex(session, chunk) {
    const matchingIndex = session.segmentEntries.findIndex(
        (entry, index) =>
            index >= session.nextSegmentCursor && entry.endMs >= chunk.endMs,
    )

    if (matchingIndex !== -1) {
        return matchingIndex + 1
    }

    if (
        session.producerFinished &&
        session.nextSegmentCursor < session.segmentEntries.length
    ) {
        return session.segmentEntries.length
    }

    return null
}

async function hydrateSessionDurationFromSegmentList(
    session,
    { waitForEntries = false } = {},
) {
    const startedAt = Date.now()
    while (true) {
        await refreshSegmentEntries(session)
        if (
            session.segmentEntries.length > 0 ||
            !waitForEntries ||
            Date.now() - startedAt >=
                SESSION_SEGMENT_LIST_FINALIZATION_TIMEOUT_MS
        ) {
            break
        }

        await delay(SESSION_SEGMENT_LIST_FINALIZATION_POLL_MS)
    }

    if (session.segmentEntries.length === 0) {
        if (waitForEntries) {
            logStage(
                session.requestId,
                'No session segment entries were available after producer finalization wait',
                {
                    sessionId: session.sessionId,
                    waitDurationMs: Date.now() - startedAt,
                    segmentListPath: session.segmentListPath,
                },
            )
        }
        return
    }

    const finalSegmentEndMs =
        session.segmentEntries[session.segmentEntries.length - 1].endMs
    if (!Number.isFinite(finalSegmentEndMs) || finalSegmentEndMs <= 0) {
        return
    }

    session.availableUntilMs = Math.max(
        session.availableUntilMs,
        finalSegmentEndMs,
    )
    session.mediaDurationMs = Math.max(
        session.mediaDurationMs ?? 0,
        finalSegmentEndMs,
    )
    if (waitForEntries) {
        logStage(session.requestId, 'Hydrated finished session duration', {
            sessionId: session.sessionId,
            finalSegmentEndMs,
            segmentCount: session.segmentEntries.length,
            waitDurationMs: Date.now() - startedAt,
        })
    }
}

function startSessionProducer(session, inputStream = null, options = {}) {
    const inputArgs = buildProducerInputArgs(
        inputStream,
        options.inputFormatHint ?? session.inputFormatHint,
        session.mediaUrl,
    )
    const producer = spawn(
        resolveFfmpegBin(),
        [
            '-hide_banner',
            '-nostdin',
            '-loglevel',
            'info',
            '-progress',
            'pipe:3',
            ...inputArgs,
            // Use the first audio stream for both segment output and silence
            // detection in this producer.
            '-map',
            '0:a:0',
            ...getSegmentOutputArgs(session),
            '-map',
            '0:a:0',
            '-af',
            `silencedetect=n=${SILENCE_THRESHOLD_DB}dB:d=${SILENCE_MIN_DURATION_SECONDS}`,
            '-f',
            'null',
            '-',
        ],
        {
            stdio: ['pipe', 'ignore', 'pipe', 'pipe'],
        },
    )

    session.producer = producer
    session.producerStartedAt = Date.now()
    session.lastProducerProgressAt = session.producerStartedAt
    session.producerWatchdogInterval = setInterval(() => {
        if (session.isClosed || session.producerFinished) {
            clearInterval(session.producerWatchdogInterval)
            session.producerWatchdogInterval = null
            return
        }

        const lastProgressAt =
            session.lastProducerProgressAt ?? session.producerStartedAt
        const stalledForMs = Date.now() - lastProgressAt
        if (stalledForMs < SESSION_PRODUCER_STALL_WARNING_MS) {
            return
        }

        logStage(
            session.requestId,
            session.availableUntilMs > 0
                ? 'Session producer progress appears stalled'
                : 'Session producer has not produced audio yet',
            {
                sessionId: session.sessionId,
                sourceType: inputStream == null ? 'url' : 'stream',
                availableUntilMs: session.availableUntilMs,
                stalledForMs,
                stderrSnippet:
                    session.producerStderrSnippet?.trim().length > 0
                        ? normalizeErrorBodySnippet(
                              session.producerStderrSnippet,
                          )
                        : null,
            },
        )
    }, SESSION_PRODUCER_STALL_WARNING_MS)

    logStage(session.requestId, 'Started session producer', {
        mediaUrl: inputStream == null ? session.mediaUrl : null,
        contentType: session.profile.contentType,
        mode: session.profile.mode,
        inputFormatHint: options.inputFormatHint ?? session.inputFormatHint,
        sourceType: inputStream == null ? 'url' : 'stream',
        sourceDescriptorType: session.sourceType,
        segmentDurationMs: SEGMENT_DURATION_MS,
        chunkStrategy: session.chunkStrategy,
    })

    producer.stdin.on('error', (error) => {
        handleSessionError(session, error)
    })

    if (inputStream == null) {
        producer.stdin.end()
    } else {
        session.sourceUploadPromise = consumeProducerInputStream(
            session,
            inputStream,
        )
        void session.sourceUploadPromise.catch((error) => {
            handleSessionError(session, error)
        })
    }

    attachLineHandler(producer.stderr, (line) => {
        appendSessionProducerStderrSnippet(session, line)
        const boundaryMs = parseSilenceBoundaryMs(line)
        if (boundaryMs != null) {
            addUniqueSilenceBoundary(session, boundaryMs)
            maybeQueueChunks(session)
        }
    })

    attachLineHandler(producer.stdio[3], (line) => {
        const separatorIndex = line.indexOf('=')
        if (separatorIndex === -1) {
            return
        }

        const key = line.slice(0, separatorIndex)
        const value = line.slice(separatorIndex + 1)

        if (key === 'out_time') {
            const progressMs = parseProgressTimeMs(value)
            if (progressMs != null && progressMs > session.availableUntilMs) {
                session.lastProducerProgressAt = Date.now()
                session.availableUntilMs = progressMs
                maybeLogFirstAudioBytes(session)
                maybeQueueChunks(session)
            }
            return
        }

        if (key === 'progress' && value === 'end') {
            session.availableUntilMs = Math.max(
                session.availableUntilMs,
                session.mediaDurationMs ?? 0,
            )
            maybeQueueChunks(session)
        }
    })

    producer.on('error', (error) => {
        handleSessionError(session, error)
    })

    producer.on('close', (code) => {
        void (async () => {
            session.producerFinished = true
            if (session.producerWatchdogInterval) {
                clearInterval(session.producerWatchdogInterval)
                session.producerWatchdogInterval = null
            }

            if (code !== 0 && !session.isClosed) {
                handleSessionError(
                    session,
                    new Error(
                        session.producerStderrSnippet?.trim().length > 0
                            ? `Session producer exited with code ${code}: ${normalizeErrorBodySnippet(session.producerStderrSnippet)}`
                            : `Session producer exited with code ${code}`,
                    ),
                )
                return
            }

            try {
                await hydrateSessionDurationFromSegmentList(session, {
                    waitForEntries: true,
                })
            } catch (error) {
                logStage(
                    session.requestId,
                    'Failed to hydrate session duration from segment list',
                    {
                        message:
                            error instanceof Error
                                ? error.message
                                : String(error),
                    },
                )
            }

            session.mediaDurationMs = Math.max(
                session.mediaDurationMs ?? 0,
                session.availableUntilMs,
            )
            logStage(session.requestId, 'Session producer finished', {
                durationMs: Date.now() - session.producerStartedAt,
                availableUntilMs: session.availableUntilMs,
                mediaDurationMs: session.mediaDurationMs,
            })
            maybeQueueChunks(session)
        })().catch((error) => {
            handleSessionError(session, error)
        })
    })
}

async function acquireRemoteSessionSource(session) {
    try {
        await downloadRemoteMediaToFile({
            mediaUrl: session.mediaUrl,
            outputPath: session.sourceCopyPath,
        })
        if (session.isClosed) {
            return
        }
        session.mediaUrl = session.sourceCopyPath
        startSessionProducer(session)
    } catch (error) {
        if (!session.isClosed) {
            handleSessionError(session, error)
        }
    }
}

async function createAudioSession({
    mediaUrl = null,
    requestId,
    forceTranscode = false,
    deferProducer = false,
    hlsDirectMode = false,
    mediaDurationMs = null,
    sourceType = 'unknown',
    inputFormatHint = null,
    chunkStrategy: rawChunkStrategy = null,
}) {
    return runLoggedStep({
        requestId,
        step: 'create-audio-session',
        details: {
            hasMediaUrl: mediaUrl != null,
            hlsDirectMode,
            forceTranscode,
            deferProducer,
            sourceType,
            inputFormatHint,
        },
        successDetails: (session) => ({
            sessionId: session.sessionId,
            mediaDurationMs: session.mediaDurationMs,
            deliveryMode: session.profile.mode,
            contentType: session.profile.contentType,
            chunkStrategy: session.chunkStrategy,
        }),
        operation: async () => {
            const profile = selectAudioProfile({ forceTranscode })
            const tempDir = await mkdtemp(
                join(tmpdir(), 'memex-media-transcription-session-'),
            )
            const segmentsDir = join(tempDir, 'segments')
            await mkdir(segmentsDir, { recursive: true })

            const sessionId = randomUUID()
            const session = {
                sessionId,
                requestId,
                mediaUrl,
                mediaDurationMs:
                    Number.isFinite(mediaDurationMs) && mediaDurationMs > 0
                        ? mediaDurationMs
                        : null,
                profile,
                sourceType,
                hlsDirectMode,
                inputFormatHint,
                chunkStrategy: normalizeChunkStrategy(rawChunkStrategy),
                tempDir,
                segmentsDir,
                sourceCopyPath: join(tempDir, 'source-media'),
                initSegmentPath: join(tempDir, FMP4_INIT_SEGMENT_FILE_NAME),
                segmentListPath: join(
                    tempDir,
                    usesFragmentedMp4Segments(profile)
                        ? 'segments.m3u8'
                        : 'segments.csv',
                ),
                segmentEntries: [],
                segmentListReadPromise: null,
                nextSegmentCursor: 0,
                producer: null,
                producerFinished: false,
                producerStartedAt: null,
                sourceUploadPromise: null,
                transcriptionInProgress: false,
                producerStderrSnippet: '',
                producerWatchdogInterval: null,
                lastProducerProgressAt: null,
                availableUntilMs: 0,
                didLogFirstAudioBytes: false,
                currentChunkStartMs: 0,
                nextChunkIndex: 0,
                silenceBoundariesMs: [],
                chunkQueue: [],
                waiters: [],
                error: null,
                isFinished: false,
                isClosed: false,
            }

            sessions.set(sessionId, session)
            if (!deferProducer && mediaUrl) {
                session.sourceUploadPromise =
                    acquireRemoteSessionSource(session)
            }

            return session
        },
    })
}

function getSession(sessionId) {
    return sessions.get(sessionId) ?? null
}

async function getNextSessionChunk(session) {
    const startedAt = Date.now()
    const clearWaitWarning = startWaitWarning({
        requestId: session.requestId,
        message: 'Still waiting for next session chunk',
        details: {
            sessionId: session.sessionId,
            queueDepth: session.chunkQueue.length,
            availableUntilMs: session.availableUntilMs,
            producerFinished: session.producerFinished,
        },
    })
    logStage(session.requestId, 'Waiting for next session chunk', {
        sessionId: session.sessionId,
        queueDepth: session.chunkQueue.length,
        isFinished: session.isFinished,
        isClosed: session.isClosed,
    })

    if (session.error) {
        clearWaitWarning()
        throw session.error
    }

    if (session.chunkQueue.length > 0) {
        const nextChunk = session.chunkQueue.shift()
        maybeMarkSessionFinished(session)
        clearWaitWarning()
        logStage(session.requestId, 'Resolved next session chunk immediately', {
            sessionId: session.sessionId,
            chunkIndex: nextChunk.chunkIndex,
            waitDurationMs: Date.now() - startedAt,
            queueDepth: session.chunkQueue.length,
        })
        return nextChunk
    }

    if (session.isFinished || session.isClosed) {
        clearWaitWarning()
        logStage(session.requestId, 'No next session chunk available', {
            sessionId: session.sessionId,
            waitDurationMs: Date.now() - startedAt,
            isFinished: session.isFinished,
            isClosed: session.isClosed,
        })
        return null
    }

    return new Promise((resolve, reject) => {
        session.waiters.push({
            resolve: (chunk) => {
                logStage(
                    session.requestId,
                    chunk
                        ? 'Resolved next session chunk after wait'
                        : 'Resolved next session chunk wait with no chunk',
                    {
                        sessionId: session.sessionId,
                        chunkIndex: chunk?.chunkIndex ?? null,
                        waitDurationMs: Date.now() - startedAt,
                        queueDepth: session.chunkQueue.length,
                    },
                )
                clearWaitWarning()
                resolve(chunk)
            },
            reject: (error) => {
                logStage(session.requestId, 'Next session chunk wait failed', {
                    sessionId: session.sessionId,
                    waitDurationMs: Date.now() - startedAt,
                    message:
                        error instanceof Error ? error.message : String(error),
                    errorDetails: serializeErrorDetails(error),
                })
                clearWaitWarning()
                reject(error)
            },
        })
    })
}

async function waitForChunkSegments(session, chunk) {
    const startedAt = Date.now()
    const clearWaitWarning = startWaitWarning({
        requestId: session.requestId,
        message: 'Still waiting for session chunk segments',
        details: {
            sessionId: session.sessionId,
            chunkIndex: chunk.chunkIndex,
            startMs: chunk.startMs,
            endMs: chunk.endMs,
            nextSegmentCursor: session.nextSegmentCursor,
        },
    })
    logStage(session.requestId, 'Waiting for session chunk segments', {
        sessionId: session.sessionId,
        chunkIndex: chunk.chunkIndex,
        startMs: chunk.startMs,
        endMs: chunk.endMs,
    })

    while (true) {
        if (session.error) {
            clearWaitWarning()
            throw session.error
        }

        if (session.isClosed) {
            clearWaitWarning()
            throw new Error('Audio session closed before chunk was ready')
        }

        await refreshSegmentEntries(session)

        const endEntryIndex = findChunkEndEntryIndex(session, chunk)
        if (endEntryIndex != null) {
            clearWaitWarning()
            logStage(session.requestId, 'Session chunk segments ready', {
                sessionId: session.sessionId,
                chunkIndex: chunk.chunkIndex,
                endEntryIndex,
                waitDurationMs: Date.now() - startedAt,
            })
            return endEntryIndex
        }

        if (session.producerFinished) {
            throw new Error(
                'Audio session finished before expected chunk segments were written',
            )
        }

        await delay(25)
    }
}

function formatFfmpegConcatFilePath(filePath) {
    return `file '${filePath.replaceAll("'", "'\\''")}'`
}

async function removeSessionChunkFiles(chunkDir, segmentPaths) {
    const removals = await Promise.allSettled([
        ...segmentPaths.map((segmentPath) => rm(segmentPath, { force: true })),
        rm(chunkDir, { recursive: true, force: true }),
    ])
    const failure = removals.find((removal) => removal.status === 'rejected')
    if (failure) {
        throw failure.reason
    }
}

async function buildTranscodedChunkBuffer(session, chunk, segmentEntries) {
    const chunkDir = join(session.tempDir, `chunk-${chunk.chunkIndex}`)
    await mkdir(chunkDir, { recursive: true })

    const concatListPath = join(chunkDir, 'segments.txt')
    const outputPath = join(chunkDir, `chunk-${chunk.chunkIndex}.mp3`)
    const segmentPaths = segmentEntries.map((segmentEntry) =>
        segmentEntry.fileName.startsWith('/')
            ? segmentEntry.fileName
            : join(session.segmentsDir, segmentEntry.fileName),
    )

    await writeFile(
        concatListPath,
        `${segmentPaths.map(formatFfmpegConcatFilePath).join('\n')}\n`,
        'utf8',
    )
    await runFfmpegCommandWithTimeout({
        args: [
            '-f',
            'concat',
            '-safe',
            '0',
            '-i',
            concatListPath,
            '-c',
            'copy',
            outputPath,
        ],
        cwd: session.tempDir,
        requestId: session.requestId,
        stage: 'session-chunk-remux',
        timeoutMs: 60_000,
    })

    const audioBuffer = await readFile(outputPath)
    await removeSessionChunkFiles(chunkDir, segmentPaths)

    return audioBuffer
}

async function buildFragmentedMp4ChunkBuffer(session, chunk, segmentEntries) {
    const chunkDir = join(session.tempDir, `chunk-${chunk.chunkIndex}`)
    await mkdir(chunkDir, { recursive: true })

    const rawFragmentPath = join(
        chunkDir,
        `chunk-${chunk.chunkIndex}.fragmented.m4a`,
    )
    const outputPath = join(chunkDir, `chunk-${chunk.chunkIndex}.m4a`)
    const segmentPaths = segmentEntries.map((segmentEntry) =>
        segmentEntry.fileName.startsWith('/')
            ? segmentEntry.fileName
            : join(session.segmentsDir, segmentEntry.fileName),
    )

    const buffers = [await readFile(session.initSegmentPath)]
    for (const segmentPath of segmentPaths) {
        buffers.push(await readFile(segmentPath))
    }
    await writeFile(rawFragmentPath, Buffer.concat(buffers))

    await runFfmpegCommandWithTimeout({
        args: [
            '-hide_banner',
            '-nostdin',
            '-loglevel',
            'error',
            '-y',
            '-i',
            rawFragmentPath,
            '-map',
            '0:a:0',
            '-c:a',
            'copy',
            '-movflags',
            '+faststart',
            '-avoid_negative_ts',
            'make_zero',
            outputPath,
        ],
        cwd: session.tempDir,
        requestId: session.requestId,
        stage: 'session-fmp4-chunk-remux',
        timeoutMs: 60_000,
    })

    const audioBuffer = await readFile(outputPath)
    await removeSessionChunkFiles(chunkDir, segmentPaths)

    return audioBuffer
}

async function buildChunkBuffer(session, chunk) {
    logStage(session.requestId, 'Building session chunk buffer', {
        sessionId: session.sessionId,
        chunkIndex: chunk.chunkIndex,
        startMs: chunk.startMs,
        endMs: chunk.endMs,
    })
    const endEntryIndex = await waitForChunkSegments(session, chunk)
    const segmentEntries = session.segmentEntries.slice(
        session.nextSegmentCursor,
        endEntryIndex,
    )
    if (segmentEntries.length === 0) {
        throw new Error('Audio session produced an empty chunk segment range')
    }

    let audioBuffer
    if (usesFragmentedMp4Segments(session.profile)) {
        audioBuffer = await buildFragmentedMp4ChunkBuffer(
            session,
            chunk,
            segmentEntries,
        )
    } else {
        audioBuffer = await buildTranscodedChunkBuffer(
            session,
            chunk,
            segmentEntries,
        )
    }
    session.nextSegmentCursor = endEntryIndex

    logStage(session.requestId, 'Session chunk buffer ready', {
        chunkIndex: chunk.chunkIndex,
        startMs: chunk.startMs,
        endMs: chunk.endMs,
        durationMs: chunk.endMs - chunk.startMs,
        audioBytes: audioBuffer.length,
        estimatedBytes: chunk.estimatedBytes ?? null,
        segmentCount: segmentEntries.length,
        queueDepth: session.chunkQueue.length,
    })

    return audioBuffer
}

async function closeSession(session, reason) {
    if (!session || session.isClosed) {
        return
    }

    logStage(session.requestId, 'Closing audio session', {
        sessionId: session.sessionId,
        reason,
    })
    session.isClosed = true
    session.isFinished = true
    sessions.delete(session.sessionId)

    if (session.producer && !session.producer.killed) {
        session.producer.kill('SIGKILL')
    }
    if (session.producerWatchdogInterval) {
        clearInterval(session.producerWatchdogInterval)
        session.producerWatchdogInterval = null
    }

    flushSessionWaiters(session)

    try {
        await rm(session.tempDir, { recursive: true, force: true })
    } catch {
        // Best-effort cleanup only.
    }

    logStage(session.requestId, 'Closed audio session', {
        sessionId: session.sessionId,
        reason,
    })
}

function inferSourceTypeFromMediaUrl(mediaUrl) {
    return isLikelyHlsUrl(mediaUrl) ? 'twitter_hls_audio' : 'mp4_stream'
}

async function transcribeMediaUrlWithDeepInfra({
    chunkStrategy = null,
    deepinfraApiKey,
    maxAttempts,
    maxConcurrency,
    mediaUrl,
    requestId,
}) {
    const sourceType = inferSourceTypeFromMediaUrl(mediaUrl)
    let session = null

    return runLoggedStep({
        requestId,
        step: 'deepinfra-direct-url-transcription',
        details: {
            maxAttempts,
            maxConcurrency,
            mediaUrlHost: new URL(mediaUrl).host,
            model: DEEPINFRA_SPEECH_MODEL,
            sourceType,
        },
        successDetails: (transcription) => ({
            hasText: Boolean(transcription.text?.trim()),
            segmentCount: transcription.segments?.length ?? 0,
        }),
        operation: async () => {
            try {
                session = await createAudioSession({
                    chunkStrategy,
                    forceTranscode: true,
                    mediaUrl,
                    requestId,
                    sourceType,
                })

                const transcription = await transcribeSessionWithDeepInfra({
                    deepinfraApiKey,
                    maxAttempts,
                    maxConcurrency,
                    requestId,
                    session,
                })

                await closeSession(session, 'completed')
                return transcription
            } catch (error) {
                await closeSession(session, 'failed')
                throw error
            }
        },
    })
}

async function shouldDownloadDirectMediaOnce({ mediaUrl, requestId }) {
    const protocol = new URL(mediaUrl).protocol
    if (
        isLikelyHlsUrl(mediaUrl) ||
        (protocol !== 'https:' && protocol !== 'http:')
    ) {
        return false
    }

    const controller = new AbortController()
    const timeoutHandle = setTimeout(() => {
        controller.abort(
            createTimeoutError(
                `Direct media HEAD timed out after ${DIRECT_MEDIA_HEAD_TIMEOUT_MS}ms`,
            ),
        )
    }, DIRECT_MEDIA_HEAD_TIMEOUT_MS)
    let result
    try {
        result = await fetchPublicRemoteUrl(mediaUrl, {
            method: 'HEAD',
            signal: controller.signal,
        })
    } catch (error) {
        throw createStageError('direct-media-head', error, {
            mediaUrlHost: new URL(mediaUrl).host,
        })
    } finally {
        clearTimeout(timeoutHandle)
    }

    const { response } = result
    const contentLength = Number.parseInt(
        response.headers.get('content-length') ?? '',
        10,
    )
    const downloadOnce =
        response.ok &&
        Number.isFinite(contentLength) &&
        contentLength > 0 &&
        contentLength <= DIRECT_MEDIA_DOWNLOAD_MAX_BYTES

    logStage(requestId, 'Resolved direct media download applicability', {
        contentLength: Number.isFinite(contentLength) ? contentLength : null,
        downloadOnce,
        maxBytes: DIRECT_MEDIA_DOWNLOAD_MAX_BYTES,
        mediaUrlHost: new URL(mediaUrl).host,
        status: response.status,
    })

    return downloadOnce
}

async function downloadDirectMediaToFile({ mediaUrl, outputPath, requestId }) {
    return runLoggedStep({
        requestId,
        step: 'direct-media-download',
        details: {
            maxBytes: DIRECT_MEDIA_DOWNLOAD_MAX_BYTES,
            mediaUrlHost: new URL(mediaUrl).host,
            timeoutMs: DIRECT_MEDIA_DOWNLOAD_TIMEOUT_MS,
        },
        successDetails: (downloadedBytes) => ({ downloadedBytes }),
        operation: async () => {
            const controller = new AbortController()
            const timeoutHandle = setTimeout(() => {
                controller.abort(
                    createTimeoutError(
                        `Direct media download timed out after ${DIRECT_MEDIA_DOWNLOAD_TIMEOUT_MS}ms`,
                    ),
                )
            }, DIRECT_MEDIA_DOWNLOAD_TIMEOUT_MS)
            let downloadedBytes = 0
            try {
                const { response } = await fetchPublicRemoteUrl(mediaUrl, {
                    signal: controller.signal,
                })
                if (!response.ok || !response.body) {
                    throw new Error(
                        `Direct media download failed (${response.status})`,
                    )
                }

                await pipeline(
                    Readable.fromWeb(response.body),
                    async function* (source) {
                        for await (const chunk of source) {
                            downloadedBytes += chunk.length
                            if (
                                downloadedBytes >
                                DIRECT_MEDIA_DOWNLOAD_MAX_BYTES
                            ) {
                                throw new Error(
                                    `Direct media download exceeded ${DIRECT_MEDIA_DOWNLOAD_MAX_BYTES} bytes`,
                                )
                            }
                            yield chunk
                        }
                    },
                    createWriteStream(outputPath),
                )
            } catch (error) {
                throw createStageError('direct-media-download', error, {
                    downloadedBytes,
                    mediaUrlHost: new URL(mediaUrl).host,
                })
            } finally {
                clearTimeout(timeoutHandle)
            }

            return downloadedBytes
        },
    })
}

async function transcribeLocalMediaFileWithGroq({
    chunkStrategy: rawChunkStrategy = null,
    groqApiKey,
    logger = null,
    maxAttempts,
    minConcurrency,
    onChunkPlan = null,
    onChunkTranscription = null,
    requestId,
    sourceType,
    writeSourceMedia,
}) {
    const chunkStrategy = normalizeChunkStrategy(rawChunkStrategy)
    const chunkMaxAttempts =
        chunkStrategy.maxTranscriptionAttempts ?? maxAttempts
    const chunkFetchTimeoutMs =
        chunkStrategy.providerFetchTimeoutMs ??
        GROQ_TRANSCRIPTION_FETCH_TIMEOUT_MS
    const groqSections = createHedgedGroqSections(
        ({
            audioBuffer,
            chunkIndex,
            contentType,
            fileName,
            includeWordTimestamps,
            onBackpressure,
            onRetry,
            preserveSourceEncoding,
        }) =>
            transcribeChunkBufferWithGroqRetry({
                audioBuffer,
                chunkIndex,
                contentType,
                fileName,
                groqApiKey,
                includeWordTimestamps,
                maxAttempts: chunkMaxAttempts,
                onBackpressure,
                onRetry,
                preserveSourceEncoding,
                requestId,
                timeoutMs: chunkFetchTimeoutMs,
            }),
    )

    return runLoggedStep({
        requestId,
        step: 'groq-local-media-transcription',
        details: {
            chunkStrategy,
            maxAttempts,
            minConcurrency,
            sourceType,
        },
        successDetails: (transcription) => ({
            hasText: Boolean(transcription.text?.trim()),
            segmentCount: transcription.segments?.length ?? 0,
        }),
        operation: () =>
            transcribeLocalMediaWithGroq({
                createStageError,
                localMediaInputArgs: LOCAL_MEDIA_INPUT_ARGS,
                logStage,
                logSummary: (summary) =>
                    emitTranscriptionSummary(logger, {
                        ...summary,
                        ...groqSections.getStats(),
                    }),
                normalizeMissingAudioStreamError,
                offsetSegments,
                onChunkPlan,
                onChunkTranscription,
                remuxMaxConcurrency: HLS_CHUNK_REMUX_MAX_CONCURRENCY,
                requestId,
                runFfmpegCommandWithTimeout,
                silenceMinDurationSeconds: SILENCE_MIN_DURATION_SECONDS,
                silenceThresholdDb: SILENCE_THRESHOLD_DB,
                sourceType,
                transcribeSectionAudio: groqSections.transcribe,
                // Every ready section goes to Groq at once; the pool narrows
                // only after Groq answers 429 or 503.
                uploadMaxConcurrency: Number.POSITIVE_INFINITY,
                uploadMinConcurrency: minConcurrency,
                writeSourceMedia,
            }),
    })
}

async function transcribeMediaUrlWithGroq({
    chunkStrategy = null,
    fixtureChunkResponsesByIndex = null,
    forceTranscode = false,
    groqApiKey,
    logger = null,
    maxAttempts,
    maxConcurrency,
    mediaMimeType = null,
    mediaUrl,
    minConcurrency,
    onChunkPlan = null,
    onChunkTranscription = null,
    requestId,
}) {
    const hlsDirectMode =
        ENABLE_HLS_DIRECT_SEGMENT_PIPELINE && isLikelyHlsUrl(mediaUrl)
    const shouldForceTranscode = forceTranscode && !hlsDirectMode
    const sourceType = inferSourceTypeFromMediaUrl(mediaUrl)
    let session = null

    return runLoggedStep({
        requestId,
        step: 'groq-direct-url-transcription',
        details: {
            forceTranscode: shouldForceTranscode,
            hlsDirectMode,
            maxAttempts,
            maxConcurrency,
            mediaMimeType,
            mediaUrlHost: new URL(mediaUrl).host,
            minConcurrency,
            sourceType,
        },
        successDetails: (transcription) => ({
            hasText: Boolean(transcription.text?.trim()),
            segmentCount: transcription.segments?.length ?? 0,
        }),
        operation: async () => {
            if (
                !hlsDirectMode &&
                (await shouldDownloadDirectMediaOnce({ mediaUrl, requestId }))
            ) {
                return transcribeLocalMediaFileWithGroq({
                    chunkStrategy,
                    groqApiKey,
                    logger,
                    maxAttempts,
                    maxConcurrency,
                    minConcurrency,
                    onChunkPlan,
                    onChunkTranscription,
                    requestId,
                    sourceType,
                    writeSourceMedia: async (tempDir) => {
                        const mediaPath = join(tempDir, 'source-media')
                        await downloadDirectMediaToFile({
                            mediaUrl,
                            outputPath: mediaPath,
                            requestId,
                        })
                        return mediaPath
                    },
                })
            }

            try {
                session = await createAudioSession({
                    chunkStrategy,
                    forceTranscode: shouldForceTranscode,
                    mediaUrl,
                    requestId,
                    deferProducer: hlsDirectMode,
                    hlsDirectMode,
                    sourceType,
                })

                const transcription = hlsDirectMode
                    ? await transcribeHlsSessionWithGroq({
                          fixtureChunkResponsesByIndex,
                          groqApiKey,
                          logger,
                          maxConcurrency,
                          minConcurrency,
                          maxAttempts,
                          onChunkPlan,
                          onChunkTranscription,
                          requestId,
                          session,
                      })
                    : await transcribeSessionWithGroq({
                          groqApiKey,
                          maxConcurrency,
                          minConcurrency,
                          maxAttempts,
                          onChunkPlan,
                          onChunkTranscription,
                          requestId,
                          session,
                      })

                await closeSession(session, 'completed')
                return transcription
            } catch (error) {
                await closeSession(session, 'failed')
                throw error
            }
        },
    })
}

async function transcribeUploadedMediaBytesWithGroq({
    bytes,
    chunkStrategy = null,
    groqApiKey,
    inputFormatHint = null,
    maxAttempts,
    maxConcurrency,
    minConcurrency,
    mimeType,
    requestId,
}) {
    let session = null

    return runLoggedStep({
        requestId,
        step: 'groq-uploaded-bytes-transcription',
        details: {
            byteLength: bytes.byteLength,
            inputFormatHint,
            maxAttempts,
            maxConcurrency,
            mimeType,
            minConcurrency,
        },
        successDetails: (transcription) => ({
            hasText: Boolean(transcription.text?.trim()),
            segmentCount: transcription.segments?.length ?? 0,
        }),
        operation: async () => {
            try {
                session = await createAudioSession({
                    chunkStrategy,
                    requestId,
                    deferProducer: true,
                    forceTranscode: true,
                    sourceType: 'uploaded_media_bytes',
                    inputFormatHint,
                })

                startSessionProducer(session, Readable.from(bytes), {
                    inputFormatHint,
                })

                const transcription = await transcribeSessionWithGroq({
                    groqApiKey,
                    maxConcurrency,
                    minConcurrency,
                    maxAttempts,
                    requestId,
                    session,
                })

                await session.sourceUploadPromise
                await closeSession(session, 'completed')
                return transcription
            } catch (error) {
                await closeSession(session, 'failed')
                throw error
            }
        },
    })
}

export async function transcribeMediaUrlDirect({
    chunkStrategy = null,
    deepinfraApiKey = null,
    fixtureChunkResponsesByIndex = null,
    forceTranscode = false,
    groqApiKey,
    logger = null,
    maxAttempts = GROQ_DEFAULT_MAX_ATTEMPTS,
    maxConcurrency = GROQ_DEFAULT_MAX_CONCURRENCY,
    mediaMimeType = null,
    mediaUrl,
    minConcurrency = GROQ_DEFAULT_MIN_CONCURRENCY,
    onChunkPlan = null,
    onChunkTranscription = null,
    requestId,
}) {
    const sourceType = inferSourceTypeFromMediaUrl(mediaUrl)

    return runLoggedStep({
        requestId,
        step: 'direct-url-transcription',
        details: {
            deepinfraPrimary: Boolean(
                deepinfraApiKey?.trim() && !fixtureChunkResponsesByIndex,
            ),
            groqFallback: Boolean(groqApiKey?.trim()),
            forceTranscode,
            maxAttempts,
            maxConcurrency,
            mediaMimeType,
            mediaUrlHost: new URL(mediaUrl).host,
            minConcurrency,
            sourceType,
        },
        successDetails: (transcription) => ({
            hasText: Boolean(transcription.text?.trim()),
            segmentCount: transcription.segments?.length ?? 0,
        }),
        operation: async () => {
            if (
                ENABLE_DEEPINFRA_PRIMARY_TRANSCRIPTION &&
                deepinfraApiKey?.trim() &&
                !fixtureChunkResponsesByIndex
            ) {
                try {
                    const deepinfraTranscription =
                        await transcribeMediaUrlWithDeepInfra({
                            chunkStrategy,
                            deepinfraApiKey,
                            maxAttempts,
                            maxConcurrency,
                            mediaUrl,
                            requestId,
                        })

                    if (
                        groqApiKey?.trim() &&
                        isSuspiciousLowCoverageTranscription(
                            deepinfraTranscription,
                        )
                    ) {
                        logStage(
                            requestId,
                            'DeepInfra primary transcription had suspiciously low coverage; falling back to Groq',
                            {
                                coverageSeconds:
                                    getTranscriptionSegmentCoverageSeconds(
                                        deepinfraTranscription,
                                    ),
                                mediaDurationSeconds:
                                    getTranscriptionMediaDurationSeconds(
                                        deepinfraTranscription,
                                    ),
                                segmentCount:
                                    deepinfraTranscription.segments?.length ??
                                    0,
                                textLength:
                                    deepinfraTranscription.text?.length ?? 0,
                            },
                        )
                    } else {
                        return deepinfraTranscription
                    }
                } catch (error) {
                    logStage(
                        requestId,
                        'DeepInfra primary transcription failed; falling back to Groq',
                        {
                            errorDetails: serializeErrorDetails(error),
                            mediaUrlHost: new URL(mediaUrl).host,
                            hasGroqFallback: Boolean(groqApiKey?.trim()),
                        },
                    )

                    if (!groqApiKey?.trim()) {
                        throw error
                    }
                }
            }

            if (!groqApiKey?.trim()) {
                throw new Error('Missing GROQ_API_KEY configuration')
            }

            return transcribeMediaUrlWithGroq({
                chunkStrategy,
                fixtureChunkResponsesByIndex,
                forceTranscode,
                groqApiKey,
                logger,
                maxAttempts,
                maxConcurrency,
                mediaMimeType,
                mediaUrl,
                minConcurrency,
                onChunkPlan,
                onChunkTranscription,
                requestId,
            })
        },
    })
}

export async function ensureFfmpegAvailable(requestId = 'startup') {
    await runLoggedStep({
        requestId,
        step: 'ffmpeg-availability-check',
        operation: async () => {
            await new Promise((resolve, reject) => {
                const ffmpegBin = resolveFfmpegBin()
                const probe = spawn(ffmpegBin, ['-version'], {
                    stdio: ['ignore', 'pipe', 'pipe'],
                })

                let stdout = ''
                let stderr = ''
                probe.stdout.on('data', (chunk) => {
                    stdout += String(chunk)
                })
                probe.stderr.on('data', (chunk) => {
                    stderr += String(chunk)
                })
                probe.on('error', (error) => {
                    reject(
                        createStageError('ffmpeg-availability-check', error, {
                            ffmpegBin,
                        }),
                    )
                })
                probe.on('close', (code, signal) => {
                    if (code !== 0) {
                        reject(
                            new Error(
                                `ffmpeg -version exited with code ${code}, signal ${signal}: ${normalizeErrorBodySnippet(stderr || stdout)}`,
                            ),
                        )
                        return
                    }
                    resolve(undefined)
                })
            })
        },
    })
}

export function createServer(options = {}) {
    return http.createServer(createTranscriptionRequestHandler(options))
}

export function createTranscriptionRequestHandler(options = {}) {
    const directTranscriptionHandler =
        options.transcribeMediaUrlDirect ?? transcribeMediaUrlDirect
    const logger = options.logger ?? null
    const xaiFileSttHandler =
        options.transcribeMp4UrlAudioFileWithXai ??
        transcribeMp4UrlAudioFileWithXai
    const xaiChunkedFileSttHandler =
        options.transcribeMp4UrlChunkedAudioFileWithXai ??
        transcribeMp4UrlChunkedAudioFileWithXai
    const resolveFixture =
        options.resolveMediaTranscriptionFixture ??
        resolveMediaTranscriptionFixture
    const probeFixtureAudio =
        options.probeMediaTranscriptionFixtureAudio ??
        probeMediaTranscriptionFixtureAudio
    const loadFixtureChunkResponses =
        options.loadMediaTranscriptionFixtureChunkResponses ??
        loadMediaTranscriptionFixtureChunkResponses
    const imageConversionHandler =
        options.convertImageBufferToWebp ?? convertImageBufferToWebp
    const remoteImageConversionUploadHandler =
        options.convertRemoteImageToWebpAndUpload ??
        convertRemoteImageToWebpAndUpload

    return async (
        request,
        response,
        requestUrl,
        requestId = request.headers['x-request-id'] || randomUUID(),
    ) => {
        try {
            const method = request.method ?? 'GET'
            const url =
                requestUrl ??
                new URL(request.url ?? '/', `http://${request.headers.host}`)

            if (method === 'OPTIONS') {
                response.writeHead(204, corsHeadersForRequest(request))
                response.end()
                return
            }

            if (method === 'GET' && url.pathname === '/ping') {
                sendJson(response, 200, { ok: true })
                return
            }

            if (method === 'POST' && url.pathname === '/__diag-ffmpeg') {
                attachContainerRequestLifecycleLogging({
                    method,
                    request,
                    requestId,
                    response,
                    route: '/__diag-ffmpeg',
                })

                const expectedToken = resolveMediaTranscriptionAuthToken()
                if (!expectedToken) {
                    sendJson(
                        response,
                        500,
                        {
                            error: 'Missing MEDIA_TRANSCRIPTION_SERVICE_TOKEN configuration',
                            requestId,
                        },
                        {
                            'x-request-id': requestId,
                        },
                    )
                    return
                }

                if (!isAuthorizedBearer(request, expectedToken)) {
                    sendJson(
                        response,
                        401,
                        {
                            error: 'Unauthorized',
                            requestId,
                        },
                        {
                            'x-request-id': requestId,
                        },
                    )
                    return
                }

                const runtime = getRuntimeDiagnostics()
                const probeBins = Array.from(
                    new Set([runtime.ffmpegBin, 'ffmpeg'].filter(Boolean)),
                )
                const probes = []
                for (const bin of probeBins) {
                    probes.push(await probeFfmpegVersion(bin))
                }

                sendJson(
                    response,
                    200,
                    {
                        requestId,
                        runtime,
                        probes,
                    },
                    {
                        'x-request-id': requestId,
                    },
                )
                return
            }

            if (
                method === 'POST' &&
                url.pathname === '/convert-remote-image-to-webp'
            ) {
                attachContainerRequestLifecycleLogging({
                    method,
                    request,
                    requestId,
                    response,
                    route: '/convert-remote-image-to-webp',
                })
                logStage(
                    requestId,
                    'Received remote image conversion API request',
                    {
                        method,
                        route: '/convert-remote-image-to-webp',
                    },
                )

                const expectedToken = resolveMediaTranscriptionAuthToken()
                if (!expectedToken) {
                    sendJson(
                        response,
                        500,
                        {
                            error: 'Missing MEDIA_TRANSCRIPTION_SERVICE_TOKEN configuration',
                            requestId,
                        },
                        {
                            'x-request-id': requestId,
                        },
                    )
                    return
                }

                if (!isAuthorizedBearer(request, expectedToken)) {
                    sendJson(
                        response,
                        401,
                        {
                            error: 'Unauthorized',
                            requestId,
                        },
                        {
                            'x-request-id': requestId,
                        },
                    )
                    return
                }

                try {
                    const payload = normalizeRemoteImageConversionPayload(
                        await readJsonBody(request),
                    )
                    const result = await remoteImageConversionUploadHandler({
                        ...payload,
                        requestId,
                    })

                    sendJson(
                        response,
                        200,
                        {
                            ...result,
                            requestId,
                        },
                        {
                            'cache-control': 'no-store',
                            'x-request-id': requestId,
                        },
                    )
                } catch (error) {
                    const statusCode =
                        Number.isInteger(error?.statusCode) &&
                        error.statusCode >= 400 &&
                        error.statusCode <= 599
                            ? error.statusCode
                            : 422
                    sendJson(
                        response,
                        statusCode,
                        {
                            error:
                                error instanceof Error
                                    ? error.message
                                    : 'Remote image conversion failed',
                            requestId,
                        },
                        {
                            'x-request-id': requestId,
                        },
                    )
                }
                return
            }

            if (
                method === 'POST' &&
                url.pathname === '/convert-image-to-webp'
            ) {
                attachContainerRequestLifecycleLogging({
                    method,
                    request,
                    requestId,
                    response,
                    route: '/convert-image-to-webp',
                })
                logStage(requestId, 'Received image conversion API request', {
                    method,
                    route: '/convert-image-to-webp',
                })

                const expectedToken = resolveMediaTranscriptionAuthToken()
                if (!expectedToken) {
                    sendJson(
                        response,
                        500,
                        {
                            error: 'Missing MEDIA_TRANSCRIPTION_SERVICE_TOKEN configuration',
                            requestId,
                        },
                        {
                            'x-request-id': requestId,
                        },
                    )
                    return
                }

                if (!isAuthorizedBearer(request, expectedToken)) {
                    sendJson(
                        response,
                        401,
                        {
                            error: 'Unauthorized',
                            requestId,
                        },
                        {
                            'x-request-id': requestId,
                        },
                    )
                    return
                }

                try {
                    const inputBuffer = await readRequestBuffer(request, {
                        maxBytes: IMAGE_CONVERSION_MAX_INPUT_BYTES,
                    })
                    const quality = parseIntegerInRange(
                        url.searchParams.get('quality') ??
                            extractIncomingHeader(request, 'x-webp-quality'),
                        IMAGE_CONVERSION_DEFAULT_QUALITY,
                        1,
                        100,
                    )
                    const maxWidth = parseOptionalPositiveInteger(
                        url.searchParams.get('maxWidth') ??
                            extractIncomingHeader(request, 'x-webp-max-width'),
                    )
                    const maxHeight = parseOptionalPositiveInteger(
                        url.searchParams.get('maxHeight') ??
                            extractIncomingHeader(request, 'x-webp-max-height'),
                    )

                    const converted = await imageConversionHandler({
                        inputBuffer,
                        maxHeight,
                        maxWidth,
                        quality,
                        requestId,
                    })
                    const compressionRatio =
                        converted.inputBytes > 0
                            ? converted.outputBytes / converted.inputBytes
                            : 0

                    response.writeHead(200, {
                        'content-type': 'image/webp',
                        'content-length': String(converted.buffer.length),
                        'cache-control': 'no-store',
                        'x-request-id': requestId,
                        'x-image-input-bytes': String(converted.inputBytes),
                        'x-image-output-bytes': String(converted.outputBytes),
                        'x-image-compression-ratio':
                            compressionRatio.toFixed(4),
                        'x-image-conversion-duration-ms': String(
                            converted.durationMs,
                        ),
                        'x-webp-quality': String(converted.quality),
                    })
                    response.end(converted.buffer)
                } catch (error) {
                    const statusCode =
                        Number.isInteger(error?.statusCode) &&
                        error.statusCode >= 400 &&
                        error.statusCode <= 599
                            ? error.statusCode
                            : 422
                    sendJson(
                        response,
                        statusCode,
                        {
                            error:
                                error instanceof Error
                                    ? error.message
                                    : 'Image conversion failed',
                            requestId,
                        },
                        {
                            'x-request-id': requestId,
                        },
                    )
                }
                return
            }

            if (method === 'POST' && url.pathname === '/transcribe') {
                attachContainerRequestLifecycleLogging({
                    method,
                    request,
                    requestId,
                    response,
                    route: '/transcribe',
                })
                logStage(
                    requestId,
                    'Received public transcription API request',
                    {
                        method,
                        route: '/transcribe',
                    },
                )

                const expectedToken = resolveMediaTranscriptionAuthToken()
                if (!expectedToken) {
                    sendJson(
                        response,
                        500,
                        {
                            error: 'Missing MEDIA_TRANSCRIPTION_SERVICE_TOKEN configuration',
                            requestId,
                        },
                        {
                            'x-request-id': requestId,
                        },
                    )
                    return
                }

                if (!isAuthorizedBearer(request, expectedToken)) {
                    sendJson(
                        response,
                        401,
                        {
                            error: 'Unauthorized',
                            requestId,
                        },
                        {
                            'x-request-id': requestId,
                        },
                    )
                    return
                }

                const payload = await readJsonBody(request)
                const testMode = parsePublicTranscriptionTestMode(
                    payload?.testMode,
                )
                const mediaUrl =
                    typeof payload?.url === 'string' ? payload.url.trim() : ''
                const mediaUrls = mediaUrl ? [mediaUrl] : []
                const mediaBytes = getMediaBytesPayload(payload)
                if (
                    mediaUrls.length === 0 &&
                    !mediaBytes &&
                    !(testMode?.enabled && testMode.fixtureId)
                ) {
                    sendJson(
                        response,
                        400,
                        {
                            error: 'Missing url or mediaBase64',
                            requestId,
                        },
                        {
                            'x-request-id': requestId,
                        },
                    )
                    return
                }

                const maxConcurrency = parsePositiveIntegerHeader(
                    request.headers['x-groq-max-concurrency'],
                    GROQ_DEFAULT_MAX_CONCURRENCY,
                )
                const minConcurrency = Math.min(
                    maxConcurrency,
                    parsePositiveIntegerHeader(
                        request.headers['x-groq-min-concurrency'],
                        GROQ_DEFAULT_MIN_CONCURRENCY,
                    ),
                )
                const maxAttempts = parsePositiveIntegerHeader(
                    request.headers['x-groq-max-attempts'],
                    GROQ_DEFAULT_MAX_ATTEMPTS,
                )

                if (testMode?.enabled) {
                    if (!isMediaTranscriptionTestModeEnabled()) {
                        sendJson(
                            response,
                            403,
                            {
                                error: 'Media transcription test mode is disabled',
                                requestId,
                            },
                            {
                                'x-request-id': requestId,
                            },
                        )
                        return
                    }

                    const fixture = await resolveFixture({
                        fixtureId: testMode.fixtureId,
                        mediaUrl,
                    })

                    if (!fixture) {
                        sendJson(
                            response,
                            404,
                            {
                                error: 'No matching transcription fixture found',
                                requestId,
                            },
                            {
                                'x-request-id': requestId,
                            },
                        )
                        return
                    }

                    if (fixture.mode === 'recorded_response') {
                        const transcription =
                            await loadMediaTranscriptionFixtureResponse(fixture)
                        sendJson(
                            response,
                            fixture.responseStatus,
                            transcription,
                            {
                                'x-request-id': requestId,
                                'x-transcription-test-fixture-id': fixture.id,
                            },
                        )
                        return
                    }

                    if (!fixture.playlistPath) {
                        sendJson(
                            response,
                            500,
                            {
                                error: `Fixture ${fixture.id} is missing playlistPath`,
                                requestId,
                            },
                            {
                                'x-request-id': requestId,
                            },
                        )
                        return
                    }

                    const fixturePlaylistUrl = pathToFileURL(
                        resolveFixturePath(fixture.playlistPath),
                    ).toString()

                    if (testMode.validateAudioProbe) {
                        const probeResult = await probeFixtureAudio({
                            fixture,
                            requestId,
                        })
                        logStage(requestId, 'Fixture audio probe completed', {
                            fixtureId: fixture.id,
                            fixtureMode: fixture.mode,
                            ...probeResult,
                        })
                    } else {
                        logStage(requestId, 'Fixture audio probe skipped', {
                            fixtureId: fixture.id,
                            fixtureMode: fixture.mode,
                        })
                    }

                    const fixtureChunkResponses =
                        await loadFixtureChunkResponses(fixture)
                    const transcription = await directTranscriptionHandler({
                        chunkStrategy: {
                            forceChunking: true,
                            strategy: 'fixture-chunk-replay',
                        },
                        fixtureChunkResponsesByIndex:
                            fixtureChunkResponses.byChunkIndex,
                        groqApiKey:
                            process.env.GROQ_API_KEY?.trim() || 'fixture-mode',
                        maxAttempts,
                        maxConcurrency,
                        mediaUrl: fixturePlaylistUrl,
                        minConcurrency,
                        requestId,
                    })

                    sendJson(response, fixture.responseStatus, transcription, {
                        'x-request-id': requestId,
                        'x-transcription-test-fixture-id': fixture.id,
                    })
                    return
                }

                const includeSpeakerId =
                    payload?.speakerId === true ||
                    payload?.includeSpeakerId === true
                const elevenLabsApiKey =
                    (typeof payload?.elevenLabsApiKey === 'string'
                        ? payload.elevenLabsApiKey.trim()
                        : '') ||
                    process.env.ELEVENLABS_API_KEY?.trim() ||
                    ''
                const providerSelection = resolvePublicTranscriptionProvider(
                    payload,
                    includeSpeakerId,
                )
                if (providerSelection.error) {
                    sendJson(
                        response,
                        400,
                        {
                            error: providerSelection.error,
                            requestId,
                        },
                        {
                            'x-request-id': requestId,
                        },
                    )
                    return
                }
                const transcriptionProvider = providerSelection.provider
                const progressReporter = mediaBytes
                    ? null
                    : createTranscriptionProgressReporter({
                          progress: payload?.progress,
                          requestId,
                      })
                if (progressReporter) {
                    response.once('close', progressReporter.close)
                }
                const progressHooks = progressReporter?.hooks ?? {}
                if (
                    !mediaBytes &&
                    includeSpeakerId &&
                    (transcriptionProvider === 'xai' ||
                        transcriptionProvider === 'elevenlabs')
                ) {
                    const transcription =
                        await transcribeMediaUrlsWithSpeakerReconciliation({
                            audioBitrate:
                                typeof payload?.audioBitrate === 'string' &&
                                payload.audioBitrate.trim().length > 0
                                    ? payload.audioBitrate.trim()
                                    : '64k',
                            chunkConcurrency: Math.round(
                                parsePositiveNumber(
                                    payload?.chunkConcurrency,
                                    XAI_FILE_STT_DEFAULT_CHUNK_CONCURRENCY,
                                ),
                            ),
                            chunkDurationSeconds: parsePositiveNumber(
                                payload?.chunkDurationSeconds,
                                XAI_FILE_STT_DEFAULT_CHUNK_DURATION_SECONDS,
                            ),
                            language:
                                typeof payload?.language === 'string'
                                    ? payload.language.trim()
                                    : null,
                            elevenLabsApiKey,
                            mediaUrls,
                            ...progressHooks,
                            provider: transcriptionProvider,
                            reconciliationThreshold: parsePositiveNumber(
                                payload?.reconciliationThreshold,
                                XAI_FILE_STT_DEFAULT_RECONCILIATION_THRESHOLD,
                            ),
                            requestId,
                            sampleSeconds: parsePositiveNumber(
                                payload?.sampleSeconds,
                                XAI_FILE_STT_DEFAULT_SAMPLE_SECONDS,
                            ),
                        })
                    sendJson(response, 200, transcription, {
                        'x-request-id': requestId,
                    })
                    return
                }
                if (mediaBytes) {
                    if (transcriptionProvider === 'xai') {
                        sendJson(
                            response,
                            400,
                            {
                                error: 'xAI transcription is not supported for uploaded media bytes on the local container endpoint',
                                requestId,
                            },
                            {
                                'x-request-id': requestId,
                            },
                        )
                        return
                    }

                    if (transcriptionProvider === 'elevenlabs') {
                        if (!elevenLabsApiKey) {
                            sendJson(
                                response,
                                500,
                                {
                                    error: 'Missing ELEVENLABS_API_KEY configuration',
                                    requestId,
                                },
                                {
                                    'x-request-id': requestId,
                                },
                            )
                            return
                        }

                        try {
                            const transcription =
                                await transcribeWithElevenLabs({
                                    diarize: includeSpeakerId,
                                    elevenLabsApiKey,
                                    file: new File(
                                        [mediaBytes.bytes],
                                        mediaBytes.fileName ||
                                            'audio-recording',
                                        {
                                            type:
                                                mediaBytes.mimeType ||
                                                'application/octet-stream',
                                        },
                                    ),
                                    language:
                                        typeof payload?.language === 'string'
                                            ? payload.language.trim()
                                            : null,
                                    requestId,
                                })

                            sendJson(response, 200, transcription, {
                                'x-request-id': requestId,
                            })
                        } catch (error) {
                            if (error instanceof ElevenLabsUpstreamError) {
                                sendElevenLabsUpstreamErrorResponse(
                                    response,
                                    requestId,
                                    error,
                                )
                                return
                            }

                            throw error
                        }
                        return
                    }

                    if (includeSpeakerId) {
                        sendJson(
                            response,
                            400,
                            {
                                error: 'Groq transcription does not support speaker identification',
                                requestId,
                            },
                            {
                                'x-request-id': requestId,
                            },
                        )
                        return
                    }

                    const groqApiKey = process.env.GROQ_API_KEY?.trim() ?? ''
                    if (!groqApiKey) {
                        sendJson(
                            response,
                            500,
                            {
                                error: 'Missing GROQ_API_KEY configuration',
                                requestId,
                            },
                            {
                                'x-request-id': requestId,
                            },
                        )
                        return
                    }

                    try {
                        const transcription =
                            await transcribeUploadedMediaBytesWithGroq({
                                bytes: mediaBytes.bytes,
                                chunkStrategy: getRequestChunkStrategy(payload),
                                groqApiKey,
                                inputFormatHint:
                                    inferUploadedMediaInputFormatHint(
                                        mediaBytes,
                                    ),
                                maxAttempts,
                                maxConcurrency,
                                minConcurrency,
                                mimeType: mediaBytes.mimeType,
                                requestId,
                            })

                        sendJson(response, 200, transcription, {
                            'x-request-id': requestId,
                        })
                    } catch (error) {
                        if (error instanceof GroqUpstreamError) {
                            sendJson(
                                response,
                                error.status,
                                safeJsonParse(error.body) ?? {
                                    error: error.body,
                                },
                                {
                                    'x-request-id': requestId,
                                    ...(error.requestId
                                        ? {
                                              'x-upstream-request-id':
                                                  error.requestId,
                                          }
                                        : {}),
                                    ...(error.region
                                        ? { 'x-upstream-region': error.region }
                                        : {}),
                                    ...(error.cfRay
                                        ? { 'x-upstream-cf-ray': error.cfRay }
                                        : {}),
                                },
                            )
                            return
                        }

                        if (isZeroTranscribableChunksError(error)) {
                            logStage(
                                requestId,
                                'Uploaded media bytes transcription downgraded to empty transcript',
                                {
                                    errorDetails: serializeErrorDetails(error),
                                },
                            )
                            sendJson(
                                response,
                                200,
                                buildEmptyTranscriptionResponse({
                                    mediaDurationMs: null,
                                }),
                                {
                                    'x-request-id': requestId,
                                },
                            )
                            return
                        }

                        throw error
                    }
                    return
                }

                if (transcriptionProvider === 'xai') {
                    const xaiApiKey = process.env.XAI_API_KEY?.trim() ?? ''
                    if (!xaiApiKey) {
                        sendJson(
                            response,
                            500,
                            {
                                error: 'Missing XAI_API_KEY configuration',
                                requestId,
                            },
                            {
                                'x-request-id': requestId,
                            },
                        )
                        return
                    }

                    const audioBitrate =
                        typeof payload?.audioBitrate === 'string' &&
                        payload.audioBitrate.trim().length > 0
                            ? payload.audioBitrate.trim()
                            : '64k'
                    const chunkedResult = await xaiChunkedFileSttHandler({
                        audioBitrate,
                        chunkConcurrency: Math.round(
                            parsePositiveNumber(
                                payload?.chunkConcurrency,
                                XAI_FILE_STT_DEFAULT_CHUNK_CONCURRENCY,
                            ),
                        ),
                        chunkDurationSeconds: parsePositiveNumber(
                            payload?.chunkDurationSeconds,
                            undefined,
                        ),
                        diarize: includeSpeakerId,
                        language:
                            typeof payload?.language === 'string'
                                ? payload.language.trim()
                                : null,
                        mediaUrl,
                        minSpeakerRatio: parsePositiveNumber(
                            payload?.minSpeakerRatio,
                            XAI_FILE_STT_DEFAULT_MIN_SPEAKER_RATIO,
                        ),
                        minSpeakerSeconds: parsePositiveNumber(
                            payload?.minSpeakerSeconds,
                            XAI_FILE_STT_DEFAULT_MIN_SPEAKER_SECONDS,
                        ),
                        ...progressHooks,
                        reconciliationThreshold: parsePositiveNumber(
                            payload?.reconciliationThreshold,
                            XAI_FILE_STT_DEFAULT_RECONCILIATION_THRESHOLD,
                        ),
                        requestId,
                        sampleSeconds: parsePositiveNumber(
                            payload?.sampleSeconds,
                            XAI_FILE_STT_DEFAULT_SAMPLE_SECONDS,
                        ),
                        xaiApiKey,
                    })
                    if (chunkedResult.sourceMedia?.successfulChunkCount === 0) {
                        sendJson(
                            response,
                            502,
                            {
                                error: 'xAI transcription produced no successful chunks',
                                requestId,
                            },
                            {
                                'x-request-id': requestId,
                            },
                        )
                        return
                    }

                    const transcription =
                        normalizeChunkedXaiResultToTranscriptionResponse(
                            chunkedResult,
                        )

                    sendJson(response, 200, transcription, {
                        'x-request-id': requestId,
                    })
                    return
                }

                if (transcriptionProvider === 'elevenlabs') {
                    if (!elevenLabsApiKey) {
                        sendJson(
                            response,
                            500,
                            {
                                error: 'Missing ELEVENLABS_API_KEY configuration',
                                requestId,
                            },
                            {
                                'x-request-id': requestId,
                            },
                        )
                        return
                    }

                    try {
                        // ElevenLabs transcribes the whole file in one
                        // request, so it reports a single chunk.
                        progressHooks.onChunkPlan?.({ chunkCount: 1 })
                        const elevenLabsTranscription =
                            await transcribeWithElevenLabs({
                                diarize: includeSpeakerId,
                                elevenLabsApiKey,
                                language:
                                    typeof payload?.language === 'string'
                                        ? payload.language.trim()
                                        : null,
                                mediaUrl,
                                requestId,
                            })
                        progressHooks.onChunkTranscription?.({
                            chunkIndex: 0,
                            endMs:
                                Number(
                                    elevenLabsTranscription?.transcription_info
                                        ?.duration,
                                ) * 1000,
                            segments: elevenLabsTranscription?.segments,
                            startMs: 0,
                        })

                        sendJson(response, 200, elevenLabsTranscription, {
                            'x-request-id': requestId,
                        })
                    } catch (error) {
                        if (error instanceof ElevenLabsUpstreamError) {
                            sendElevenLabsUpstreamErrorResponse(
                                response,
                                requestId,
                                error,
                            )
                            return
                        }

                        throw error
                    }
                    return
                }

                if (includeSpeakerId) {
                    sendJson(
                        response,
                        400,
                        {
                            error: 'Groq transcription does not support speaker identification',
                            requestId,
                        },
                        {
                            'x-request-id': requestId,
                        },
                    )
                    return
                }

                const deepinfraApiKey = ENABLE_DEEPINFRA_PRIMARY_TRANSCRIPTION
                    ? (process.env.DEEPINFRA_API_KEY?.trim() ?? '')
                    : ''
                const groqApiKey = process.env.GROQ_API_KEY?.trim() ?? ''
                if (!groqApiKey) {
                    sendJson(
                        response,
                        500,
                        {
                            error: 'Missing GROQ_API_KEY configuration',
                            requestId,
                        },
                        {
                            'x-request-id': requestId,
                        },
                    )
                    return
                }

                try {
                    const transcription = await directTranscriptionHandler({
                        chunkStrategy: getRequestChunkStrategy(payload),
                        deepinfraApiKey,
                        forceTranscode: shouldForceTranscodeDirectMedia({
                            mediaMimeType: payload?.mediaMimeType,
                            mediaUrl,
                        }),
                        groqApiKey,
                        logger,
                        maxAttempts,
                        maxConcurrency,
                        mediaMimeType:
                            typeof payload?.mediaMimeType === 'string'
                                ? payload.mediaMimeType.trim()
                                : null,
                        mediaUrl,
                        minConcurrency,
                        ...progressHooks,
                        requestId,
                    })

                    sendJson(response, 200, transcription, {
                        'x-request-id': requestId,
                    })
                } catch (error) {
                    if (error instanceof GroqUpstreamError) {
                        sendJson(
                            response,
                            error.status,
                            safeJsonParse(error.body) ?? { error: error.body },
                            {
                                'x-request-id': requestId,
                                ...(error.requestId
                                    ? {
                                          'x-upstream-request-id':
                                              error.requestId,
                                      }
                                    : {}),
                                ...(error.region
                                    ? { 'x-upstream-region': error.region }
                                    : {}),
                                ...(error.cfRay
                                    ? { 'x-upstream-cf-ray': error.cfRay }
                                    : {}),
                            },
                        )
                        return
                    }

                    if (error instanceof DeepInfraUpstreamError) {
                        sendJson(
                            response,
                            error.status,
                            safeJsonParse(error.body) ?? { error: error.body },
                            {
                                'x-request-id': requestId,
                                ...(error.requestId
                                    ? {
                                          'x-upstream-request-id':
                                              error.requestId,
                                      }
                                    : {}),
                            },
                        )
                        return
                    }

                    const errorMessage =
                        error instanceof Error ? error.message : String(error)
                    if (isMissingAudioStreamError(error)) {
                        sendJson(
                            response,
                            422,
                            {
                                error: 'Missing audio stream',
                                code: 'MISSING_AUDIO_STREAM',
                                requestId,
                            },
                            {
                                'x-request-id': requestId,
                            },
                        )
                        return
                    }

                    if (isZeroTranscribableChunksError(error)) {
                        logStage(
                            requestId,
                            'Transcription downgraded to empty transcript',
                            {
                                errorDetails: serializeErrorDetails(error),
                            },
                        )
                        sendJson(
                            response,
                            200,
                            buildEmptyTranscriptionResponse({
                                mediaDurationMs: null,
                            }),
                            {
                                'x-request-id': requestId,
                            },
                        )
                        return
                    }

                    throw error
                }
                return
            }

            if (method === 'POST' && url.pathname === '/__diag-xai-file-stt') {
                attachContainerRequestLifecycleLogging({
                    method,
                    request,
                    requestId,
                    response,
                    route: '/__diag-xai-file-stt',
                })
                logStage(
                    requestId,
                    'Received xAI file STT diagnostic request',
                    {
                        method,
                        route: '/__diag-xai-file-stt',
                    },
                )

                const expectedToken = resolveMediaTranscriptionAuthToken()
                if (!expectedToken) {
                    sendJson(
                        response,
                        500,
                        {
                            error: 'Missing MEDIA_TRANSCRIPTION_SERVICE_TOKEN configuration',
                            requestId,
                        },
                        {
                            'x-request-id': requestId,
                        },
                    )
                    return
                }

                if (!isAuthorizedBearer(request, expectedToken)) {
                    sendJson(
                        response,
                        401,
                        {
                            error: 'Unauthorized',
                            requestId,
                        },
                        {
                            'x-request-id': requestId,
                        },
                    )
                    return
                }

                const payload = await readJsonBody(request)
                const mediaUrl =
                    typeof payload?.url === 'string' ? payload.url.trim() : ''
                if (!mediaUrl) {
                    sendJson(
                        response,
                        400,
                        {
                            error: 'Missing url',
                            requestId,
                        },
                        {
                            'x-request-id': requestId,
                        },
                    )
                    return
                }

                const xaiApiKey = process.env.XAI_API_KEY?.trim() ?? ''
                if (!xaiApiKey) {
                    sendJson(
                        response,
                        500,
                        {
                            error: 'Missing XAI_API_KEY configuration',
                            requestId,
                        },
                        {
                            'x-request-id': requestId,
                        },
                    )
                    return
                }

                const audioBitrate =
                    typeof payload?.audioBitrate === 'string' &&
                    payload.audioBitrate.trim().length > 0
                        ? payload.audioBitrate.trim()
                        : '64k'
                const diagnosticResult = await xaiFileSttHandler({
                    audioBitrate,
                    diarize: payload?.diarize !== false,
                    language:
                        typeof payload?.language === 'string'
                            ? payload.language.trim()
                            : null,
                    mediaUrl,
                    requestId,
                    xaiApiKey,
                })

                sendJson(
                    response,
                    diagnosticResult.xai?.status ?? 200,
                    {
                        requestId,
                        ...diagnosticResult,
                    },
                    {
                        'x-request-id': requestId,
                        ...(diagnosticResult.xai?.upstreamRequestId
                            ? {
                                  'x-upstream-request-id':
                                      diagnosticResult.xai.upstreamRequestId,
                              }
                            : {}),
                    },
                )
                return
            }

            if (
                method === 'POST' &&
                url.pathname === '/__diag-xai-chunked-file-stt'
            ) {
                attachContainerRequestLifecycleLogging({
                    method,
                    request,
                    requestId,
                    response,
                    route: '/__diag-xai-chunked-file-stt',
                })
                logStage(
                    requestId,
                    'Received chunked xAI file STT diagnostic request',
                    {
                        method,
                        route: '/__diag-xai-chunked-file-stt',
                    },
                )

                const expectedToken = resolveMediaTranscriptionAuthToken()
                if (!expectedToken) {
                    sendJson(
                        response,
                        500,
                        {
                            error: 'Missing MEDIA_TRANSCRIPTION_SERVICE_TOKEN configuration',
                            requestId,
                        },
                        {
                            'x-request-id': requestId,
                        },
                    )
                    return
                }

                if (!isAuthorizedBearer(request, expectedToken)) {
                    sendJson(
                        response,
                        401,
                        {
                            error: 'Unauthorized',
                            requestId,
                        },
                        {
                            'x-request-id': requestId,
                        },
                    )
                    return
                }

                const payload = await readJsonBody(request)
                const mediaUrl =
                    typeof payload?.url === 'string' ? payload.url.trim() : ''
                if (!mediaUrl) {
                    sendJson(
                        response,
                        400,
                        {
                            error: 'Missing url',
                            requestId,
                        },
                        {
                            'x-request-id': requestId,
                        },
                    )
                    return
                }

                const xaiApiKey = process.env.XAI_API_KEY?.trim() ?? ''
                if (!xaiApiKey) {
                    sendJson(
                        response,
                        500,
                        {
                            error: 'Missing XAI_API_KEY configuration',
                            requestId,
                        },
                        {
                            'x-request-id': requestId,
                        },
                    )
                    return
                }

                const audioBitrate =
                    typeof payload?.audioBitrate === 'string' &&
                    payload.audioBitrate.trim().length > 0
                        ? payload.audioBitrate.trim()
                        : '64k'
                const diagnosticResult = await xaiChunkedFileSttHandler({
                    audioBitrate,
                    chunkConcurrency: Math.round(
                        parsePositiveNumber(
                            payload?.chunkConcurrency,
                            XAI_FILE_STT_DEFAULT_CHUNK_CONCURRENCY,
                        ),
                    ),
                    chunkDurationSeconds: parsePositiveNumber(
                        payload?.chunkDurationSeconds,
                        undefined,
                    ),
                    language:
                        typeof payload?.language === 'string'
                            ? payload.language.trim()
                            : null,
                    mediaUrl,
                    minSpeakerRatio: parsePositiveNumber(
                        payload?.minSpeakerRatio,
                        XAI_FILE_STT_DEFAULT_MIN_SPEAKER_RATIO,
                    ),
                    minSpeakerSeconds: parsePositiveNumber(
                        payload?.minSpeakerSeconds,
                        XAI_FILE_STT_DEFAULT_MIN_SPEAKER_SECONDS,
                    ),
                    reconciliationThreshold: parsePositiveNumber(
                        payload?.reconciliationThreshold,
                        XAI_FILE_STT_DEFAULT_RECONCILIATION_THRESHOLD,
                    ),
                    requestId,
                    sampleSeconds: parsePositiveNumber(
                        payload?.sampleSeconds,
                        XAI_FILE_STT_DEFAULT_SAMPLE_SECONDS,
                    ),
                    xaiApiKey,
                })

                sendJson(
                    response,
                    200,
                    {
                        requestId,
                        ...diagnosticResult,
                    },
                    {
                        'x-request-id': requestId,
                    },
                )
                return
            }

            if (method === 'POST' && url.pathname === '/__diag-groq-probe') {
                if (rejectUnauthorizedSessionRequest(request, response)) {
                    return
                }
                const groqApiKey =
                    typeof request.headers['x-groq-api-key'] === 'string'
                        ? request.headers['x-groq-api-key'].trim()
                        : ''
                if (!groqApiKey) {
                    sendJson(response, 500, {
                        error: 'Missing x-groq-api-key header',
                        requestId,
                    })
                    return
                }

                const modelsResponse = await fetch(
                    'https://api.groq.com/openai/v1/models',
                    {
                        headers: {
                            Authorization: `Bearer ${groqApiKey}`,
                            Accept: 'application/json',
                            'User-Agent':
                                'memex-media-transcription-container/1.0',
                        },
                    },
                )
                const bodySnippet = (await modelsResponse.text())
                    .replace(/\s+/g, ' ')
                    .trim()
                    .slice(0, 500)

                sendJson(response, 200, {
                    requestId,
                    models: {
                        status: modelsResponse.status,
                        finalUrl: modelsResponse.url,
                        requestId: modelsResponse.headers.get('x-request-id'),
                        region: modelsResponse.headers.get('x-groq-region'),
                        cfRay: modelsResponse.headers.get('cf-ray'),
                        server: modelsResponse.headers.get('server'),
                        via: modelsResponse.headers.get('via'),
                        bodySnippet,
                    },
                })
                return
            }

            if (method === 'POST' && url.pathname === '/start-session') {
                if (rejectUnauthorizedSessionRequest(request, response)) {
                    return
                }
                attachContainerRequestLifecycleLogging({
                    method,
                    request,
                    requestId,
                    response,
                    route: '/start-session',
                })
                logStage(requestId, 'Received container route request', {
                    route: '/start-session',
                    method,
                })
                const payload = await readJsonBody(request)
                const mediaUrl =
                    typeof payload?.url === 'string'
                        ? payload.url.trim()
                        : typeof payload?.videoUrl === 'string'
                          ? payload.videoUrl.trim()
                          : null
                const streamSource = payload?.streamSource === true
                const sourceType =
                    typeof payload?.sourceType === 'string'
                        ? payload.sourceType
                        : 'unknown'
                const hlsDirectMode =
                    ENABLE_HLS_DIRECT_SEGMENT_PIPELINE &&
                    !streamSource &&
                    isLikelyHlsUrl(mediaUrl)

                if (!streamSource && !mediaUrl) {
                    sendJson(response, 400, { error: 'Missing url' })
                    return
                }

                try {
                    const session = await createAudioSession({
                        mediaUrl,
                        requestId,
                        forceTranscode: payload?.forceTranscode === true,
                        deferProducer: streamSource || hlsDirectMode,
                        hlsDirectMode,
                        mediaDurationMs: payload?.mediaDurationMs,
                        sourceType,
                        inputFormatHint:
                            typeof payload?.inputFormatHint === 'string'
                                ? payload.inputFormatHint
                                : null,
                        chunkStrategy: payload?.chunkStrategy,
                    })

                    sendJson(response, 200, {
                        sessionId: session.sessionId,
                        mediaDurationMs: session.mediaDurationMs ?? 0,
                        contentType: session.profile.contentType,
                    })
                } catch (error) {
                    const errorMessage =
                        error instanceof Error
                            ? error.message
                            : 'Unknown audio session start failure'
                    logStage(requestId, 'Audio session start failed', {
                        errorMessage,
                        errorDetails: serializeErrorDetails(error),
                    })

                    if (isMissingAudioStreamError(error)) {
                        sendJson(response, 422, {
                            error: 'Missing audio stream',
                            code: 'MISSING_AUDIO_STREAM',
                            requestId,
                        })
                        return
                    }

                    throw error
                }
                return
            }

            if (method === 'POST' && url.pathname === '/next-chunk') {
                if (rejectUnauthorizedSessionRequest(request, response)) {
                    return
                }
                const payload = await readJsonBody(request)
                const sessionId =
                    typeof payload?.sessionId === 'string'
                        ? payload.sessionId.trim()
                        : ''
                const session = getSession(sessionId)

                if (!session) {
                    sendJson(response, 404, { error: 'Unknown session' })
                    return
                }

                if (session.transcriptionInProgress) {
                    sendJson(response, 409, {
                        error: 'Session transcription already in progress',
                        requestId,
                    })
                    return
                }

                session.transcriptionInProgress = true
                try {
                    const chunk = await getNextSessionChunk(session)
                    if (!chunk) {
                        response.writeHead(204, {
                            'x-request-id': requestId,
                            'x-session-id': sessionId,
                        })
                        response.end()
                        return
                    }

                    const preparationStartedAt = Date.now()
                    const audioBuffer = await buildChunkBuffer(session, chunk)
                    const preparationDurationMs =
                        Date.now() - preparationStartedAt
                    response.writeHead(200, {
                        'content-type': session.profile.contentType,
                        'content-length': String(audioBuffer.length),
                        'x-request-id': requestId,
                        'x-session-id': sessionId,
                        'x-chunk-index': String(chunk.chunkIndex),
                        'x-chunk-start-ms': String(chunk.startMs),
                        'x-chunk-end-ms': String(chunk.endMs),
                        'x-chunk-is-final': String(chunk.isFinalChunk),
                        'x-media-duration-ms': String(
                            getSessionMediaDurationMs(session),
                        ),
                        'x-audio-bytes': String(audioBuffer.length),
                        'x-preparation-duration-ms': String(
                            preparationDurationMs,
                        ),
                    })
                    response.end(audioBuffer)
                } catch (error) {
                    const errorMessage =
                        error instanceof Error
                            ? error.message
                            : 'Unknown audio chunk failure'
                    logStage(requestId, 'Audio next-chunk failed', {
                        sessionId,
                        errorMessage,
                        errorDetails: serializeErrorDetails(error),
                    })

                    if (isMissingAudioStreamError(error)) {
                        sendJson(response, 422, {
                            error: 'Missing audio stream',
                            code: 'MISSING_AUDIO_STREAM',
                            requestId,
                        })
                        return
                    }

                    throw error
                } finally {
                    session.transcriptionInProgress = false
                }
                return
            }

            if (
                method === 'POST' &&
                url.pathname === '/upload-session-source'
            ) {
                if (rejectUnauthorizedSessionRequest(request, response)) {
                    return
                }
                attachContainerRequestLifecycleLogging({
                    method,
                    request,
                    requestId,
                    response,
                    route: '/upload-session-source',
                })
                logStage(requestId, 'Received container route request', {
                    route: '/upload-session-source',
                    method,
                })
                const sessionId =
                    typeof request.headers['x-session-id'] === 'string'
                        ? request.headers['x-session-id'].trim()
                        : ''
                const session = getSession(sessionId)

                if (!session) {
                    sendJson(response, 404, { error: 'Unknown session' })
                    return
                }

                if (session.producer || session.sourceUploadPromise) {
                    sendJson(response, 409, {
                        error: 'Session source upload already started',
                        requestId,
                    })
                    return
                }

                try {
                    const inputFormatHint =
                        typeof request.headers['x-source-format-hint'] ===
                        'string'
                            ? request.headers['x-source-format-hint'].trim()
                            : null
                    if (shouldProduceFromUploadedSourceFile(inputFormatHint)) {
                        session.sourceUploadPromise =
                            copyUploadedSourceToSession(session, request)
                        await session.sourceUploadPromise
                        session.mediaUrl = session.sourceCopyPath
                        startSessionProducer(session)
                    } else {
                        startSessionProducer(session, request, {
                            inputFormatHint,
                        })
                        await session.sourceUploadPromise
                    }

                    response.writeHead(200, {
                        'content-type': 'application/json; charset=utf-8',
                        'x-request-id': requestId,
                        'x-session-id': sessionId,
                    })
                    response.end(
                        JSON.stringify({
                            ok: true,
                            sessionId,
                        }),
                    )
                } catch (error) {
                    const errorMessage =
                        error instanceof Error
                            ? error.message
                            : 'Unknown audio source upload failure'
                    logStage(requestId, 'Audio source upload failed', {
                        sessionId,
                        errorMessage,
                        errorDetails: serializeErrorDetails(error),
                    })
                    if (isMissingAudioStreamError(error)) {
                        sendJson(response, 422, {
                            error: 'Missing audio stream',
                            code: 'MISSING_AUDIO_STREAM',
                            requestId,
                        })
                        return
                    }
                    throw error
                }
                return
            }

            if (method === 'POST' && url.pathname === '/transcribe-session') {
                if (rejectUnauthorizedSessionRequest(request, response)) {
                    return
                }
                attachContainerRequestLifecycleLogging({
                    method,
                    request,
                    requestId,
                    response,
                    route: '/transcribe-session',
                })
                logStage(requestId, 'Received container route request', {
                    route: '/transcribe-session',
                    method,
                })
                const payload = await readJsonBody(request)
                const sessionId =
                    typeof payload?.sessionId === 'string'
                        ? payload.sessionId.trim()
                        : ''
                const session = getSession(sessionId)

                if (!session) {
                    sendJson(response, 404, { error: 'Unknown session' })
                    return
                }

                const groqApiKey =
                    typeof request.headers['x-groq-api-key'] === 'string'
                        ? request.headers['x-groq-api-key'].trim()
                        : ''
                if (!groqApiKey) {
                    sendJson(response, 500, {
                        error: 'Missing x-groq-api-key header',
                        requestId,
                    })
                    return
                }

                const maxConcurrency = parsePositiveIntegerHeader(
                    request.headers['x-groq-max-concurrency'],
                    GROQ_DEFAULT_MAX_CONCURRENCY,
                )
                const minConcurrency = Math.min(
                    maxConcurrency,
                    parsePositiveIntegerHeader(
                        request.headers['x-groq-min-concurrency'],
                        GROQ_DEFAULT_MIN_CONCURRENCY,
                    ),
                )
                const maxAttempts = parsePositiveIntegerHeader(
                    request.headers['x-groq-max-attempts'],
                    GROQ_DEFAULT_MAX_ATTEMPTS,
                )
                const includeWaveform = payload?.includeWaveform === true

                if (session.transcriptionInProgress) {
                    sendJson(response, 409, {
                        error: 'Session transcription already in progress',
                        requestId,
                    })
                    return
                }

                logStage(requestId, 'Starting session Groq transcription', {
                    sessionId,
                    hlsDirectMode: session.hlsDirectMode === true,
                    includeWaveform,
                    maxConcurrency,
                    minConcurrency,
                    maxAttempts,
                })

                let waveform = null
                session.transcriptionInProgress = true
                try {
                    const transcriptionStartedAt = Date.now()
                    if (includeWaveform) {
                        try {
                            if (session.sourceUploadPromise) {
                                await session.sourceUploadPromise
                            }
                            waveform = await generateWaveformFromSource({
                                requestId,
                                session,
                            })
                        } catch (error) {
                            logStage(
                                requestId,
                                'Session waveform generation failed',
                                {
                                    sessionId,
                                    errorDetails: serializeErrorDetails(error),
                                    message:
                                        error instanceof Error
                                            ? error.message
                                            : String(error),
                                },
                            )
                        }
                    }
                    const transcription =
                        session.hlsDirectMode === true
                            ? await transcribeHlsSessionWithGroq({
                                  groqApiKey,
                                  maxConcurrency,
                                  minConcurrency,
                                  maxAttempts,
                                  requestId,
                                  session,
                              })
                            : await transcribeSessionWithGroq({
                                  groqApiKey,
                                  maxConcurrency,
                                  minConcurrency,
                                  maxAttempts,
                                  requestId,
                                  session,
                              })

                    if (waveform) {
                        transcription.waveform = waveform
                    }

                    logStage(
                        requestId,
                        'Completed session Groq transcription',
                        {
                            sessionId,
                            hlsDirectMode: session.hlsDirectMode === true,
                            hasWaveform: Boolean(waveform),
                            totalDurationMs:
                                Date.now() - transcriptionStartedAt,
                        },
                    )

                    response.writeHead(200, {
                        'content-type': 'application/json; charset=utf-8',
                        'x-request-id': requestId,
                        'x-session-id': sessionId,
                    })
                    response.end(JSON.stringify(transcription))
                } catch (error) {
                    if (error instanceof GroqUpstreamError) {
                        logStage(
                            requestId,
                            'Groq upstream failure during session transcription',
                            {
                                sessionId,
                                hlsDirectMode: session.hlsDirectMode === true,
                                errorDetails: serializeErrorDetails(error),
                            },
                        )
                        response.writeHead(error.status, {
                            'content-type': 'application/json; charset=utf-8',
                            'x-request-id': requestId,
                            ...(error.requestId
                                ? { 'x-groq-request-id': error.requestId }
                                : {}),
                            ...(error.region
                                ? { 'x-groq-region': error.region }
                                : {}),
                            ...(error.cfRay
                                ? { 'x-groq-cf-ray': error.cfRay }
                                : {}),
                        })
                        response.end(error.body)
                        return
                    }

                    if (isMissingAudioStreamError(error)) {
                        logStage(
                            requestId,
                            'Session transcription downgraded to missing audio stream',
                            {
                                sessionId,
                                hlsDirectMode: session.hlsDirectMode === true,
                                errorDetails: serializeErrorDetails(error),
                            },
                        )
                        sendJson(response, 422, {
                            error: 'Missing audio stream',
                            code: 'MISSING_AUDIO_STREAM',
                            requestId,
                        })
                        return
                    }

                    if (isZeroTranscribableChunksError(error)) {
                        logStage(
                            requestId,
                            'Session transcription downgraded to empty transcript',
                            {
                                sessionId,
                                hlsDirectMode: session.hlsDirectMode === true,
                                errorDetails: serializeErrorDetails(error),
                            },
                        )
                        sendJson(
                            response,
                            200,
                            buildEmptyTranscriptionResponse({
                                mediaDurationMs:
                                    getSessionMediaDurationMs(session),
                                waveform,
                            }),
                            {
                                'x-request-id': requestId,
                                'x-session-id': sessionId,
                            },
                        )
                        return
                    }

                    logStage(
                        requestId,
                        'Session transcription failed before response',
                        {
                            sessionId,
                            hlsDirectMode: session.hlsDirectMode === true,
                            errorDetails: serializeErrorDetails(error),
                        },
                    )
                    throw error
                } finally {
                    session.transcriptionInProgress = false
                }
                return
            }

            if (method === 'POST' && url.pathname === '/close-session') {
                if (rejectUnauthorizedSessionRequest(request, response)) {
                    return
                }
                attachContainerRequestLifecycleLogging({
                    method,
                    request,
                    requestId,
                    response,
                    route: '/close-session',
                })
                logStage(requestId, 'Received container route request', {
                    route: '/close-session',
                    method,
                })
                const payload = await readJsonBody(request)
                const sessionId =
                    typeof payload?.sessionId === 'string'
                        ? payload.sessionId.trim()
                        : ''
                const session = getSession(sessionId)

                if (session) {
                    await closeSession(
                        session,
                        typeof payload?.reason === 'string'
                            ? payload.reason
                            : 'closed',
                    )
                }

                sendJson(response, 200, {
                    ok: true,
                    sessionId,
                    requestId,
                })
                return
            }

            sendJson(response, 404, { error: 'Not found' })
        } catch (error) {
            void options.reportRequestError?.({
                error,
                requestId: String(requestId),
            })
            sendJson(response, 500, {
                error: 'Media transcription request failed',
                requestId,
            })
        }
    }
}

export async function startServer(port = PORT, options = {}) {
    await ensureFfmpegAvailable()
    const server = createServer(options)
    await new Promise((resolve, reject) => {
        const handleError = (error) => {
            server.off('listening', handleListening)
            reject(error)
        }
        const handleListening = () => {
            server.off('error', handleError)
            resolve(undefined)
        }

        server.once('error', handleError)
        server.listen(port, handleListening)
    })
    return server
}

export const __testables = {
    buildHlsChunkPlans,
    buildGlobalSpeakerMapping,
    buildRankReconciliationTests,
    classifyHlsSourceUrl,
    loadMediaTranscriptionFixtureManifest,
    loadMediaTranscriptionFixtureChunkResponses,
    loadMediaTranscriptionFixtureResponse,
    parsePublicTranscriptionTestMode,
    probeMediaTranscriptionFixtureAudio,
    rankChunkSpeakers,
    resolveMediaTranscriptionFixture,
    chooseTargetChunkDurationMs,
    isMissingAudioStreamError,
    isTransientHttpStatus,
    isRetryableOperationError,
    isGroqNetworkConnectionLostError,
    mergeSmallTailHlsChunk,
    normalizeMissingAudioStreamError,
    normalizeChunkStrategy,
    getRequestChunkStrategy,
    parseHlsSegmentList,
    resolveHlsMediaPlaylist,
    runWithRetry,
    selectAudioProfile,
    shouldAttemptSinglePassHlsTranscription,
    shouldRunHlsSilenceAnalysis,
    splitHlsUrlForXaiChunks,
    summarizeXaiSpeechToTextResponse,
    summarizeSyntheticDiarization,
    convertImageBufferToWebp,
    convertRemoteImageToWebpAndUpload,
    fetchRemoteImageBuffer,
    normalizeRemoteImageConversionPayload,
    uploadWebpToSignedUploadUrl,
    transcribeMediaUrlDirect,
    transcribeMp4UrlChunkedAudioFileWithXai,
    transcribeMp4UrlAudioFileWithXai,
    transcribeAudioFileWithXaiRetry,
    transcribeChunkBufferWithGroqRetry,
}

if (
    process.argv[1] &&
    import.meta.url === new URL(`file://${process.argv[1]}`).href
) {
    await startServer(PORT, {
        reportRequestError({ error, requestId }) {
            console.error('Media transcription request failed', {
                requestId,
                error,
            })
        },
    })
}
