#!/usr/bin/env node

import { spawn } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ffmpegStatic from 'ffmpeg-static'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const FIXTURE_ROOT_DIR = resolve(SCRIPT_DIR, '..', 'test-fixtures')
const PRIMITIVES_DIR = resolve(FIXTURE_ROOT_DIR, 'primitives')

function resolveFfmpegBin() {
    const configured = process.env.FFMPEG_BIN?.trim()
    if (configured && configured.length > 0) {
        return configured
    }

    if (typeof ffmpegStatic === 'string' && ffmpegStatic.trim().length > 0) {
        return ffmpegStatic.trim()
    }

    return 'ffmpeg'
}

async function runFfmpeg(args, cwd) {
    const ffmpegBin = resolveFfmpegBin()

    await new Promise((resolvePromise, rejectPromise) => {
        const child = spawn(ffmpegBin, args, {
            cwd,
            stdio: ['ignore', 'ignore', 'pipe'],
        })
        const stderrChunks = []

        child.stderr.on('data', (chunk) => {
            stderrChunks.push(Buffer.from(chunk))
        })
        child.on('error', rejectPromise)
        child.on('close', (code) => {
            if (code !== 0) {
                rejectPromise(
                    new Error(
                        `ffmpeg exited with code ${code}: ${Buffer.concat(stderrChunks).toString('utf8')}`,
                    ),
                )
                return
            }
            resolvePromise(undefined)
        })
    })
}

async function main() {
    const workingDir = await mkdtemp(
        resolve(tmpdir(), 'memex-synthetic-primitives-'),
    )

    try {
        await mkdir(PRIMITIVES_DIR, { recursive: true })
        const outputPlaylist = resolve(workingDir, 'playlist.m3u8')

        await runFfmpeg(
            [
                '-y',
                '-f',
                'lavfi',
                '-i',
                'sine=frequency=1000:sample_rate=48000:duration=2',
                '-f',
                'lavfi',
                '-i',
                'anullsrc=channel_layout=mono:sample_rate=48000:d=2',
                '-f',
                'lavfi',
                '-i',
                'sine=frequency=1000:sample_rate=48000:duration=2',
                '-filter_complex',
                '[0:a][1:a][2:a]concat=n=3:v=0:a=1[aout]',
                '-map',
                '[aout]',
                '-c:a',
                'aac',
                '-b:a',
                '64k',
                '-ar',
                '48000',
                '-ac',
                '1',
                '-f',
                'hls',
                '-hls_segment_type',
                'fmp4',
                '-hls_time',
                '2',
                '-hls_list_size',
                '0',
                '-hls_flags',
                'independent_segments',
                '-hls_fmp4_init_filename',
                'init.mp4',
                '-hls_segment_filename',
                'segment-%03d.m4s',
                outputPlaylist,
            ],
            workingDir,
        )

        await copyFile(resolve(workingDir, 'init.mp4'), resolve(PRIMITIVES_DIR, 'init.mp4'))
        await copyFile(
            resolve(workingDir, 'segment-000.m4s'),
            resolve(PRIMITIVES_DIR, 'sound.m4s'),
        )
        await copyFile(
            resolve(workingDir, 'segment-001.m4s'),
            resolve(PRIMITIVES_DIR, 'silence.m4s'),
        )

        console.log(`Wrote synthetic fixture primitives to ${PRIMITIVES_DIR}`)
    } finally {
        await rm(workingDir, { recursive: true, force: true })
    }
}

main().catch((error) => {
    console.error(error)
    process.exit(1)
})
