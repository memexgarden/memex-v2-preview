import { spawn } from 'child_process'
import process from 'node:process'
import { dirname, resolve } from 'path'
import { fileURLToPath } from 'url'
import { getViteConfigArgs } from '../../../build-config/targets.mjs'
import { localDevelopmentEnvironment } from '../../../../server/launcher/config.mjs'
import {
    resolveMemexWebAppOrigin,
    resolveMemexWebPort,
} from '../../../../scripts/dev/local-web-origin.mjs'

const __dirname = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const rootDir = resolve(__dirname, '..')
const mode = process.env.MODE || 'development'
const profile = process.env.MEMEX_WEB_DEV_PROFILE || 'web'
const webPort = resolveMemexWebPort()
const webAppOrigin = resolveMemexWebAppOrigin()
const localMemexGatewayUrl = 'http://localhost:8787'
const localDevEnv =
    mode === 'development'
        ? await localDevelopmentEnvironment().catch(() => ({}))
        : {}
const defaultWatchBuildThrottleMs = '30000'
const watchBuildEnv = {
    ...process.env,
    MEMEX_VITE_WATCH_BUILD_THROTTLE_MS:
        process.env.MEMEX_VITE_WATCH_BUILD_THROTTLE_MS ??
        process.env.MEMEX_VITE_WATCH_BUILD_DELAY_MS ??
        defaultWatchBuildThrottleMs,
    MEMEX_VITE_WATCH_BUILD_LOCK_SCOPE: 'web',
    NO_CLEAN: 'true',
}
const children = []
let isCleaningUp = false

function formatLogTime() {
    return new Date().toLocaleTimeString('en-GB', { hour12: false })
}

function createTimestampedLineWriter(output) {
    let pendingText = ''

    return {
        flush() {
            if (!pendingText) {
                return
            }

            output.write(`[${formatLogTime()}] ${pendingText}`)
            pendingText = ''
        },
        write(chunk) {
            pendingText += chunk.toString()
            const lines = pendingText.split('\n')
            pendingText = lines.pop() ?? ''

            for (const line of lines) {
                output.write(`[${formatLogTime()}] ${line}\n`)
            }
        },
    }
}

function getBinPath(command) {
    return resolve(rootDir, 'node_modules/.bin', command)
}

function run(command, args, options = {}) {
    const shouldTimestampOutput = options.timestampOutput === true
    const {
        label = command,
        required = true,
        timestampOutput: _timestampOutput,
        ...spawnOptions
    } = options
    const child = spawn(command, args, {
        stdio: shouldTimestampOutput ? ['inherit', 'pipe', 'pipe'] : 'inherit',
        cwd: __dirname,
        detached: true,
        ...spawnOptions,
    })
    if (shouldTimestampOutput) {
        const stdoutWriter = createTimestampedLineWriter(process.stdout)
        const stderrWriter = createTimestampedLineWriter(process.stderr)
        child.stdout?.on('data', (chunk) => stdoutWriter.write(chunk))
        child.stderr?.on('data', (chunk) => stderrWriter.write(chunk))
        child.stdout?.on('end', () => stdoutWriter.flush())
        child.stderr?.on('end', () => stderrWriter.flush())
    }
    child.on('exit', (code, signal) => {
        if (isCleaningUp) {
            return
        }

        const exitReason =
            signal != null ? signal : `exit code ${code ?? 'unknown'}`
        if (required || code !== 0) {
            console.error(`[dev:web] ${label} stopped with ${exitReason}`)
        }

        if (required) {
            cleanup(code && code !== 0 ? code : 1)
        }
    })
    children.push(child)
    return child
}

// Hard V8 heap limits (MB). Measured with --trace-gc (2026-11-30): the live
// heap after full GCs peaked at ~820 MB for the dev server (every app route
// transformed) and ~580 MB for the sidebar-runtime watch build (core and
// drawer stage), but without a limit V8 let the heap grow to ~2.4 GB first.
// A process over its limit crashes, so each value keeps 2.5x headroom.
// MEMEX_DEV_VITE_MAX_OLD_SPACE_MB overrides them; a --max-old-space-size
// already in NODE_OPTIONS wins.
const viteMaxOldSpaceMb = {
    web: '2048',
    'sidebar-runtime': '1536',
}

