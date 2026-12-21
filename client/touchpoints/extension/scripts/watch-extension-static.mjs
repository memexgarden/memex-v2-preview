import { watch } from 'fs'
import { readdir, stat } from 'fs/promises'
import { Buffer } from 'node:buffer'
import process from 'node:process'
import { dirname, isAbsolute, relative, resolve } from 'path'
import { fileURLToPath } from 'url'
import {
    getExtensionStaticWatchPaths,
    syncExtensionStaticFiles,
} from './extension-static.mjs'
import {
    getExtensionDevTargetOutDir,
    publishExtensionDevTargetOutput,
} from './extension-dev-build-output.mjs'

const __dirname = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const rootDir = resolve(__dirname, '..')
const mode = process.env.MODE || 'development'
const shouldStageExtensionOutput =
    process.env.MEMEX_EXTENSION_DEV_WATCH === 'true'
const staticOutDir = shouldStageExtensionOutput
    ? getExtensionDevTargetOutDir({ rootDir, target: 'extension-static' })
    : null
const watchedPathMtimeMs = new Map()
const isWatchDebugEnabled =
    process.env.MEMEX_VITE_WATCH_DEBUG === 'true' ||
    process.env.MEMEX_VITE_WATCH_DEBUG === '1'

let syncInProgress = false
let syncQueued = false
let debounceTimer = null
let queuedSyncChangedPath = null

function logWatchDecision({ changedPath, ignored, reason }) {
    if (!isWatchDebugEnabled) {
        return
    }

    console.warn(
        `[extension-static] watch ${ignored ? 'ignored' : 'accepted'} (${reason}): ${changedPath}`,
    )
}

function formatWatchPath(changedPath) {
    const relativePath = relative(dirname(__dirname), changedPath)
    if (
        relativePath &&
        !relativePath.startsWith('..') &&
        !isAbsolute(relativePath)
    ) {
        return relativePath
    }

    return changedPath
}

function formatSyncReason(changedPath) {
    return changedPath
        ? `static file change: ${formatWatchPath(changedPath)}`
        : 'initial'
}

async function syncStaticFiles(changedPath = null) {
    if (syncInProgress) {
        syncQueued = true
        queuedSyncChangedPath = changedPath
        return
    }

    const syncReason = formatSyncReason(changedPath)
    if (changedPath) {
        console.warn(`[extension-static] sync started (${syncReason})`)
    }

    syncInProgress = true
    try {
        await syncExtensionStaticFiles({
            appDir: __dirname,
            mode,
            ...(staticOutDir ? { outDir: staticOutDir } : {}),
            includeDevHotUiResources: true,
            writeStaticSyncToken: true,
            useDevManifest: true,
        })
        if (staticOutDir) {
            await publishExtensionDevTargetOutput({
                appDir: __dirname,
                targetOutDir: staticOutDir,
            })
        }
        if (changedPath) {
            console.warn(`[extension-static] sync finished (${syncReason})`)
        }
    } catch (error) {
        console.error('Failed to sync extension static files:', error)
    } finally {
        syncInProgress = false
        if (syncQueued) {
            const queuedChangedPath = queuedSyncChangedPath
            syncQueued = false
            queuedSyncChangedPath = null
            queueSync(queuedChangedPath)
        }
    }
}

function queueSync(changedPath) {
    clearTimeout(debounceTimer)
    console.warn(
        `[extension-static] sync queued (${formatSyncReason(changedPath)})`,
    )
    debounceTimer = setTimeout(() => {
        void syncStaticFiles(changedPath)
    }, 100)
}

async function recordWatchedPathMtimes(path) {
    const pathStat = await stat(path)
    watchedPathMtimeMs.set(path, pathStat.mtimeMs)

    if (!pathStat.isDirectory()) {
        return pathStat
    }

    const entries = await readdir(path, { withFileTypes: true })
    for (const entry of entries) {
        await recordWatchedPathMtimes(resolve(path, entry.name))
    }

    return pathStat
}

async function shouldHandleWatchEvent(watchRootPath, isDirectory, filename) {
    const normalizedFilename = Buffer.isBuffer(filename)
        ? filename.toString()
        : filename
    const changedPath =
        isDirectory && typeof normalizedFilename === 'string'
            ? resolve(watchRootPath, normalizedFilename)
            : watchRootPath

    let changedPathStat
    try {
        changedPathStat = await stat(changedPath)
    } catch (error) {
        if (error?.code === 'ENOENT') {
            logWatchDecision({
                changedPath,
                ignored: false,
                reason: 'watched path removed',
            })
            return changedPath
        }
        throw error
    }

    const previousMtimeMs = watchedPathMtimeMs.get(changedPath)
    if (previousMtimeMs === changedPathStat.mtimeMs) {
        logWatchDecision({
            changedPath,
            ignored: true,
            reason: 'watched path mtime unchanged',
        })
        return null
    }

    watchedPathMtimeMs.set(changedPath, changedPathStat.mtimeMs)

    logWatchDecision({
        changedPath,
        ignored: false,
        reason: 'watched path mtime changed',
    })
    return changedPath
}

async function watchPath(path) {
    try {
        const pathStat = await recordWatchedPathMtimes(path)
        const watcher = watch(
            path,
            { recursive: pathStat.isDirectory() },
            async (_eventType, filename) => {
                try {
                    const changedPath = await shouldHandleWatchEvent(
                        path,
                        pathStat.isDirectory(),
                        filename,
                    )
                    if (changedPath) {
                        queueSync(changedPath)
                    }
                } catch (error) {
                    console.error(
                        `Failed to inspect a static file change under ${path}:`,
                        error,
                    )
                }
            },
        )
        watcher.on('error', (error) => {
            console.error(`Static file watcher failed for ${path}:`, error)
        })
        return watcher
    } catch (error) {
        if (error?.code !== 'ENOENT') {
            console.error(`Static file watcher failed for ${path}:`, error)
        }
        return null
    }
}

const watchers = (
    await Promise.all(getExtensionStaticWatchPaths(__dirname).map(watchPath))
).filter(Boolean)

const cleanup = () => {
    for (const watcher of watchers) {
        watcher.close()
    }
    process.exit(0)
}

process.on('SIGINT', cleanup)
process.on('SIGTERM', cleanup)

void syncStaticFiles()
