import { execFileSync } from 'child_process'
import { copyFile, mkdir, readdir, rm, stat } from 'fs/promises'
import process from 'node:process'
import { dirname, resolve } from 'path'
import { getViteConfigPath } from '../../../build-config/targets.mjs'
import {
    acquireExtensionStaticSyncLock,
    EXTENSION_ASSET_DIRS,
    EXTENSION_BUNDLED_FONTS_DIR,
    getExtensionDevOutDir,
} from './extension-static.mjs'

const EXTENSION_DEV_BUILD_TARGETS = new Set([
    'background',
    'content-script',
    'content-script-ui',
    'pdf-probe',
    'content-script-dev-shell',
    'content-script-ui-dev',
    'twitter-main-world',
    'offscreen-latex',
    'options',
])

// Hard V8 heap limits (MB) for the watch builds of the large targets.
// Measured with --trace-gc (2026-11-30): their live heap after full GCs
// peaked at ~555 MB, but without a limit V8 let the heap grow to ~2 GB first.
// A build over its limit crashes, so the value keeps 2.3x headroom; the other
// targets stay under 260 MB on their own. MEMEX_DEV_VITE_MAX_OLD_SPACE_MB
// overrides them; a --max-old-space-size already in NODE_OPTIONS wins.
const EXTENSION_WATCH_BUILD_MAX_OLD_SPACE_MB = {
    'content-script-dev-shell': '1280',
    'content-script-ui-dev': '1280',
}

function sanitizeTargetName(target) {
    return target.replaceAll(/[^a-zA-Z0-9_.-]/g, '-')
}

function parseProcessList() {
    let output = ''
    try {
        output = execFileSync('ps', ['-axo', 'pid,ppid,pgid,command'], {
            encoding: 'utf8',
        })
    } catch {
        return []
    }

    return output
        .split('\n')
        .slice(1)
        .map((line) => {
            const match = line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.+)$/)
            if (!match) {
                return null
            }

            return {
                command: match[4],
                pgid: Number(match[3]),
                pid: Number(match[1]),
                ppid: Number(match[2]),
            }
        })
        .filter(Boolean)
}

function getWatchTarget(command, watchScriptPath) {
    const scriptIndex = command.indexOf(watchScriptPath)
    if (scriptIndex === -1) {
        return null
    }

    const rest = command.slice(scriptIndex + watchScriptPath.length).trim()
    return rest.split(/\s+/)[0] || null
}

function isProcessRunning(pid) {
    try {
        process.kill(pid, 0)
        return true
    } catch (error) {
        return error?.code === 'EPERM'
    }
}

function signalProcess(processInfo, signal) {
    try {
        if (processInfo.pgid === processInfo.pid) {
            process.kill(-processInfo.pgid, signal)
            return
        }
    } catch {
        // Fall back to signalling only the process below.
    }

    try {
        process.kill(processInfo.pid, signal)
    } catch {
        // The process may already have exited.
    }
}

async function wait(ms) {
    await new Promise((resolveWait) => {
        setTimeout(resolveWait, ms)
    })
}

async function copyDirectoryContents(sourceDir, destinationDir, excludedDirs) {
    await mkdir(destinationDir, { recursive: true })
    let entries
    try {
        entries = await readdir(sourceDir, { withFileTypes: true })
    } catch (error) {
        if (error?.code === 'ENOENT') {
            return
        }
        throw error
    }

    for (const entry of entries) {
        const sourcePath = resolve(sourceDir, entry.name)
        const destinationPath = resolve(destinationDir, entry.name)

        if (entry.isDirectory()) {
            if (excludedDirs.includes(sourcePath)) {
                continue
            }
            await copyDirectoryContents(
                sourcePath,
                destinationPath,
                excludedDirs,
            )
            continue
        }

        if (entry.isFile()) {
            await mkdir(resolve(destinationPath, '..'), { recursive: true })
            try {
                await copyFile(sourcePath, destinationPath)
            } catch (error) {
                if (error?.code !== 'ENOENT') {
                    throw error
                }
            }
        }
    }
}

