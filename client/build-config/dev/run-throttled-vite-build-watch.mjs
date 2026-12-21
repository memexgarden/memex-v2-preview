import { spawn } from 'child_process'
import { watch } from 'fs'
import { link, mkdir, readFile, rename, rm, stat, writeFile } from 'fs/promises'
import { Buffer } from 'node:buffer'
import { randomUUID } from 'node:crypto'
import process from 'node:process'
import { dirname, isAbsolute, relative, resolve } from 'path'
import { fileURLToPath } from 'url'
import { getTouchpointForTarget, getViteConfigArgs } from '../targets.mjs'
import {
    getDependencyManifestPath,
    getDependencyFilteredWatchDecision,
    isPathInside,
    shouldUseDependencyFilter,
} from './watch-dependency-filter.mjs'
import {
    getLatestRequestForTarget,
    isSameBuildRequest,
    setLatestRequestForTarget,
} from './vite-build-watch-state.mjs'
import {
    getExtensionDevTargetOutDir,
    isExtensionDevBuildTarget,
    resetExtensionDevTargetOutDir,
} from '../../touchpoints/extension/scripts/extension-dev-build-output.mjs'

const __dirname = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const rootDir = resolve(__dirname, '..')
const defaultThrottleMs = 30000
const buildLockScope = (
    process.env.MEMEX_VITE_WATCH_BUILD_LOCK_SCOPE || 'default'
).replaceAll(/[^a-zA-Z0-9_.-]/g, '-')
const buildLockPath = resolve(
    rootDir,
    `build/client/vite-build-watch/${buildLockScope}.lock`,
)
const queueLockPath = resolve(
    rootDir,
    `build/client/vite-build-watch/${buildLockScope}.queue.lock`,
)
const buildStatePath = resolve(
    rootDir,
    `build/client/vite-build-watch/${buildLockScope}.state.json`,
)
const buildStateTempPath = `${buildStatePath}.${process.pid}.tmp`
const buildLockOwnerToken = `${process.pid}:${Date.now()}:${Math.random()
    .toString(36)
    .slice(2)}`
const queueLockOwnerToken = `${process.pid}:${Date.now()}:${Math.random()
    .toString(36)
    .slice(2)}`
const staticSyncTokenPath = resolve(
    __dirname,
    'touchpoints/extension/generated-static-sync-token.ts',
)
const ignoredWatchPathPrefixes = [
    resolve(rootDir, 'dist'),
    resolve(rootDir, 'build'),
]
const generatedSourceBuildStartToleranceMs = 1000
const isWatchDebugEnabled =
    process.env.MEMEX_VITE_WATCH_DEBUG === 'true' ||
    process.env.MEMEX_VITE_WATCH_DEBUG === '1'
const watchedFileMtimeMs = new Map()

function isSamePath(left, right) {
    return relative(left, right) === ''
}

function logWatchDecision({ changedPath, reason, ignored }) {
    if (!isWatchDebugEnabled) {
        return
    }

    console.warn(
        `[vite:${target}] watch ${ignored ? 'ignored' : 'accepted'} (${reason}): ${changedPath}`,
    )
}

function formatWatchPath(changedPath) {
    const relativePath = relative(rootDir, changedPath)
    if (
        relativePath &&
        !relativePath.startsWith('..') &&
        !isAbsolute(relativePath)
    ) {
        return relativePath
    }

    return changedPath
}

function formatBuildRequest(request) {
    if (!request.changedPath) {
        return request.reason
    }

    return `${request.reason}: ${formatWatchPath(request.changedPath)}`
}

function formatWaitMs(waitMs) {
    return `${Math.ceil(waitMs / 1000)}s`
}

function formatLogTime() {
    return new Date().toLocaleTimeString('en-GB', { hour12: false })
}

function logBuild(message) {
    console.warn(`[${formatLogTime()}] [vite:${target}] ${message}`)
}

function getBinPath(command) {
    return resolve(rootDir, 'node_modules/.bin', command)
}

