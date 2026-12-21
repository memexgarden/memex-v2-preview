#!/usr/bin/env node

import { access, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, extname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ffmpegStatic from 'ffmpeg-static'
import { transcribeMediaUrlDirect } from '../server.mjs'
import { mapWithConcurrency } from '../map-with-concurrency.mjs'

const TARGET_AUDIO_BITRATE_BITS_PER_SECOND = 64 * 1024
const SOURCE_FETCH_MAX_ATTEMPTS = 5
const RETRYABLE_SOURCE_FETCH_STATUSES = new Set([
    408, 425, 429, 500, 502, 503, 504,
])
const DEFAULT_SYNTHETIC_SEGMENT_DURATION_MS = 3_000
const DEFAULT_BOUNDARY_SILENCE_RADIUS_MS = 10_000

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const FIXTURE_ROOT_DIR = resolve(SCRIPT_DIR, '..', 'test-fixtures')
const FIXTURE_MANIFEST_PATH = resolve(FIXTURE_ROOT_DIR, 'manifest.json')

if (
    (!process.env.FFMPEG_BIN || process.env.FFMPEG_BIN.trim().length === 0) &&
    typeof ffmpegStatic === 'string' &&
    ffmpegStatic.trim().length > 0
) {
    process.env.FFMPEG_BIN = ffmpegStatic.trim()
}

function parseM3u8AttributeList(rawValue) {
    if (typeof rawValue !== 'string' || rawValue.trim().length === 0) {
        return {}
    }

    const attributes = {}
    const matcher = /([A-Z0-9-]+)=("[^"]*"|[^,]*)/gi
    let match
    while ((match = matcher.exec(rawValue)) !== null) {
        const [, key, rawAttrValue] = match
        const normalizedValue = rawAttrValue.startsWith('"')
            ? rawAttrValue.slice(1, -1)
            : rawAttrValue
        attributes[key] = normalizedValue
    }

    return attributes
}

function parseAudioBitrate(value) {
    if (typeof value !== 'string' || value.length === 0) {
        return 0
    }

    const direct = value.match(/(?:^|[_/-])(32000|64000|128000)(?:[_/.?-]|$)/)
    if (direct?.[1]) {
        return Number.parseInt(direct[1], 10)
    }

    const viaGroup = value.match(/audio-(\d{4,6})/)
    if (viaGroup?.[1]) {
        return Number.parseInt(viaGroup[1], 10)
    }

    return 0
}

function selectPreferredAudioRendition(
    candidates,
    targetAudioBitrateBitsPerSecond,
) {
    return candidates.reduce((best, candidate) => {
        if (!best) {
            return candidate
        }

        const bestDistance = Math.abs(
            (best.bitrate || 0) - targetAudioBitrateBitsPerSecond,
        )
        const candidateDistance = Math.abs(
            (candidate.bitrate || 0) - targetAudioBitrateBitsPerSecond,
        )
        if (candidateDistance !== bestDistance) {
            return candidateDistance < bestDistance ? candidate : best
        }

        return (candidate.bitrate || 0) < (best.bitrate || 0) ? candidate : best
    }, null)
}

function resolveAudioPlaylistUrl({
    masterUrl,
    masterContents,
    targetAudioBitrateBitsPerSecond,
}) {
    const lines = masterContents
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0)

    if (lines.some((line) => line.startsWith('#EXTINF:'))) {
        return masterUrl
    }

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
            bitrate: parseAudioBitrate(
                `${absoluteUrl}|${String(attributes['GROUP-ID'] ?? '')}`,
            ),
            url: absoluteUrl,
        })
    }

    if (mediaCandidates.length > 0) {
        return (
            selectPreferredAudioRendition(
                mediaCandidates,
                targetAudioBitrateBitsPerSecond,
            )?.url ?? mediaCandidates[0].url
        )
    }

    const inlineVariant = lines.find((line) => !line.startsWith('#'))
    if (inlineVariant && /\.m3u8(?:$|\?)/i.test(inlineVariant)) {
        return new URL(inlineVariant, masterUrl).toString()
    }

    return masterUrl
}