export function isExtensionDevBuildTarget(target) {
    return EXTENSION_DEV_BUILD_TARGETS.has(target)
}

export function getExtensionDevTargetOutDir({ rootDir, target }) {
    return resolve(
        rootDir,
        'build/client/extension/dev-targets',
        sanitizeTargetName(target),
    )
}

// One long-running `vite build --watch` per extension target. Rolldown rebuilds
// a target only when a file in its own module graph changes, so a change
// rebuilds only the targets it affects, in parallel. A rebuild reuses the React
// Compiler output of unchanged files (withReactBabelCache in
// build-config/plugins/react-babel-cache.ts), and each build publishes its staged
// output when it finishes (runExtensionPostBuild). Local dev bundles stay
// unminified, as in run-dev-web.mjs.
export function getExtensionWatchBuildCommand({ mode, rootDir, target }) {
    const maxOldSpaceMb =
        process.env.MEMEX_DEV_VITE_MAX_OLD_SPACE_MB ??
        EXTENSION_WATCH_BUILD_MAX_OLD_SPACE_MB[target]
    const nodeOptions = process.env.NODE_OPTIONS ?? ''
    return {
        command: resolve(rootDir, 'node_modules/.bin/vite'),
        args: [
            'build',
            '--watch',
            '--mode',
            mode,
            '--minify',
            'false',
            '--config',
            resolve(rootDir, 'client', getViteConfigPath(target)),
        ],
        env: {
            BUILD_TARGET: target,
            MEMEX_EXTENSION_OUT_DIR: getExtensionDevTargetOutDir({
                rootDir,
                target,
            }),
            ...(maxOldSpaceMb && !nodeOptions.includes('--max-old-space-size')
                ? {
                      NODE_OPTIONS:
                          `${nodeOptions} --max-old-space-size=${maxOldSpaceMb}`.trim(),
                  }
                : {}),
        },
    }
}

function isExtensionWatchBuildCommand({ command, appDir, rootDir }) {
    const configPath = getViteConfigPath('background')
    return (
        command.includes(' build --watch ') &&
        (`${command} `.includes(` --config ${resolve(appDir, configPath)} `) ||
            (`${command} `.includes(` --config ${configPath} `) &&
                command.includes(`${resolve(rootDir, 'node_modules')}/`)))
    )
}

export async function resetExtensionDevTargetOutDir(outDir) {
    await rm(outDir, { recursive: true, force: true })
    await mkdir(outDir, { recursive: true })
}

async function pruneStaticAssetDirectory({
    sourceDir,
    destinationDir,
    keepDir,
}) {
    let sourceEntries
    try {
        sourceEntries = await readdir(sourceDir, { withFileTypes: true })
    } catch (error) {
        if (error?.code === 'ENOENT') {
            return
        }
        throw error
    }
    const sourceByName = new Map(
        sourceEntries.map((entry) => [entry.name, entry]),
    )
    const entries = await readdir(destinationDir, { withFileTypes: true })

    for (const entry of entries) {
        const destinationPath = resolve(destinationDir, entry.name)
        if (destinationPath === keepDir) {
            continue
        }

        const source = sourceByName.get(entry.name)
        if (!source || source.isDirectory() !== entry.isDirectory()) {
            await rm(destinationPath, { recursive: true, force: true })
        } else if (entry.isDirectory()) {
            await pruneStaticAssetDirectory({
                sourceDir: resolve(sourceDir, entry.name),
                destinationDir: destinationPath,
                keepDir,
            })
        }
    }
}