function parseNonNegativeInteger(value, fallback, name) {
    if (value == null || value === '') {
        return fallback
    }

    const parsed = Number(value)
    if (!Number.isInteger(parsed) || parsed < 0) {
        throw new Error(`Expected ${name} to be a non-negative integer`)
    }

    return parsed
}

function parseArgs(args) {
    const [target, ...rest] = args
    if (!target) {
        throw new Error(
            'Usage: node run-throttled-vite-build-watch.mjs <target> [--mode <mode>] [-- <vite args>]',
        )
    }

    const separatorIndex = rest.indexOf('--')
    const wrapperArgs =
        separatorIndex === -1 ? rest : rest.slice(0, separatorIndex)
    const viteArgs = separatorIndex === -1 ? [] : rest.slice(separatorIndex + 1)
    let mode = process.env.MODE || 'development'

    for (let index = 0; index < wrapperArgs.length; index += 1) {
        const arg = wrapperArgs[index]
        if (arg === '--mode') {
            mode = wrapperArgs[index + 1]
            index += 1
            continue
        }
        throw new Error(`Unknown argument: ${arg}`)
    }

    return { mode, target, viteArgs }
}

async function wasGeneratedSourceChangedForCurrentBuild(filePath) {
    try {
        const fileStat = await stat(filePath)
        return (
            lastBuildStartedAt > 0 &&
            fileStat.mtimeMs >=
                lastBuildStartedAt - generatedSourceBuildStartToleranceMs
        )
    } catch (error) {
        if (error?.code === 'ENOENT') {
            return false
        }
        throw error
    }
}

async function isGeneratedSourceWatchEvent(changedPath, generatedSourcePath) {
    if (isSamePath(changedPath, generatedSourcePath)) {
        return true
    }

    if (
        isPathInside(changedPath, generatedSourcePath) &&
        (await wasGeneratedSourceChangedForCurrentBuild(generatedSourcePath))
    ) {
        return true
    }

    return false
}

async function shouldHandleWatchEvent(path, filename) {
    const normalizedFilename = Buffer.isBuffer(filename)
        ? filename.toString()
        : filename
    let pathStat
    try {
        pathStat = await stat(path)
    } catch (error) {
        if (error?.code === 'ENOENT') {
            logWatchDecision({
                changedPath: path,
                ignored: false,
                reason: 'watched path removed',
            })
            return path
        }
        throw error
    }
    const changedPath =
        pathStat.isDirectory() && typeof normalizedFilename === 'string'
            ? resolve(path, normalizedFilename)
            : path

    if (!pathStat.isDirectory()) {
        const previousMtimeMs = watchedFileMtimeMs.get(path)
        if (previousMtimeMs === pathStat.mtimeMs) {
            logWatchDecision({
                changedPath,
                ignored: true,
                reason: 'watched file mtime unchanged',
            })
            return null
        }
        watchedFileMtimeMs.set(path, pathStat.mtimeMs)
    }

    if (
        target !== 'background' &&
        (await isGeneratedSourceWatchEvent(changedPath, staticSyncTokenPath))
    ) {
        logWatchDecision({
            changedPath,
            ignored: true,
            reason: 'extension static sync token for non-background target',
        })
        return null
    }

    for (const ignoredPathPrefix of ignoredWatchPathPrefixes) {
        if (isPathInside(ignoredPathPrefix, changedPath)) {
            logWatchDecision({
                changedPath,
                ignored: true,
                reason: 'build output directory',
            })
            return null
        }
    }

    if (
        isSamePath(changedPath, path) &&
        target !== 'background' &&
        (await wasGeneratedSourceChangedForCurrentBuild(staticSyncTokenPath))
    ) {
        logWatchDecision({
            changedPath,
            ignored: true,
            reason: 'anonymous generated source event',
        })
        return null
    }

    return (await shouldAcceptDependencyFilteredChange(changedPath))
        ? changedPath
        : null
}