function extractAudioAssetUrls(audioPlaylistUrl, playlistContents) {
    const lines = playlistContents
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
    const urls = []
    let expectingSegmentUrl = false

    for (const line of lines) {
        if (line.startsWith('#EXT-X-MAP:')) {
            const attributes = parseM3u8AttributeList(
                line.slice('#EXT-X-MAP:'.length),
            )
            if (
                typeof attributes.URI === 'string' &&
                attributes.URI.length > 0
            ) {
                urls.push(new URL(attributes.URI, audioPlaylistUrl).toString())
            }
            continue
        }

        if (line.startsWith('#EXTINF:')) {
            expectingSegmentUrl = true
            continue
        }

        if (line.startsWith('#')) {
            continue
        }

        if (expectingSegmentUrl || line.length > 0) {
            urls.push(new URL(line, audioPlaylistUrl).toString())
            expectingSegmentUrl = false
        }
    }

    return [...new Set(urls)]
}

function inferFixtureIdFromUrl(url) {
    const parsed = new URL(url)
    const amplifyMatch = parsed.pathname.match(/amplify_video\/(\d+)/)
    if (amplifyMatch?.[1]) {
        return `twitter-${amplifyMatch[1]}`
    }

    return `fixture-${Date.now()}`
}

function parseArgs(argv) {
    const args = {
        fixtureId: null,
        groqApiKey: process.env.GROQ_API_KEY?.trim() || '',
        reuseAssets: true,
        keepLegacyAssets: false,
        targetAudioBitrateBitsPerSecond: TARGET_AUDIO_BITRATE_BITS_PER_SECOND,
        url: null,
    }

    for (let index = 2; index < argv.length; index += 1) {
        const current = argv[index]
        if (!current.startsWith('--')) {
            args.url = current
            continue
        }

        const [rawKey, inlineValue] = current.split('=', 2)
        const key = rawKey.trim()
        const value =
            inlineValue ??
            (index + 1 < argv.length ? argv[index + 1] : undefined)
        if (inlineValue == null && value && !value.startsWith('--')) {
            index += 1
        }

        if (key === '--fixture-id') {
            args.fixtureId = value?.trim() || null
        }
        if (key === '--groq-api-key' && value) {
            args.groqApiKey = value.trim()
        }
        if (key === '--reuse-assets' && value) {
            args.reuseAssets = value.trim().toLowerCase() !== 'false'
        }
        if (key === '--keep-legacy-assets' && value) {
            args.keepLegacyAssets = value.trim().toLowerCase() !== 'false'
        }
        if (key === '--target-audio-bitrate' && value) {
            const parsed = Number.parseInt(value.trim(), 10)
            if (Number.isFinite(parsed) && parsed > 0) {
                args.targetAudioBitrateBitsPerSecond = parsed
            }
        }
    }

    if (!args.url || args.url.trim().length === 0) {
        throw new Error(
            'Missing source URL. Usage: node record-transcription-fixture.mjs <hls-url> [--fixture-id <id>]',
        )
    }

    if (!args.groqApiKey) {
        throw new Error('Missing GROQ_API_KEY (or pass --groq-api-key)')
    }

    return {
        ...args,
        fixtureId: args.fixtureId ?? inferFixtureIdFromUrl(args.url),
        url: args.url.trim(),
    }
}

async function pathExists(path) {
    try {
        await access(path)
        return true
    } catch {
        return false
    }
}

async function fetchText(url) {
    const response = await fetchWithRetry(url)
    return await response.text()
}

async function fetchBinary(url) {
    const response = await fetchWithRetry(url)
    return Buffer.from(await response.arrayBuffer())
}

function isRetryableSourceFetchError(error) {
    return (
        error instanceof TypeError ||
        (error instanceof Error &&
            (error.name === 'AbortError' ||
                error.message.toLowerCase().includes('network') ||
                error.message.toLowerCase().includes('timed out')))
    )
}

