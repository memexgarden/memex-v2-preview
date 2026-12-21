#!/usr/bin/env node

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const FIXTURE_ROOT_DIR = resolve(SCRIPT_DIR, '..', 'test-fixtures')
const MANIFEST_PATH = resolve(FIXTURE_ROOT_DIR, 'manifest.json')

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
    const manifest = JSON.parse(await readFile(MANIFEST_PATH, 'utf8'))
    const fixtures = Array.isArray(manifest.fixtures) ? manifest.fixtures : []

    for (const fixture of fixtures) {
        if (
            !fixture ||
            typeof fixture !== 'object' ||
            fixture.mode !== 'synthetic_hls' ||
            !fixture.syntheticHls ||
            typeof fixture.id !== 'string'
        ) {
            continue
        }

        const fixtureDir = resolve(FIXTURE_ROOT_DIR, fixture.id)
        await mkdir(fixtureDir, { recursive: true })

        await writeFile(
            resolve(fixtureDir, 'audio.m3u8'),
            buildSyntheticAudioPlaylist(fixture.syntheticHls),
        )
        await writeFile(
            resolve(fixtureDir, 'master.m3u8'),
            buildSyntheticMasterPlaylist(),
        )
        fixture.playlistPath = `${fixture.id}/master.m3u8`
    }

    await writeFile(MANIFEST_PATH, JSON.stringify(manifest, null, 2))
    console.log(`Generated static synthetic fixture playlists for ${fixtures.length} fixtures`)
}

main().catch((error) => {
    console.error(error)
    process.exit(1)
})