async function watchPath(path, onChange) {
    try {
        const pathStat = await stat(path)
        if (!pathStat.isDirectory()) {
            watchedFileMtimeMs.set(path, pathStat.mtimeMs)
        }
        const watcher = watch(
            path,
            { recursive: pathStat.isDirectory() },
            async (_eventType, filename) => {
                const changedPath = await shouldHandleWatchEvent(path, filename)
                if (changedPath) {
                    onChange(changedPath)
                }
            },
        )
        watcher.on('error', (error) => {
            console.error(`[vite:${target}] watcher failed for ${path}:`, error)
        })
        return watcher
    } catch (error) {
        if (error?.code !== 'ENOENT') {
            console.error(`[vite:${target}] watcher failed for ${path}:`, error)
        }
        return null
    }
}

async function wait(ms) {
    await new Promise((resolveWait) => {
        setTimeout(resolveWait, ms)
    })
}

function isProcessRunning(pid) {
    try {
        process.kill(pid, 0)
        return true
    } catch (error) {
        return error?.code === 'EPERM'
    }
}

async function removeStaleLock(lockPath, label) {
    try {
        const ownerPid = Number(
            (await readFile(lockPath, 'utf8')).split(':')[0],
        )
        if (
            Number.isInteger(ownerPid) &&
            ownerPid > 0 &&
            isProcessRunning(ownerPid)
        ) {
            return false
        }
    } catch (error) {
        if (error?.code === 'ENOENT') return false
        if (error?.code !== 'EISDIR') {
            console.error(
                `[vite:${target}] failed to inspect ${label} lock:`,
                error,
            )
            return false
        }
    }

    await rm(lockPath, { recursive: true, force: true })
    return true
}

async function acquireLock(lockPath, ownerToken, label) {
    await mkdir(dirname(lockPath), { recursive: true })
    const ownerPath = `${lockPath}.${randomUUID()}.tmp`
    await writeFile(ownerPath, ownerToken)
    try {
        while (!isCleaningUp) {
            try {
                // Publish the lock only after the owner token is readable.
                await link(ownerPath, lockPath)
                return true
            } catch (error) {
                if (error?.code !== 'EEXIST' && error?.code !== 'EISDIR') {
                    throw error
                }
                await removeStaleLock(lockPath, label)
                await wait(250)
            }
        }
        return false
    } finally {
        await rm(ownerPath, { force: true })
    }
}

async function releaseLock(lockPath, ownerToken) {
    try {
        const currentOwnerToken = await readFile(lockPath, 'utf8')
        if (currentOwnerToken !== ownerToken) {
            return
        }
    } catch (error) {
        if (error?.code === 'ENOENT') {
            return
        }
        throw error
    }

    await rm(lockPath, { recursive: true, force: true })
}

async function acquireBuildLock() {
    return await acquireLock(buildLockPath, buildLockOwnerToken, 'build')
}

async function releaseBuildLock() {
    await releaseLock(buildLockPath, buildLockOwnerToken)
}

async function acquireQueueLock() {
    return await acquireLock(queueLockPath, queueLockOwnerToken, 'queue')
}

async function releaseQueueLock() {
    await releaseLock(queueLockPath, queueLockOwnerToken)
}

async function readBuildState() {
    try {
        return JSON.parse(await readFile(buildStatePath, 'utf8'))
    } catch (error) {
        if (error?.code === 'ENOENT') {
            return {}
        }
        if (error instanceof SyntaxError) {
            console.error(
                `[vite:${target}] ignoring corrupt build throttle state:`,
                error,
            )
            await rm(buildStatePath, { force: true })
            return {}
        }
        throw error
    }
}

async function writeBuildState(state) {
    await writeFile(buildStateTempPath, JSON.stringify(state))
    await rename(buildStateTempPath, buildStatePath)
}

async function readLastScopedBuildStartedAt() {
    const parsed = await readBuildState()
    return typeof parsed.lastBuildStartedAt === 'number'
        ? parsed.lastBuildStartedAt
        : 0
}