async function fetchWithRetry(url) {
    let attempt = 1
    let lastError = null

    while (attempt <= SOURCE_FETCH_MAX_ATTEMPTS) {
        try {
            const response = await fetch(url)
            if (response.ok) {
                return response
            }

            if (
                RETRYABLE_SOURCE_FETCH_STATUSES.has(response.status) &&
                attempt < SOURCE_FETCH_MAX_ATTEMPTS
            ) {
                console.warn(
                    `[fixture] retrying source fetch ${attempt}/${SOURCE_FETCH_MAX_ATTEMPTS} after status ${response.status}: ${url}`,
                )
                await new Promise((resolve) =>
                    setTimeout(resolve, 200 * 2 ** (attempt - 1)),
                )
                attempt += 1
                continue
            }

            throw new Error(
                `Failed to fetch URL ${url} (status ${response.status})`,
            )
        } catch (error) {
            lastError = error
            if (
                isRetryableSourceFetchError(error) &&
                attempt < SOURCE_FETCH_MAX_ATTEMPTS
            ) {
                console.warn(
                    `[fixture] retrying source fetch ${attempt}/${SOURCE_FETCH_MAX_ATTEMPTS} after transport failure: ${url}`,
                )
                await new Promise((resolve) =>
                    setTimeout(resolve, 200 * 2 ** (attempt - 1)),
                )
                attempt += 1
                continue
            }
            throw error
        }
    }

    throw lastError ?? new Error(`Failed to fetch URL ${url}`)
}

function rewriteAudioPlaylistContents({
    originalContents,
    audioPlaylistUrl,
    localPathByAssetUrl,
}) {
    const inputLines = originalContents.split('\n')
    const outputLines = []
    let expectingSegmentUrl = false

    for (const rawLine of inputLines) {
        const line = rawLine.trim()
        if (line.length === 0) {
            outputLines.push(rawLine)
            continue
        }

        if (line.startsWith('#EXT-X-MAP:')) {
            const attributes = parseM3u8AttributeList(
                line.slice('#EXT-X-MAP:'.length),
            )
            if (typeof attributes.URI === 'string') {
                const absoluteUrl = new URL(
                    attributes.URI,
                    audioPlaylistUrl,
                ).toString()
                const localPath = localPathByAssetUrl.get(absoluteUrl)
                if (localPath) {
                    outputLines.push(
                        rawLine.replace(
                            /URI="[^"]*"/,
                            `URI="${localPath.replace(/\\/g, '/')}"`,
                        ),
                    )
                    continue
                }
            }

            outputLines.push(rawLine)
            continue
        }

        if (line.startsWith('#EXTINF:')) {
            expectingSegmentUrl = true
            outputLines.push(rawLine)
            continue
        }

        if (line.startsWith('#')) {
            outputLines.push(rawLine)
            continue
        }

        if (expectingSegmentUrl) {
            const absoluteUrl = new URL(line, audioPlaylistUrl).toString()
            outputLines.push(localPathByAssetUrl.get(absoluteUrl) ?? rawLine)
            expectingSegmentUrl = false
            continue
        }

        outputLines.push(rawLine)
    }

    return outputLines.join('\n')
}

async function loadManifest() {
    try {
        const parsed = JSON.parse(await readFile(FIXTURE_MANIFEST_PATH, 'utf8'))
        const fixtures = Array.isArray(parsed?.fixtures) ? parsed.fixtures : []
        return {
            version: 1,
            fixtures: fixtures.filter(
                (item) => item && typeof item === 'object',
            ),
        }
    } catch {
        return {
            version: 1,
            fixtures: [],
        }
    }
}

async function saveManifest(manifest) {
    await mkdir(FIXTURE_ROOT_DIR, { recursive: true })
    await writeFile(FIXTURE_MANIFEST_PATH, JSON.stringify(manifest, null, 2))
}

