import { spawn } from 'child_process'
import { rm } from 'fs/promises'
import process from 'node:process'
import { resolve, dirname } from 'path'
import { fileURLToPath } from 'url'
import {
    getExtensionWatchBuildCommand,
    stopStaleExtensionDevWatchers,
} from '../../touchpoints/extension/scripts/extension-dev-build-output.mjs'

const __dirname = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const rootDir = resolve(__dirname, '..')
const defaultWatchBuildThrottleMs = '30000'
const shouldIncludeOptions = (value) =>
    value === 'true' || value === '1' || value === 'yes'
const shouldUseFullBundleContentScript = (value) =>
    value === 'true' || value === '1' || value === 'yes'
const shouldSkipWatch = (value) =>
    value === 'true' || value === '1' || value === 'yes'

function getBinPath(command) {
    return resolve(rootDir, 'node_modules/.bin', command)
}

function getExtensionBuildTargets({ includeOptions, useHybridContentScript }) {
    return [
        useHybridContentScript ? 'content-script-dev-shell' : 'content-script',
        useHybridContentScript ? 'content-script-ui-dev' : 'content-script-ui',
        'pdf-probe',
        'twitter-main-world',
        'background',
        'offscreen-latex',
        ...(includeOptions ? ['options'] : []),
    ]
}

// Runs extension and web app dev builds in parallel
async function main() {
    // The outputs that used to live in client/dist: the web app, Obsidian and
    // the production extension build.
    await Promise.all(
        ['web', 'obsidian', 'extension'].map((name) =>
            rm(resolve(rootDir, 'dist/client', name), {
                recursive: true,
                force: true,
            }),
        ),
    )

    const mode = process.env.MODE || 'development'
    const env = {
        ...process.env,
        MEMEX_EXTENSION_DEV_WATCH: 'true',
        MEMEX_VITE_WATCH_BUILD_THROTTLE_MS:
            process.env.MEMEX_VITE_WATCH_BUILD_THROTTLE_MS ??
            process.env.MEMEX_VITE_WATCH_BUILD_DELAY_MS ??
            defaultWatchBuildThrottleMs,
        MEMEX_VITE_WATCH_BUILD_LOCK_SCOPE: 'all',
        NO_CLEAN: 'true',
    }
    const includeOptions = shouldIncludeOptions(process.env.INCLUDE_OPTIONS)
    const useHybridContentScript = !shouldUseFullBundleContentScript(
        process.env.FULL_BUNDLE_CONTENT_SCRIPT,
    )
    const skipLintWatch = shouldSkipWatch(process.env.SKIP_LINT_WATCH)
    const skipTypecheckWatch = shouldSkipWatch(process.env.SKIP_TYPECHECK_WATCH)
    const extensionBuildTargets = getExtensionBuildTargets({
        includeOptions,
        useHybridContentScript,
    })
    const buildWatchTargets = [...extensionBuildTargets, 'web']
    const children = []

    const run = (command, args, options = {}) => {
        const child = spawn(command, args, {
            stdio: 'inherit',
            cwd: __dirname,
            detached: true,
            ...options,
        })
        children.push(child)
        return child
    }

    const runVite = (target, additionalArgs = []) =>
        run(
            process.execPath,
            [
                resolve(
                    __dirname,
                    'build-config/dev/run-throttled-vite-build-watch.mjs',
                ),
                target,
                '--mode',
                mode,
                '--',
                ...additionalArgs,
            ],
            {
                env: {
                    ...env,
                    BUILD_TARGET: target,
                    MEMEX_VITE_WATCH_SKIP_INITIAL_BUILD: 'false',
                },
            },
        )

    const runExtensionWatchBuild = (target) => {
        const watchBuild = getExtensionWatchBuildCommand({
            mode,
            rootDir,
            target,
        })
        run(watchBuild.command, watchBuild.args, {
            env: { ...env, ...watchBuild.env },
        })
    }

    await stopStaleExtensionDevWatchers({
        appDir: __dirname,
        lockScope: 'all',
        logPrefix: 'dev:all',
        rootDir,
        targets: buildWatchTargets,
    })

    if (!skipTypecheckWatch) {
        run(
            process.execPath,
            [
                resolve(rootDir, 'scripts/checks/tsc-watch-reporter.mjs'),
                '--project',
                resolve(__dirname, 'tsconfig.checker.json'),
            ],
            // A soft limit for the Go GC of tsc 7; see run-dev-build.mjs.
            { env: { ...env, GOMEMLIMIT: env.GOMEMLIMIT ?? '3584MiB' } },
        )
    }

    if (!skipLintWatch) {
        run(
            process.execPath,
            [
                resolve(rootDir, 'scripts/dev/lint-on-save.mjs'),
                '--watch',
                'src',
                '--watch',
                '../common',
                '--ext',
                'ts,tsx',
                '--',
                getBinPath('oxlint'),
            ],
            { env },
        )
    }

    run(
        process.execPath,
        [
            resolve(
                __dirname,
                'touchpoints/extension/scripts/watch-extension-static.mjs',
            ),
        ],
        { env: { ...env, MODE: mode } },
    )

    for (const target of extensionBuildTargets) {
        runExtensionWatchBuild(target)
    }

    runVite('web')

    let isCleaningUp = false
    const terminateChild = (child, signal) => {
        if (!child.pid || child.killed) {
            return
        }
        try {
            process.kill(-child.pid, signal)
        } catch {
            try {
                child.kill(signal)
            } catch {
                // ignore
            }
        }
    }

    const cleanup = () => {
        if (isCleaningUp) {
            return
        }
        isCleaningUp = true
        for (const child of children) {
            terminateChild(child, 'SIGTERM')
        }
        setTimeout(() => {
            for (const child of children) {
                terminateChild(child, 'SIGKILL')
            }
            process.exit(0)
        }, 1000).unref()
    }

    process.on('SIGINT', cleanup)
    process.on('SIGTERM', cleanup)
    process.on('SIGHUP', cleanup)

    process.on('exit', () => {
        for (const child of children) {
            terminateChild(child, 'SIGTERM')
        }
    })
}

main()
