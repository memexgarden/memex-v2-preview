#!/usr/bin/env node

import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const FIXTURE_ROOT_DIR = resolve(SCRIPT_DIR, '..', 'test-fixtures')
const MANIFEST_PATH = resolve(FIXTURE_ROOT_DIR, 'manifest.json')
const DEFAULT_SEGMENT_DURATION_MS = 3_000
const DEFAULT_BOUNDARY_SILENCE_RADIUS_MS = 10_000

function parseArgs(argv) {
    return {
        pruneLegacyAssets: argv.includes('--prune-legacy-assets'),
    }
}

function normalizeSilenceWindows(windows, totalDurationMs) {
    const sortedWindows = windows
        .map(([startMs, endMs]) => [
            Math.max(0, Math.min(startMs, totalDurationMs)),
            Math.max(0, Math.min(endMs, totalDurationMs)),
        ])
        .filter(([startMs, endMs]) => endMs > startMs)
        .sort((left, right) => left[0] - right[0])

    const merged = []
    for (const windowValue of sortedWindows) {
        const previous = merged.at(-1)
        if (!previous || windowValue[0] > previous[1]) {
            merged.push(windowValue)
            continue
        }

        previous[1] = Math.max(previous[1], windowValue[1])
    }

    return merged.map(([startMs, endMs]) => [Math.round(startMs), Math.round(endMs)])
}

async function loadJson(path) {
    return JSON.parse(await readFile(path, 'utf8'))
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

function buildSyntheticAudioPlaylist(spec) {
    const segmentDurationMs = Number(spec.segmentDurationMs)
    const totalDurationMs = Number(spec.totalDurationMs)
    const silenceWindowsMs = Array.isArray(spec.silenceWindowsMs)
        ? spec.silenceWindowsMs
        : []
    const segmentCount = Math.max(1, Math.ceil(totalDurationMs / segmentDurationMs))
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
        const resolvedSegmentDurationMs = Math.max(1, segmentEndMs - segmentStartMs)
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

async function main() {
    const args = parseArgs(process.argv.slice(2))
    const manifest = await loadJson(MANIFEST_PATH)
    const fixtures = Array.isArray(manifest.fixtures) ? manifest.fixtures : []

    for (const fixture of fixtures) {
        if (!fixture || typeof fixture !== 'object' || typeof fixture.id !== 'string') {
            continue
        }

        const chunkFixturePath = resolve(
            FIXTURE_ROOT_DIR,
            String(fixture.chunkTranscriptionsPath ?? ''),
        )
        const chunkFixture = await loadJson(chunkFixturePath)
        const chunkEntries = Array.isArray(chunkFixture.chunks)
            ? chunkFixture.chunks
            : []

        const totalDurationMs = Math.max(
            0,
            ...chunkEntries.map((entry) =>
                Number.isFinite(Number(entry?.endMs)) ? Number(entry.endMs) : 0,
            ),
        )
        const boundaryWindows = chunkEntries
            .slice(0, -1)
            .map((entry) => {
                const boundaryMs = Number(entry?.endMs)
                if (!Number.isFinite(boundaryMs)) {
                    return null
                }

                return [
                    boundaryMs - DEFAULT_BOUNDARY_SILENCE_RADIUS_MS,
                    boundaryMs + DEFAULT_BOUNDARY_SILENCE_RADIUS_MS,
                ]
            })
            .filter(Boolean)

        fixture.mode = 'synthetic_hls'
        fixture.syntheticHls = {
            segmentDurationMs: DEFAULT_SEGMENT_DURATION_MS,
            totalDurationMs,
            silenceWindowsMs: normalizeSilenceWindows(
                boundaryWindows,
                totalDurationMs,
            ),
        }
        fixture.playlistPath = `${fixture.id}/master.m3u8`

        delete fixture.transcriptionPath

        const fixtureDir = resolve(FIXTURE_ROOT_DIR, fixture.id)
        if (args.pruneLegacyAssets) {
            const legacyPaths = [
                resolve(fixtureDir, 'assets'),
                resolve(fixtureDir, 'source-audio.m3u8'),
                resolve(fixtureDir, 'source-master.m3u8'),
                resolve(fixtureDir, 'fixture-source.json'),
                resolve(fixtureDir, 'transcription.json'),
            ]
            for (const legacyPath of legacyPaths) {
                await rm(legacyPath, { recursive: true, force: true })
            }
        }

        await mkdir(fixtureDir, { recursive: true })
        await writeFile(
            resolve(fixtureDir, 'audio.m3u8'),
            buildSyntheticAudioPlaylist(fixture.syntheticHls),
        )
        await writeFile(
            resolve(fixtureDir, 'master.m3u8'),
            buildSyntheticMasterPlaylist(),
        )
    }

    await writeFile(MANIFEST_PATH, JSON.stringify(manifest, null, 2))
    console.log(
        `Migrated ${fixtures.length} fixtures to synthetic_hls in ${MANIFEST_PATH}`,
    )
    if (args.pruneLegacyAssets) {
        console.log('Pruned legacy fixture assets and regenerated static playlists')
    }
}

main().catch((error) => {
    console.error(error)
    process.exit(1)
})