async function reserveScopedBuildSlot(request) {
    while (!isCleaningUp) {
        let waitMs = 0
        const didAcquireLock = await acquireBuildLock()
        if (!didAcquireLock) {
            return false
        }

        const didAcquireQueueLock = await acquireQueueLock()
        if (!didAcquireQueueLock) {
            await releaseBuildLock()
            return false
        }

        try {
            const state = await readBuildState()
            const latestRequest = getLatestRequestForTarget(
                state,
                request.target,
            )
            if (
                !request.initial &&
                !isSameBuildRequest(latestRequest, request)
            ) {
                await releaseBuildLock()
                return false
            }

            const lastScopedBuildStartedAt =
                typeof state.lastBuildStartedAt === 'number'
                    ? state.lastBuildStartedAt
                    : 0
            const elapsedMs = Date.now() - lastScopedBuildStartedAt
            if (
                request.initial ||
                lastScopedBuildStartedAt === 0 ||
                throttleMs === 0 ||
                elapsedMs >= throttleMs
            ) {
                const now = Date.now()
                const nextState = setLatestRequestForTarget(
                    state,
                    request.target,
                    isSameBuildRequest(latestRequest, request)
                        ? null
                        : latestRequest,
                )
                await writeBuildState({
                    ...nextState,
                    lastBuildStartedAt: now,
                    target,
                })
                lastBuildStartedAt = now
                return true
            }

            waitMs = throttleMs - elapsedMs
            await releaseBuildLock()
        } finally {
            await releaseQueueLock()
        }

        if (waitMs > 0) {
            await wait(waitMs)
        }
    }

    return false
}

const { mode, target, viteArgs } = parseArgs(process.argv.slice(2))
const throttleMs = parseNonNegativeInteger(
    process.env.MEMEX_VITE_WATCH_BUILD_THROTTLE_MS ??
        process.env.MEMEX_VITE_WATCH_BUILD_DELAY_MS,
    defaultThrottleMs,
    'MEMEX_VITE_WATCH_BUILD_THROTTLE_MS',
)
const sourceWatchRoots = [resolve(__dirname, 'src'), resolve(rootDir, 'common')]
const dependencyManifestPath = getDependencyManifestPath(rootDir, target)
const isDependencyFilterEnabled = shouldUseDependencyFilter(
    process.env.MEMEX_VITE_WATCH_DEPENDENCY_FILTER,
)
const shouldSkipInitialBuild =
    process.env.MEMEX_VITE_WATCH_SKIP_INITIAL_BUILD === 'true' ||
    process.env.MEMEX_VITE_WATCH_SKIP_INITIAL_BUILD === '1' ||
    process.env.MEMEX_VITE_WATCH_SKIP_INITIAL_BUILD === 'yes'
const shouldStageExtensionOutput =
    process.env.MEMEX_EXTENSION_DEV_WATCH === 'true' &&
    isExtensionDevBuildTarget(target)
const watchPaths = [
    ...sourceWatchRoots,
    resolve(__dirname, 'touchpoints', getTouchpointForTarget(target)),
    resolve(__dirname, 'build-config'),
    resolve(__dirname, 'package.json'),
    resolve(__dirname, 'tsconfig.json'),
    resolve(__dirname, 'tsconfig.checker.json'),
    resolve(rootDir, 'package.json'),
]
let buildInProgress = false
let buildTimer = null
let lastBuildStartedAt = 0
let currentBuild = null
let isCleaningUp = false
let nextBuildRequestId = 0
let pendingBuildRequest = null
const watchers = []

function clearQueuedBuildTimer() {
    if (buildTimer) {
        clearTimeout(buildTimer)
        buildTimer = null
    }
}

async function runBuild(request) {
    clearQueuedBuildTimer()
    pendingBuildRequest = null
    buildInProgress = true

    const didReserveBuildSlot = await reserveScopedBuildSlot(request)
    if (!didReserveBuildSlot) {
        buildInProgress = false
        if (pendingBuildRequest && !isCleaningUp) {
            scheduleQueuedBuild()
        }
        return
    }

    logBuild(`build started (${formatBuildRequest(request)})`)
    const extensionTargetOutDir = shouldStageExtensionOutput
        ? getExtensionDevTargetOutDir({ rootDir, target })
        : null
    if (extensionTargetOutDir) {
        await resetExtensionDevTargetOutDir(extensionTargetOutDir)
    }
    currentBuild = spawn(
        getBinPath('vite'),
        ['build', '--mode', mode, ...getViteConfigArgs(target), ...viteArgs],
        {
            cwd: __dirname,
            env: {
                ...process.env,
                BUILD_TARGET: target,
                ...(extensionTargetOutDir
                    ? { MEMEX_EXTENSION_OUT_DIR: extensionTargetOutDir }
                    : {}),
                NO_CLEAN: 'true',
            },
            stdio: 'inherit',
        },
    )

    currentBuild.on('exit', async (code, signal) => {
        currentBuild = null
        if (code === 0) {
            logBuild('build finished')
        } else {
            console.error(
                `[${formatLogTime()}] [vite:${target}] build failed with ${signal || `exit code ${code}`}`,
            )
        }

        await releaseBuildLock()
        buildInProgress = false

        if (pendingBuildRequest && !isCleaningUp) {
            scheduleQueuedBuild()
        }
    })
}