export async function publishExtensionDevTargetOutput({
    appDir,
    targetOutDir,
}) {
    const releaseLock = await acquireExtensionStaticSyncLock(appDir)
    try {
        await stat(targetOutDir)
        const targetRootDir = dirname(targetOutDir)
        const stagedTargets = (
            await readdir(targetRootDir, { withFileTypes: true })
        )
            .filter((stagedTarget) => stagedTarget.isDirectory())
            .sort((left, right) => left.name.localeCompare(right.name))
        const extensionOutDir = getExtensionDevOutDir(appDir)

        await mkdir(extensionOutDir, { recursive: true })

        const staticTargetDir = resolve(targetRootDir, 'extension-static')
        const hasStaticTarget = stagedTargets.some(
            (target) => target.name === 'extension-static',
        )
        const bundledFontsDir = resolve(
            extensionOutDir,
            EXTENSION_BUNDLED_FONTS_DIR,
        )
        for (const assetDir of EXTENSION_ASSET_DIRS) {
            const assetPath = `public/files/${assetDir}`
            const destinationDir = resolve(extensionOutDir, assetPath)
            await mkdir(destinationDir, { recursive: true })
            await pruneStaticAssetDirectory({
                sourceDir: resolve(staticTargetDir, assetPath),
                destinationDir,
                keepDir: bundledFontsDir,
            })
        }

        for (const stagedTarget of stagedTargets) {
            const sourceDir = resolve(targetRootDir, stagedTarget.name)
            const excludeStaticAssets =
                stagedTarget.name === 'background' && hasStaticTarget
            await copyDirectoryContents(
                sourceDir,
                extensionOutDir,
                excludeStaticAssets
                    ? EXTENSION_ASSET_DIRS.map((dir) =>
                          resolve(sourceDir, 'public/files', dir),
                      )
                    : [],
            )
            if (excludeStaticAssets) {
                await copyDirectoryContents(
                    resolve(sourceDir, EXTENSION_BUNDLED_FONTS_DIR),
                    bundledFontsDir,
                    [],
                )
            }
        }

        const rootEntries = await readdir(extensionOutDir, {
            withFileTypes: true,
        })
        await Promise.all(
            rootEntries
                .filter(
                    (entry) =>
                        entry.isFile() &&
                        /\.(?:woff2?|ttf|otf|eot)$/i.test(entry.name),
                )
                .map((entry) =>
                    rm(resolve(extensionOutDir, entry.name), { force: true }),
                ),
        )
    } finally {
        await releaseLock()
    }
}

export async function stopStaleExtensionDevWatchers({
    appDir,
    lockScope,
    logPrefix,
    rootDir,
    targets,
}) {
    const targetSet = new Set(targets)
    const watchScriptPath = resolve(
        appDir,
        'build-config/dev/run-throttled-vite-build-watch.mjs',
    )
    const staticWatchScriptPath = resolve(
        appDir,
        'touchpoints/extension/scripts/watch-extension-static.mjs',
    )
    const staleProcesses = parseProcessList().filter((processInfo) => {
        if (processInfo.pid === process.pid) {
            return false
        }

        if (
            processInfo.command.includes(staticWatchScriptPath) ||
            isExtensionWatchBuildCommand({
                command: processInfo.command,
                appDir,
                rootDir,
            })
        ) {
            return true
        }

        const watchTarget = getWatchTarget(processInfo.command, watchScriptPath)
        return watchTarget ? targetSet.has(watchTarget) : false
    })

    if (staleProcesses.length > 0) {
        console.warn(
            `[${logPrefix}] stopping ${staleProcesses.length} stale extension dev watcher(s)`,
        )
        for (const processInfo of staleProcesses) {
            signalProcess(processInfo, 'SIGTERM')
        }

        await wait(1000)

        for (const processInfo of staleProcesses) {
            if (isProcessRunning(processInfo.pid)) {
                signalProcess(processInfo, 'SIGKILL')
            }
        }
    }

    await Promise.all(
        ['lock', 'queue.lock', 'state.json'].map((suffix) =>
            rm(
                resolve(
                    rootDir,
                    `build/client/vite-build-watch/${lockScope}.${suffix}`,
                ),
                {
                    force: true,
                    recursive: true,
                },
            ),
        ),
    )
    await rm(resolve(rootDir, 'build/client/extension/dev-targets'), {
        force: true,
        recursive: true,
    })
}
