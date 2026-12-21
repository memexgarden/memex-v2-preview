/* global process */

import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import { spawn } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { fixVendoredImports } from './fix-vendored-imports.mjs'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const repoRoot = path.resolve(__dirname, '../..')
const configuredServerRoot = process.env.MEMEX_SERVER_ROOT?.trim()
const serverRoot = configuredServerRoot
    ? resolveInsideRepository(configuredServerRoot)
    : path.join(repoRoot, 'server')
const functionsRoot = path.join(serverRoot, 'functions')
const vendoredRoot = path.join(functionsRoot, '_shared/vendored')
const commonTarget = path.join(vendoredRoot, 'common')
const backendTarget = path.join(vendoredRoot, 'server-src')
const sharedRoot = path.join(functionsRoot, '_shared')
const tempStagingPrefix = 'memex-vendored-staging-'
const abandonedTempStagingAgeMs = 24 * 60 * 60 * 1000

const commonExcludeArgs = [
    '--exclude=dist/',
    '--exclude=coverage/',
    '--exclude=node_modules/',
    '--exclude=files/',
    '--exclude=fixtures/',
    '--exclude=test-fixtures/',
    '--exclude=testing/',
    '--exclude=*.openrouter-recording.json',
    '--exclude=*.test.ts',
    '--exclude=*.test.tsx',
    '--exclude=*.integration.test.ts',
    '--exclude=*.integration.test.tsx',
    '--exclude=*.spec.ts',
    '--exclude=*.spec.tsx',
]

const backendExcludeArgs = [
    '--exclude=coverage/',
    '--exclude=fixtures/',
    '--exclude=test-fixtures/',
    '--exclude=testing/',
    '--exclude=*.openrouter-recording.json',
    '--exclude=*.test.ts',
    '--exclude=*.test.tsx',
    '--exclude=*.integration.test.ts',
    '--exclude=*.integration.test.tsx',
    '--exclude=*.spec.ts',
    '--exclude=*.spec.tsx',
]

const removableFilePatterns = [
    /\.test\.ts$/,
    /\.test\.tsx$/,
    /\.integration\.test\.ts$/,
    /\.integration\.test\.tsx$/,
    /\.spec\.ts$/,
    /\.spec\.tsx$/,
]

function resolveInsideRepository(value) {
    const resolved = path.resolve(repoRoot, value)
    const relative = path.relative(repoRoot, resolved)
    if (
        !relative ||
        relative.startsWith(`..${path.sep}`) ||
        path.isAbsolute(relative)
    ) {
        throw new Error('MEMEX_SERVER_ROOT must resolve inside the repository')
    }
    return resolved
}

async function runCommand(command, args) {
    await new Promise((resolve, reject) => {
        const child = spawn(command, args, {
            cwd: repoRoot,
            stdio: 'inherit',
            shell: process.platform === 'win32',
        })

        child.on('error', reject)
        child.on('exit', (code) => {
            if (code === 0) {
                resolve()
                return
            }

            reject(new Error(`${command} exited with code ${code}`))
        })
    })
}

async function removeMatchingFiles(dir) {
    if (!existsSync(dir)) {
        return
    }

    const entries = await fs.readdir(dir, { withFileTypes: true })
    for (const entry of entries) {
        const entryPath = path.join(dir, entry.name)
        if (entry.isDirectory()) {
            await removeMatchingFiles(entryPath)
            continue
        }

        if (removableFilePatterns.some((pattern) => pattern.test(entry.name))) {
            await fs.unlink(entryPath)
        }
    }
}

async function removeIfExists(targetPath) {
    if (!existsSync(targetPath)) {
        return
    }

    await fs.rm(targetPath, { recursive: true, force: true })
}

async function removeLegacyStagingDirs() {
    if (!existsSync(sharedRoot)) {
        return
    }

    const entries = await fs.readdir(sharedRoot, { withFileTypes: true })
    for (const entry of entries) {
        if (
            entry.isDirectory() &&
            entry.name.startsWith('.vendored-staging-')
        ) {
            await removeIfExists(path.join(sharedRoot, entry.name))
        }
    }
}

async function removeAbandonedTempStagingDirs() {
    const tempRoot = os.tmpdir()
    if (!existsSync(tempRoot)) {
        return
    }

    const now = Date.now()
    const entries = await fs.readdir(tempRoot, { withFileTypes: true })
    for (const entry of entries) {
        if (!entry.isDirectory() || !entry.name.startsWith(tempStagingPrefix)) {
            continue
        }

        const entryPath = path.join(tempRoot, entry.name)
        const stats = await fs.stat(entryPath)
        if (now - stats.mtimeMs < abandonedTempStagingAgeMs) {
            continue
        }

        await removeIfExists(entryPath)
    }
}

async function main() {
    await removeLegacyStagingDirs()
    await removeAbandonedTempStagingDirs()

    const stagedVendoredRoot = await fs.mkdtemp(
        path.join(os.tmpdir(), tempStagingPrefix),
    )
    const stagedCommonTarget = path.join(stagedVendoredRoot, 'common')
    const stagedBackendTarget = path.join(stagedVendoredRoot, 'server-src')

    try {
        await fs.mkdir(commonTarget, { recursive: true })
        await fs.mkdir(backendTarget, { recursive: true })
        await fs.mkdir(stagedCommonTarget, { recursive: true })
        await fs.mkdir(stagedBackendTarget, { recursive: true })

        await runCommand('rsync', [
            '-a',
            '--delete',
            '--delete-after',
            '--delay-updates',
            '--delete-excluded',
            ...commonExcludeArgs,
            'common/src/',
            `${path.relative(repoRoot, stagedCommonTarget)}/`,
        ])

        await runCommand('rsync', [
            '-a',
            '--delete',
            '--delete-after',
            '--delay-updates',
            '--delete-excluded',
            ...backendExcludeArgs,
            'server/src/',
            `${path.relative(repoRoot, stagedBackendTarget)}/`,
        ])

        await removeMatchingFiles(stagedVendoredRoot)
        await removeIfExists(path.join(stagedCommonTarget, 'dist'))
        await removeIfExists(path.join(stagedCommonTarget, 'coverage'))
        await removeIfExists(path.join(stagedBackendTarget, 'coverage'))

        await fixVendoredImports({
            vendoredRoot: stagedVendoredRoot,
        })

        // Keep the live vendored tree in place so the local functions services
        // does not observe a full-directory deletion while it is recompiling.
        await runCommand('rsync', [
            '-a',
            '--delete',
            '--delete-after',
            '--delay-updates',
            `${path.relative(repoRoot, stagedCommonTarget)}/`,
            `${path.relative(repoRoot, commonTarget)}/`,
        ])

        await runCommand('rsync', [
            '-a',
            '--delete',
            '--delete-after',
            '--delay-updates',
            `${path.relative(repoRoot, stagedBackendTarget)}/`,
            `${path.relative(repoRoot, backendTarget)}/`,
        ])
    } finally {
        await removeIfExists(stagedVendoredRoot)
    }
}

await main()
await runCommand(process.execPath, [
    'scripts/build-tools/build-edge-functions.mjs',
    ...process.argv.slice(2),
])