async function queueLatestBuild(reason, changedPath = null) {
    nextBuildRequestId += 1
    const request = {
        changedPath,
        id: nextBuildRequestId,
        reason,
        target,
    }

    const didAcquireQueueLock = await acquireQueueLock()
    if (!didAcquireQueueLock) {
        return null
    }
    try {
        const state = await readBuildState()
        await writeBuildState(setLatestRequestForTarget(state, target, request))
    } finally {
        await releaseQueueLock()
    }

    pendingBuildRequest = request
    return request
}

function scheduleQueuedBuild() {
    if (!pendingBuildRequest || buildInProgress) {
        return
    }

    const elapsedMs = Date.now() - lastBuildStartedAt
    if (lastBuildStartedAt === 0 || elapsedMs >= throttleMs) {
        void runBuild(pendingBuildRequest)
        return
    }

    if (!buildTimer) {
        buildTimer = setTimeout(() => {
            buildTimer = null
            if (pendingBuildRequest && !buildInProgress) {
                void runBuild(pendingBuildRequest)
            }
        }, throttleMs - elapsedMs)
    }
}

async function requestBuild(reason, changedPath = null) {
    if (isCleaningUp) {
        return
    }

    if (reason === 'initial') {
        await runBuild({
            id: 0,
            initial: true,
            reason,
            target,
        })
        return
    }

    const request = await queueLatestBuild(reason, changedPath)
    if (!request) {
        return
    }

    if (buildInProgress) {
        logBuild(
            `build queued (${formatBuildRequest(request)}; current build in progress)`,
        )
        return
    }

    const elapsedMs = Date.now() - lastBuildStartedAt
    if (lastBuildStartedAt === 0 || elapsedMs >= throttleMs) {
        logBuild(`build queued (${formatBuildRequest(request)}; starting now)`)
        void runBuild(request)
        return
    }

    logBuild(
        `build queued (${formatBuildRequest(request)}; waiting ${formatWaitMs(
            throttleMs - elapsedMs,
        )} throttle)`,
    )
    scheduleQueuedBuild()
}

async function shouldAcceptDependencyFilteredChange(changedPath) {
    const decision = await getDependencyFilteredWatchDecision({
        changedPath,
        isEnabled: isDependencyFilterEnabled,
        manifestPath: dependencyManifestPath,
        sourceRoots: sourceWatchRoots,
    })
    logWatchDecision({
        changedPath,
        ignored: !decision.accepted,
        reason: decision.reason,
    })
    return decision.accepted
}

function cleanup() {
    if (isCleaningUp) {
        return
    }
    isCleaningUp = true
    clearQueuedBuildTimer()
    for (const watcher of watchers) {
        watcher.close()
    }
    if (currentBuild?.pid) {
        currentBuild.kill('SIGTERM')
    }
    process.exit(0)
}

for (const watcher of (
    await Promise.all(
        watchPaths.map((path) =>
            watchPath(path, (changedPath) => {
                void requestBuild('file change', changedPath)
            }),
        ),
    )
).filter(Boolean)) {
    watchers.push(watcher)
}

process.on('SIGINT', cleanup)
process.on('SIGTERM', cleanup)
process.on('SIGHUP', cleanup)

if (shouldSkipInitialBuild) {
    logBuild('initial build skipped; launcher already ran it')
} else {
    void requestBuild('initial')
}