function buildSyntheticSilenceWindowsFromChunks(chunks, totalDurationMs) {
    const rawWindows = chunks
        .slice(0, -1)
        .map((chunk) => Number(chunk.endMs))
        .filter((boundaryMs) => Number.isFinite(boundaryMs))
        .map((boundaryMs) => [
            boundaryMs - DEFAULT_BOUNDARY_SILENCE_RADIUS_MS,
            boundaryMs + DEFAULT_BOUNDARY_SILENCE_RADIUS_MS,
        ])
        .map(([rawStartMs, rawEndMs]) => [
            Math.max(0, Math.min(rawStartMs, totalDurationMs)),
            Math.max(0, Math.min(rawEndMs, totalDurationMs)),
        ])
        .filter(([startMs, endMs]) => endMs > startMs)
        .sort((left, right) => left[0] - right[0])

    const mergedWindows = []
    for (const windowValue of rawWindows) {
        const previous = mergedWindows.at(-1)
        if (!previous || windowValue[0] > previous[1]) {
            mergedWindows.push(windowValue)
            continue
        }

        previous[1] = Math.max(previous[1], windowValue[1])
    }

    return mergedWindows.map(([startMs, endMs]) => [
        Math.round(startMs),
        Math.round(endMs),
    ])
}

function shouldUseSilencePrimitiveForSegment({
    segmentStartMs,
    segmentEndMs,
    silenceWindowsMs,
}) {
    return silenceWindowsMs.some(
        (windowValue) =>
            segmentStartMs < windowValue[1] && segmentEndMs > windowValue[0],
    )
}

function buildSyntheticAudioPlaylist({
    segmentDurationMs,
    silenceWindowsMs,
    totalDurationMs,
}) {
    const segmentCount = Math.max(
        1,
        Math.ceil(totalDurationMs / segmentDurationMs),
    )
    const lines = [
        '#EXTM3U',
        '#EXT-X-VERSION:7',
        '#EXT-X-PLAYLIST-TYPE:VOD',
        '#EXT-X-INDEPENDENT-SEGMENTS',
        `#EXT-X-TARGETDURATION:${Math.max(1, Math.ceil(segmentDurationMs / 1000))}`,
        '#EXT-X-MAP:URI="../primitives/init.mp4"',
    ]

    for (let segmentIndex = 0; segmentIndex < segmentCount; segmentIndex += 1) {
        const segmentStartMs = segmentIndex * segmentDurationMs
        const segmentEndMs = Math.min(
            totalDurationMs,
            segmentStartMs + segmentDurationMs,
        )
        const resolvedSegmentDurationMs = Math.max(
            1,
            segmentEndMs - segmentStartMs,
        )
        const segmentFileName = shouldUseSilencePrimitiveForSegment({
            segmentStartMs,
            segmentEndMs,
            silenceWindowsMs,
        })
            ? '../primitives/silence.m4s'
            : '../primitives/sound.m4s'
        lines.push(`#EXTINF:${(resolvedSegmentDurationMs / 1000).toFixed(3)},`)
        lines.push(segmentFileName)
    }

    lines.push('#EXT-X-ENDLIST')
    return lines.join('\n')
}

function buildSyntheticMasterPlaylist() {
    return [
        '#EXTM3U',
        '#EXT-X-VERSION:7',
        '#EXT-X-INDEPENDENT-SEGMENTS',
        '#EXT-X-MEDIA:NAME="Audio",TYPE=AUDIO,GROUP-ID="audio-fixture",AUTOSELECT=YES,URI="audio.m3u8"',
        '#EXT-X-STREAM-INF:BANDWIDTH=64000,CODECS="mp4a.40.2",AUDIO="audio-fixture"',
        'audio.m3u8',
    ].join('\n')
}