function withViteHeapLimit(env, target) {
    const maxOldSpaceMb =
        process.env.MEMEX_DEV_VITE_MAX_OLD_SPACE_MB ?? viteMaxOldSpaceMb[target]
    const nodeOptions = env.NODE_OPTIONS ?? ''
    if (!maxOldSpaceMb || nodeOptions.includes('--max-old-space-size')) {
        return env
    }

    return {
        ...env,
        NODE_OPTIONS:
            `${nodeOptions} --max-old-space-size=${maxOldSpaceMb}`.trim(),
    }
}

function runViteTarget(target, args, env = {}) {
    return run(getBinPath('vite'), [...args, ...getViteConfigArgs(target)], {
        env: withViteHeapLimit(
            {
                ...watchBuildEnv,
                ...env,
                BUILD_TARGET: target,
            },
            target,
        ),
        label: `vite:${target}`,
        timestampOutput: target === 'web',
    })
}

function runWebServer() {
    const localPublishableKey =
        process.env.VITE_MEMEX_PUBLISHABLE_KEY ??
        localDevEnv.VITE_MEMEX_PUBLISHABLE_KEY
    runViteTarget('web', ['--port', webPort, '--strictPort', '--mode', mode], {
        VITE_MEMEX_WEB_APP_ORIGIN: webAppOrigin,
        ...(mode === 'development'
            ? {
                  VITE_MEMEX_PUBLIC_ORIGIN:
                      process.env.VITE_MEMEX_PUBLIC_ORIGIN ??
                      localDevEnv.VITE_MEMEX_PUBLIC_ORIGIN ??
                      localMemexGatewayUrl,
                  ...(localPublishableKey
                      ? { VITE_MEMEX_PUBLISHABLE_KEY: localPublishableKey }
                      : {}),
              }
            : {}),
    })
}

function runViewerProxy() {
    run(
        process.execPath,
        [resolve(rootDir, 'scripts/dev/run-dev-viewer-proxy.mjs')],
        {
            cwd: rootDir,
            env: {
                ...process.env,
                MEMEX_CORS_ALLOWED_ORIGINS:
                    process.env.MEMEX_CORS_ALLOWED_ORIGINS ??
                    [
                        webAppOrigin,
                        `http://localhost:${webPort}`,
                        `http://127.0.0.1:${webPort}`,
                    ].join(','),
            },
            label: 'viewer-proxy',
        },
    )
}

// One long-running watch build per target, so a save only re-runs Babel for
// the changed files (see withReactBabelCache in
// build-config/plugins/react-babel.ts). These are local dev bundles, so they
// stay unminified even with --mode production.
function runWatchBuild(target) {
    runViteTarget(target, [
        'build',
        '--watch',
        '--mode',
        mode,
        '--minify',
        'false',
    ])
}

if (mode === 'development' || profile === 'viewer' || profile === 'full') {
    runViewerProxy()
}

switch (profile) {
    case 'web':
        runWebServer()
        break
    case 'mobile':
        runWebServer()
        runWatchBuild('sidebar-runtime')
        break
    case 'viewer':
        runWebServer()
        runWatchBuild('viewer-content-runtime')
        break
    case 'sidebar':
        runWebServer()
        runWatchBuild('sidebar-runtime')
        break
    case 'full':
        runWebServer()
        runWatchBuild('sidebar-runtime')
        runWatchBuild('viewer-content-runtime')
        break
    default:
        console.error(
            `Unknown MEMEX_WEB_DEV_PROFILE "${profile}". Expected web, mobile, viewer, sidebar, or full.`,
        )
        process.exit(1)
}

function terminateChild(child, signal) {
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

function cleanup(code = 0) {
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
        process.exit(code)
    }, 1000).unref()
}

process.on('SIGINT', () => cleanup(0))
process.on('SIGTERM', () => cleanup(0))
process.on('SIGHUP', () => cleanup(0))

process.on('exit', () => {
    for (const child of children) {
        terminateChild(child, 'SIGTERM')
    }
})