async function recordFixture() {
    const args = parseArgs(process.argv)
    const fixtureDir = resolve(FIXTURE_ROOT_DIR, args.fixtureId)
    const assetsDir = resolve(fixtureDir, 'assets')
    await mkdir(assetsDir, { recursive: true })

    const sourceMetadataPath = resolve(fixtureDir, 'fixture-source.json')
    const localMasterPlaylistPath = resolve(fixtureDir, 'master.m3u8')
    const canReuseAssets =
        args.reuseAssets &&
        (await pathExists(localMasterPlaylistPath)) &&
        (await pathExists(sourceMetadataPath))

    let sourceMasterContents = ''
    let sourceAudioContents = ''
    let audioPlaylistUrl = ''
    let assetUrls = []

    if (canReuseAssets) {
        try {
            const existingSourceMetadata = JSON.parse(
                await readFile(sourceMetadataPath, 'utf8'),
            )
            if (existingSourceMetadata?.sourceUrl === args.url) {
                sourceMasterContents = await readFile(
                    resolve(fixtureDir, 'source-master.m3u8'),
                    'utf8',
                )
                sourceAudioContents = await readFile(
                    resolve(fixtureDir, 'source-audio.m3u8'),
                    'utf8',
                )
                audioPlaylistUrl = String(
                    existingSourceMetadata.audioPlaylistUrl ?? '',
                )
                assetUrls = Array.isArray(existingSourceMetadata.audioAssetUrls)
                    ? existingSourceMetadata.audioAssetUrls
                    : []
                console.log(
                    `[fixture] reusing local assets for ${args.fixtureId}`,
                )
            }
        } catch {
            // Fall through to full download when existing fixture files are incomplete.
        }
    }

    if (!audioPlaylistUrl) {
        console.log(`[fixture] downloading master playlist: ${args.url}`)
        sourceMasterContents = await fetchText(args.url)
        audioPlaylistUrl = resolveAudioPlaylistUrl({
            masterUrl: args.url,
            masterContents: sourceMasterContents,
            targetAudioBitrateBitsPerSecond:
                args.targetAudioBitrateBitsPerSecond,
        })

        console.log(`[fixture] selected audio playlist: ${audioPlaylistUrl}`)
        sourceAudioContents = await fetchText(audioPlaylistUrl)
        assetUrls = extractAudioAssetUrls(audioPlaylistUrl, sourceAudioContents)
        console.log(`[fixture] downloading audio assets: ${assetUrls.length}`)

        const localPathByAssetUrl = new Map()
        await mapWithConcurrency(assetUrls, 8, async (assetUrl, index) => {
            const parsedUrl = new URL(assetUrl)
            const ext = extname(parsedUrl.pathname) || '.bin'
            const fileName = `${String(index).padStart(4, '0')}${ext}`
            const localRelativePath = `assets/${fileName}`
            const localAbsolutePath = resolve(fixtureDir, localRelativePath)
            const bytes = await fetchBinary(assetUrl)
            await writeFile(localAbsolutePath, bytes)
            localPathByAssetUrl.set(assetUrl, localRelativePath)
        })

        const localAudioContents = rewriteAudioPlaylistContents({
            originalContents: sourceAudioContents,
            audioPlaylistUrl,
            localPathByAssetUrl,
        })
        const localMasterContents = [
            '#EXTM3U',
            '#EXT-X-VERSION:6',
            '#EXT-X-INDEPENDENT-SEGMENTS',
            '#EXT-X-MEDIA:NAME="Audio",TYPE=AUDIO,GROUP-ID="audio-fixture",AUTOSELECT=YES,URI="audio.m3u8"',
            '#EXT-X-STREAM-INF:BANDWIDTH=64000,CODECS="mp4a.40.2",AUDIO="audio-fixture"',
            'audio.m3u8',
        ].join('\n')

        await writeFile(localMasterPlaylistPath, localMasterContents)
        await writeFile(resolve(fixtureDir, 'audio.m3u8'), localAudioContents)
        await writeFile(
            resolve(fixtureDir, 'source-master.m3u8'),
            sourceMasterContents,
        )
        await writeFile(
            resolve(fixtureDir, 'source-audio.m3u8'),
            sourceAudioContents,
        )
        await writeFile(
            sourceMetadataPath,
            JSON.stringify(
                {
                    audioAssetUrls: assetUrls,
                    audioPlaylistUrl,
                    targetAudioBitrateBitsPerSecond:
                        args.targetAudioBitrateBitsPerSecond,
                    sourceUrl: args.url,
                },
                null,
                2,
            ),
        )
    }

    console.log('[fixture] recording chunk-level transcription responses')
    const recordedChunkTranscriptions = []
    const transcriptionBody = await transcribeMediaUrlDirect({
        chunkStrategy: {
            forceChunking: true,
            strategy: 'fixture-capture',
        },
        groqApiKey: args.groqApiKey,
        maxAttempts: 3,
        maxConcurrency: 30,
        mediaUrl: pathToFileURL(localMasterPlaylistPath).toString(),
        minConcurrency: 6,
        onChunkTranscription: async (chunkEvent) => {
            recordedChunkTranscriptions.push({
                chunkIndex: chunkEvent.chunkIndex,
                contentType: chunkEvent.contentType,
                cutReason: chunkEvent.cutReason,
                endMs: chunkEvent.endMs,
                fileName: chunkEvent.fileName,
                response: chunkEvent.response,
                source: chunkEvent.source,
                startMs: chunkEvent.startMs,
            })
        },
        requestId: `fixture-record-${args.fixtureId}`,
    })

    await writeFile(
        resolve(fixtureDir, 'transcription.json'),
        JSON.stringify(transcriptionBody, null, 2),
    )
    const orderedChunkTranscriptions = recordedChunkTranscriptions
        .slice()
        .sort((left, right) => left.chunkIndex - right.chunkIndex)
    const totalDurationMs = Math.max(
        0,
        ...orderedChunkTranscriptions.map((chunk) => Number(chunk.endMs ?? 0)),
    )
    await writeFile(
        resolve(fixtureDir, 'chunk-transcriptions.json'),
        JSON.stringify(
            {
                version: 1,
                fixtureId: args.fixtureId,
                sourceUrl: args.url,
                chunkCount: orderedChunkTranscriptions.length,
                chunks: orderedChunkTranscriptions,
                capturedAt: new Date().toISOString(),
            },
            null,
            2,
        ),
    )
    const silenceWindowsMs = buildSyntheticSilenceWindowsFromChunks(
        orderedChunkTranscriptions,
        totalDurationMs,
    )

    await writeFile(
        resolve(fixtureDir, 'audio.m3u8'),
        buildSyntheticAudioPlaylist({
            segmentDurationMs: DEFAULT_SYNTHETIC_SEGMENT_DURATION_MS,
            silenceWindowsMs,
            totalDurationMs,
        }),
    )
    await writeFile(
        resolve(fixtureDir, 'master.m3u8'),
        buildSyntheticMasterPlaylist(),
    )

    const manifest = await loadManifest()
    const fixtureManifestEntry = {
        id: args.fixtureId,
        sourceUrl: args.url,
        mode: 'synthetic_hls',
        playlistPath: `${args.fixtureId}/master.m3u8`,
        syntheticHls: {
            segmentDurationMs: DEFAULT_SYNTHETIC_SEGMENT_DURATION_MS,
            totalDurationMs,
            silenceWindowsMs,
        },
        chunkTranscriptionsPath: `${args.fixtureId}/chunk-transcriptions.json`,
        responseStatus: 200,
        capturedAt: new Date().toISOString(),
    }
    const existingIndex = manifest.fixtures.findIndex(
        (fixture) => fixture.id === args.fixtureId,
    )
    if (existingIndex >= 0) {
        manifest.fixtures[existingIndex] = fixtureManifestEntry
    } else {
        manifest.fixtures.push(fixtureManifestEntry)
    }
    await saveManifest(manifest)

    if (!args.keepLegacyAssets) {
        const legacyPaths = [
            resolve(fixtureDir, 'assets'),
            resolve(fixtureDir, 'source-audio.m3u8'),
            resolve(fixtureDir, 'source-master.m3u8'),
            resolve(fixtureDir, 'fixture-source.json'),
            resolve(fixtureDir, 'transcription.json'),
        ]
        await Promise.all(
            legacyPaths.map((path) =>
                rm(path, { recursive: true, force: true }),
            ),
        )
    }

    console.log(`[fixture] done: ${args.fixtureId}`)
    console.log(`[fixture] status: 200`)
    console.log(
        `[fixture] recorded chunk responses: ${orderedChunkTranscriptions.length}`,
    )
    console.log(`[fixture] manifest: ${FIXTURE_MANIFEST_PATH}`)
}

recordFixture().catch((error) => {
    console.error(error)
    process.exit(1)
})
